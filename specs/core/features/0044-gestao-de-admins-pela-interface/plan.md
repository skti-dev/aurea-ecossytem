# Plano — [0044] Gestão de super-admins pela interface

> ⚠️ Revisado depois da validação (GO com ajustes nos dois validadores). O que mudou está em `spec.md` §Ajustes da
> validação; os pontos abaixo já refletem a implementação: anti-replay (`totpUltimoPasso`), auto-desativação depois da
> reautenticação, `no-store`, 16 rotas no app, modal da senha acima das rotas, gate da pasta endurecido.

## Design técnico

### A categoria nova: gestão de contas da plataforma (G1–G5)

As rotas novas não leem nem escrevem dado de tenant. Por isso **não entram** na lista fechada cross-tenant
(L1–L4, E1, E2), que fica idêntica: elas formam uma categoria própria, com pasta própria
(`core/admin/services/contas/`) e trava própria no `routes.gate.spec.ts`:

- a pasta tem exatamente os arquivos previstos (abaixo);
- nenhum fonte da pasta acessa um modelo do Prisma que não seja `platformAdmin` (nem `tenant`, `user`, `subscription`,
  modelo de módulo — regex de `prisma|tx|this.prisma.<modelo>.` contra uma allowlist de um nome);
- o único SQL cru da pasta é o `FOR UPDATE` em `platform_admins` (e nenhum menciona `auditoria_admin`, regra já
  existente);
- nenhum import de `core/billing`, `infra/stripe`, `modules/`, `core/tenants` a partir da pasta.

### Serviços (`apps/api/src/core/admin/services/contas/`)

- `ListarAdminsService` — `platformAdmin.findMany({ select: { id, nome, email, ativo, totpAtivadoEm, bloqueadoAte,
  criadoEm }, orderBy: { criadoEm: "asc" }, take: 200 })` ⇒ `AdminConta[]` montado por objeto literal
  (`totpAtivado = totpAtivadoEm !== null`, `bloqueado = bloqueadoAte > agora`). Hash, segredo e contador nunca no
  `select`.
- `reautenticarAdmin.ts` — `reautenticarAdmin(prisma, auditoria, { adminId, codigo, acao, ip })`:
  1. lê a conta do ator (`findUnique`); ausente/inativa ⇒ `401 UNAUTHENTICATED` (a sessão morreu);
  2. `estaBloqueado` ⇒ `429 ADMIN_BLOQUEADO`;
  3. sem `totpAtivadoEm`/segredo ⇒ `401 CODIGO_INVALIDO` (inalcançável com sessão, fail-closed);
  4. `reservarTentativaSegundoFator` (o mesmo contador do login, `contaDoDesafio.ts:98`);
  5. `conferirCodigoTotp`; falha ⇒ `registrarFalhaSegundoFator` + trilha `acao`/`recusado`/motivo
     `"código do autenticador recusado"` + `401 CODIGO_INVALIDO`;
  6. sucesso ⇒ `updateMany({ where: { id }, data: { falhasTotp: 0 } })` (devolve a vaga reservada, como o login).
  Devolve `{ id, email }` do ator.
- `senhaGerada.ts` — `gerarSenhaAdmin()` = `randomBytes(24).toString("base64url")` (o CLI passa a importar daqui).
- `travarContas.ts` — `travarContas(tx, ids)`: `tx.$queryRaw` de
  `SELECT id, email, ativo FROM platform_admins WHERE id IN (…) ORDER BY id FOR UPDATE` (ids deduplicados;
  `Prisma.join`). A ordem por id evita deadlock entre A→B e B→A. Em READ COMMITTED, o `FOR UPDATE` devolve a versão
  mais recente da linha depois de esperar a trava — é o que faz a segunda transação ver o ator já desativado.
- `CriarAdminService` — valida via contrato; `reautenticarAdmin`; transação: `travarContas([ator])` (ator ativo, senão
  401), `platformAdmin.create` (email normalizado, `senhaHash = senhas.gerarHash(senha)`, `senhaAlteradaEm = new Date()`
  — relógio da aplicação, lição C1 da 0007), `registrarNa(tx, { acao: "admin.criado", alvoAdminEmail, motivo })`.
  `P2002` ⇒ `409 EMAIL_EM_USO`. Devolve `{ admin, senha }`.
- `AlterarContaAdminService` — **um** caminho de escrita para as três operações sobre uma conta existente
  (`senha | desativar | reativar`), como o `AlterarStatusTenantService` é um para suspender/reativar:
  1. `desativar` com `alvoId === ator.id` ⇒ trilha `recusado` (motivo `"auto-desativação"`) + `409 AUTO_DESATIVACAO`,
     **antes** de gastar tentativa de TOTP;
  2. `reautenticarAdmin`;
  3. transação: `travarContas([ator, alvo])`; ator inativo ⇒ `401 UNAUTHENTICATED`; alvo ausente ⇒
     `404 ADMIN_NAO_ENCONTRADO`; regras de estado: `senha` em inativo ⇒ `409 ADMIN_INATIVO`; `desativar` em inativo ⇒
     `409 ADMIN_INATIVO`; `reativar` em ativo ⇒ `409 ADMIN_ATIVO`;
  4. `update` (`senha`/`reativar`: hash novo + `senhaAlteradaEm`; `reativar` também `ativo: true`; `desativar`:
     `ativo: false`), releitura do alvo para a projeção, `registrarNa` com a ação (`admin.senha_redefinida`,
     `admin.desativado`, `admin.reativado`), motivo e `alvoAdminEmail`.
  O hash é calculado **fora** da transação (bcrypt no pool de workers, ~75 ms) para não segurar a trava.

### Rotas (`core/admin/routes.ts`, depois do `ensureAdmin` e do `registrarLeituraAdmin`)

```
get  /admins                       → ListarAdminsService
post /admins                       → CriarAdmin (CriarAdminInput.parse)
post /admins/:adminId/senha        → AlterarConta("senha")
post /admins/:adminId/desativar    → AlterarConta("desativar")
post /admins/:adminId/reativar     → AlterarConta("reativar")
```
`:adminId` validado por `z.string().uuid()`. O `registrarLeituraAdmin` loga só `GET` (o `GET /admins` entra no log
como leitura, sem `tenantId`); as escritas não logam corpo — a senha gerada só existe no `res.json`. Nenhum logger de
corpo de resposta existe no `app.ts` (premissa P5).

### Trilha

- Migration `…_0044_alvo_admin_na_trilha`: `ALTER TABLE "auditoria_admin" ADD COLUMN "alvoAdminEmail" TEXT;`
- `RegistrarAuditoriaService`: `EntradaAuditoria.alvoAdminEmail?`, normalizado e truncado a 160 como `adminEmail`.
- `ListarAuditoriaService`: projeta `alvoAdminEmail` (objeto literal).
- CLI: grava `alvoAdminEmail: email` nas três ações e importa `gerarSenhaAdmin`.

### admin (app)

- `lib/rotasAdmin.ts`: +5 chaves (`admins` GET, `criarAdmin` POST — mesmo caminho —, `redefinirSenhaAdmin(id)`,
  `desativarAdmin(id)`, `reativarAdmin(id)`); `TOTAL_ROTAS_ADMIN = 16`, igual às chaves **e** aos call-sites
  (`guardas.gate.spec.ts` conta os dois contra o mesmo total).
- `lib/api/admins.ts`: as cinco chamadas, toda resposta por `.parse()`.
- `hooks/useAdmins.ts`: `useAdmins()` (query `["admin","admins"]`) e `useGerirAdmin()` (mutações; `onSuccess`
  invalida `["admin","admins"]` e `["admin","auditoria"]`). ⚠️ A mutação **não** grava a senha em cache de query; ela
  vive só no estado local do modal de senha e some ao fechar.
- `pages/AdminsPage.tsx`: tabela densa (cartões abaixo de `md:`), ações à direita por linha (Redefinir senha,
  Desativar/Reativar; a própria linha sem Desativar e com selo "você"), botão "Novo administrador".
- `components/GestaoAdminModal.tsx`: motivo + código do autenticador (+ nome/e-mail no criar), validado pelos schemas
  do contrato; aviso por operação (ex.: "as sessões abertas desta conta caem"; na própria conta: "você vai precisar
  entrar de novo").
- `components/SenhaGeradaModal.tsx`: mostra a senha, botão copiar (`navigator.clipboard`), aviso "não será mostrada de
  novo"; se a operação foi sobre a **própria** conta, fechar leva ao logout.
- `AdminLayout`: item "Administradores" no menu; `routes.tsx`: `/administradores`.
- `ListaAuditoria`: rótulo de `admin.reativado` e coluna/linha "alvo" com `alvoAdminEmail`.
- `textosErro.ts`: mensagens para `EMAIL_EM_USO`, `AUTO_DESATIVACAO`, `ADMIN_INATIVO`, `ADMIN_ATIVO`,
  `ADMIN_NAO_ENCONTRADO` (e o `CODIGO_INVALIDO` já existente do login, com texto adequado ao contexto).

## Mudanças no contrato (@aurea/contracts) — `packages/contracts/src/core/admin.ts`

```ts
export const CodigoTotpReautenticacao = z.string().regex(/^\d{6}$/, "O código tem 6 dígitos.");
export const AdminConta = z.object({
  id: z.string().uuid(), nome: z.string(), email: z.string(), ativo: z.boolean(),
  totpAtivado: z.boolean(), bloqueado: z.boolean(), criadoEm: z.coerce.date()
});
export const GerirAdminInput = z.object({ motivo: z.string().trim().min(3).max(500),
  codigoTotp: CodigoTotpReautenticacao }).strict();
export const CriarAdminInput = GerirAdminInput.extend({
  nome: z.string().trim().min(2).max(80),
  email: z.string().trim().toLowerCase().email().max(160)
}).strict();
export const SenhaGeradaAdminSaida = z.object({ admin: AdminConta, senha: z.string() });
export const AdminContaSaida = z.object({ admin: AdminConta });
// AcaoAuditoria + "admin.reativado"; AuditoriaItem + alvoAdminEmail: z.string().nullable()
```
`id` é `uuid()` na saída real; os testes de api usam o `ADMIN.id = "adm1"` do `sessaoAdmin.ts` só como **ator**, e o
contrato não é aplicado à saída na api (G1 da 0043) — a projeção é travada por teste de chaves.

## Verificação das invariantes (evidências)

| Invariante | Como é garantida nesta feature | Evidência (arquivo:linha / decisão) |
|-----------|-------------------------------|-------------------------------------|
| Isolamento por tenant | Rotas novas não tocam modelo com `tenantId`; pasta `contas/` travada a `platformAdmin` + `$queryRaw` em `platform_admins`; trilha nova com `tenantId: null`; a lista cross-tenant (4 leitura + 2 escrita) intacta e reafirmada pelo gate | `routes.gate.spec.ts:44-55` (listas de leitura/escrita, inalteradas), bloco novo "[core/0044] gestão das contas"; `schema.prisma:838` (`PlatformAdmin` sem `tenantId`) |
| Entitlement | Não montado (nada de tenant); gate continua proibindo `withTenant`/`portao*` no router | `routes.gate.spec.ts:257-264` |
| Superfície (privada de plataforma) | Rotas depois de `ensureAdmin` (gate da ordem); zod `.strict()` + `uuid`; reautenticação TOTP por escrita no contador por conta (`reservarTentativaSegundoFator`); 401 de código errado fora do allowlist de sessão morta | `routes.ts:136` (`ensureAdmin`), `routes.gate.spec.ts:276-304`, `contaDoDesafio.ts:84-100`, `apps/admin/src/lib/sessao401.ts` (`CODIGOS_SESSAO_MORTA`) |
| Último admin (D5) | `FOR UPDATE` das linhas ator+alvo em ordem de id; ator ativo ≠ alvo exigido sob trava | `travarContas.ts` (novo) + teste de serviço da recusa com ator inativo sob trava |

## Verificação de premissas

| # | Premissa | Status | Evidência |
|---|---|---|---|
| P1 | O contador de 2º fator por conta é reutilizável fora do fluxo de desafio | ✅ | `contaDoDesafio.ts:98` recebe `PlatformAdmin` + `prisma`, sem token |
| P2 | `ensureAdmin` derruba sessões por `senhaAlteradaEm` e por `ativo` | ✅ | `ensureAdmin.ts` (linhas do `!admin.ativo` e `alteradaEmS > iat + TOL`) |
| P3 | `401 CODIGO_INVALIDO` em rota protegida não desloga o app | ✅ | `apps/admin/src/lib/sessao401.ts` — allowlist `UNAUTHENTICATED`/`SESSAO_REVOGADA` |
| P4 | Primeiro login de conta sem TOTP leva ao cadastro do TOTP | ✅ | `AutenticarAdminService.ts` ramo `totp_cadastro` |
| P5 | Nenhum middleware loga corpo de resposta | ✅ | `registrarLeituraAdmin.ts` loga só metadados de `GET`; `app.ts` sem logger de corpo |
| P6 | `ADD COLUMN` em `auditoria_admin` passa pelos triggers append-only | ✅ | triggers da core/0034 são `BEFORE UPDATE OR DELETE` / `BEFORE TRUNCATE` (DML), não DDL |
| P7 | `senhas.gerarHash` existe com custo 10 | ✅ | `shared/infra/cripto/senha.ts:24-27` |
| P8 | O app já tem `admin` (id/nome/email) da sessão em memória para marcar "você" | ✅ | `AdminSessao.admin` (`AtivarTotpAdminService` devolve `admin: { id, nome, email }`) / `SessaoAdminContext` |

## Arquivos por app (criar/alterar)

### contracts
- `packages/contracts/src/core/admin.ts` (+ export pelo `index.ts` se o módulo não for `export *`).

### api
- criar: `src/core/admin/services/contas/{ListarAdminsService,CriarAdminService,AlterarContaAdminService,reautenticarAdmin,travarContas,senhaGerada}.ts`
- criar: `src/core/admin/services/contas/contas.spec.ts` (serviço: D3, D5 sob trava, D2, D6, P2002)
- criar: `src/core/admin/contas.http.spec.ts` (cadeia real: 401 sem bearer, `.strict()`, uuid, código errado não
  derruba e conta, projeção por chaves exatas, senha só no corpo, ordem das rotas)
- alterar: `routes.ts`, `routes.gate.spec.ts`, `RegistrarAuditoriaService.ts`, `leitura/ListarAuditoriaService.ts`,
  `admin.http.spec.ts` (chaves da L4), `prisma/schema.prisma`, migration nova, `scripts/admin.ts`.
- docs: `specs/system/invariantes.md`, `CLAUDE.md` (raiz), `apps/api` CLAUDE se citar a contagem de rotas.

### admin
- criar: `lib/api/admins.ts`, `hooks/useAdmins.ts`, `pages/AdminsPage.tsx`, `components/GestaoAdminModal.tsx`,
  `components/SenhaGeradaModal.tsx`
- alterar: `lib/rotasAdmin.ts`, `guardas.gate.spec.ts` (contagem/nomes), `routes.tsx`, `components/AdminLayout.tsx`,
  `components/ListaAuditoria.tsx`, `lib/textosErro.ts` (+ spec), `apps/admin/CLAUDE.md` (contagem).

### painel / agendar
- nada.

## Ordem de execução
contracts → api (migration, auditoria, serviços, rotas, gate, testes, CLI) → admin (rotas, api, hooks, página, modais,
trilha) → docs (invariantes, CLAUDE.md, roadmap ▶).

## Riscos / rollback
- Rollback: reverter a branch; a coluna `alvoAdminEmail` é anulável e pode ficar (nada a depende fora desta feature).
- R1–R4 da spec. Risco de implementação: o `$queryRaw` com `Prisma.join` — coberto por teste de serviço (mock) e pelo
  teste no browser (A desativa B com B desativando A em duas abas).

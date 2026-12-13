# Plano — [0043] Pacote de polish da área administrativa

## Design técnico

Ordem: contrato primeiro (`@aurea/contracts`), depois api (serviços, rota, limitador, gate), depois admin. Nenhuma
migration. Escrito assumindo as recomendações de D1–D5; o que muda se o Augusto escolher outra coisa está no fim de
cada seção.

### C1 (#128) — o teto da página

- `apps/admin/src/lib/paginacao.ts` (novo, puro): `ultimaPagina(total, porPagina) = max(1, min(ceil(total /
  porPagina), MAX_PAGINA_ADMIN))` e `passouDoTeto(total, porPagina) = ceil(total / porPagina) > MAX_PAGINA_ADMIN`.
  `MAX_PAGINA_ADMIN` vem de `@aurea/contracts` (já exportado, `admin.ts:65`) — não redeclarar.
- `Paginacao.tsx` usa as duas; com `passouDoTeto`, uma linha abaixo: "Mostrando até a página 10 000 — use os filtros
  para chegar ao resto." (`toLocaleString("pt-BR")` no número).
- `lib/paginacao.spec.ts` (vitest `node`, como os outros do app): total 0, total exato, total que passa do teto, o
  `porPagina` máximo (100).

### C2 (#56) — o nome na trilha (D1)

- Contrato: `AuditoriaItem.tenantNome: z.string().nullable()`.
- `ListarAuditoriaService`: depois do `findMany` da página, `ids = [...new Set(linhas.map(l => l.tenantId).filter(Boolean))]`;
  se `ids.length > 0`, **uma** consulta `this.prisma.tenant.findMany({ where: { id: { in: ids } }, select: { id: true,
  nome: true } })` (no máximo `porPagina` ids, ≤ 100) → `Map`. `tenantNome = mapa.get(linha.tenantId) ?? null`. Mesmo
  padrão da L1, que já junta `subscription` por `tenantId in [ids da página]` (`ListarTenantsService.ts:62`).
  ⚠️ A consulta é em série, depois da página (precisa dos ids); o `count` continua em paralelo com o `findMany`.
  Com o filtro `tenantId` na query (a aba Trilha dentro do estabelecimento), a tela oculta a coluna — a consulta do
  nome é pulada nesse caso e `tenantNome` sai `null` (CR14). O item é montado campo a campo, como hoje.
- Tela: `ListaAuditoria` mostra `limparTextoExibivel(item.tenantNome)` (de `@aurea/contracts`, `texto.ts`) como link,
  com `title={item.tenantId}`; `tenantNome === null` com `tenantId` → id abreviado de hoje; sem `tenantId` → "—". O
  docstring do componente (que explica por que **não** mostrava o nome) é reescrito: agora diz que o nome vem na
  projeção por decisão D1 da 0043, e por que a rota em lote foi descartada.
- Se D1 = manter: C2 sai inteiro. Se D1 = rota em lote: o desenho muda (rota 12, serviço de leitura L5) — volta ao
  plano.

### C3 (#72, leitura) — os carimbos na L2

- Contrato: `TenantAdminDetalhe.cobranca` ganha `sincronizadoEm: z.coerce.date().nullable()` e `reconciliadoEm:
  z.coerce.date().nullable()`, com docstring que repete a distinção do `schema.prisma:669-678` (ordem vs. cooldown).
- `DetalharTenantService`: acrescenta os dois campos ao `select` da `subscription.findUnique` (que já é por
  `tenantId_moduleKey`) e os copia direto da linha (não passam por `situacaoDaLinha`: não são regra de acesso).
- Tela: duas `Linha` no cartão "Assinatura e cobrança": "Atualizada a partir do Stripe em" e "Última conferência" (data + hora,
  `pt-BR`), "—" quando nulo.

### C4 (#72, ação) — ressincronizar (D5)

- Contrato:
  - `AcaoAuditoria` + `"tenant.assinatura_ressincronizada"`;
  - `ResultadoRessincronizacaoAdmin = z.enum(["aplicado", "fora_de_ordem", "sub_de_outra_linha", "sem_linha",
    "sem_cobranca", "sem_assinatura", "customer_divergente", "tenant_suspenso"])` — o `ResultadoRessincronizacao` da
    api (que é tipo TS em `RessincronizarAssinaturaService.ts:24-34`) mais o freio de plataforma. A cobertura é
    **por tipo**, dentro da E2: o mapa `Record<ResultadoRessincronizacao | "tenant_suspenso", ResultadoAuditoria>` e
    uma asserção de tipo `Exclude<ResultadoRessincronizacao, ResultadoRessincronizacaoAdmin>` = `never` — o serviço
    ganhar um resultado quebra o typecheck, não um teste com lista literal (CR7);
  - `RessincronizarAssinaturaSaida = z.object({ tenantId: uuid, resultado: ResultadoRessincronizacaoAdmin,
    statusStripe: z.string().nullable(), fimDoPeriodo: z.coerce.date().nullable() })`.
  - Entrada: reusa `AlterarStatusTenantInput` (`{ motivo }`, `.strict()`) — mesmo motivo da alavanca: a trilha
    responde "por que".
- api — `core/admin/services/escrita/RessincronizarAssinaturaTenantService.ts` (**E2**):
  1. `tenant.findUnique({ where: { id: tenantId }, select: { id: true, status: true } })` → `404 TENANT_NOT_FOUND`;
  2. `!cobrancaConfigurada()` → `503 COBRANCA_INDISPONIVEL` (sem auditoria: nada foi tentado; a convergência, em
     `ConvergirCobrancaDoTenantService.ts:70`, também não chama o Stripe sem configuração — CR13). ⚠️ `cobrancaConfigurada` vem de `shared/infra/stripe/StripeClient`, e o
     gate de imports de billing casa `infra/stripe` — ver C7;
  3. `status !== "ativo"` → `resultado: "tenant_suspenso"`, sem chamar o Stripe (o freio do script,
     `scripts/ressincronizar.ts:130-135`);
  4. senão `RessincronizarAssinaturaService.execute({ tenantId, moduleKey: "agendamento" })`; exceção → auditoria
     `recusado` pelo `registrar` (que nunca lança; o erro vai para o log, não para a trilha) e **relança** — o
     `errorHandler` mapeia `StripeError` para `502 COBRANCA_INDISPONIVEL` e o resto para `500` (CR6);
  5. auditoria `tenant.assinatura_ressincronizada` (`adminId`, `adminEmail`, `tenantId`, `motivo`, `resultado:
     mapa[resultado]`, `ip`) por `registrarNa` dentro de `prisma.$transaction` própria — **não** o `registrar`, que
     engole a falha (`RegistrarAuditoriaService.ts:72-86`) e faria a linha sumir em silêncio com resposta `200` (CR1).
     O ramo `tenant_suspenso` grava do mesmo jeito.
  ⚠️ A auditoria é gravada **depois** da aplicação, fora da transação dela (a escrita é do billing, com a transação
  própria do `AplicarAssinaturaStripeService`). Se a auditoria falhar depois de um `aplicado`, o estado está certo (é o
  do Stripe), a resposta é `500` e o operador repete (idempotente). Aceito (R5 da spec).
  ⚠️ `core/admin` não escreve **direto** em `Subscription` (o gate segue inalterado e verde); a E2 escreve
  **transitivamente**, pelo caminho único do billing — redação corrigida nos docs (G5).
- Rota em `core/admin/routes.ts`, depois de `reativar`: `adminRoutes.post("/tenants/:tenantId/ressincronizar", …)` com
  `UuidParam` e `AlterarStatusTenantInput.parse(req.body)`. É `POST`, então o `registrarLeituraAdmin` a ignora (só
  `GET`) — a trilha é o registro, como na alavanca.
- Testes (`admin.http.spec.ts`, novo `describe("[0043] ressincronizar")`): 401 sem bearer; 400 com corpo vazio, com
  chave extra e com id não-uuid; 404; 503 sem cobrança configurada (sem auditoria); suspenso → `tenant_suspenso`, o
  serviço de billing **não** é chamado, auditoria `sem_efeito`; `aplicado` → auditoria `aplicado`; `customer_divergente`
  → `recusado`; exceção do Stripe (`StripeError`) → 502 `COBRANCA_INDISPONIVEL` + auditoria `recusado`; falha da
  auditoria depois de `aplicado` → `500` (não `200`); e o alvo do serviço de billing é **o tenant do path** com
  `moduleKey: "agendamento"`.
- Tela: botão "Ressincronizar com o Stripe" (variante `outline`) ao lado da alavanca; `MotivoModal` com aviso ("Puxa do
  Stripe o estado atual da assinatura. Não muda nada no Stripe."). `useRessincronizar(tenantId)` (TanStack mutation,
  `.parse(RessincronizarAssinaturaSaida)` em `lib/api/tenants.ts`) invalida `tenant`, `auditoria`, `tenants` e `resumo` (CR10);
  botão travado com `isPending`. Toast por
  `resultado` num `Record<ResultadoRessincronizacaoAdmin, …>` (exaustivo):
  `aplicado` → sucesso ("Assinatura conferida com o Stripe."); `fora_de_ordem`/`sem_*`/`tenant_suspenso` → info;
  `customer_divergente`/`sub_de_outra_linha` → erro com "fale com o suporte técnico" (textos da spec, CR15).
- `lib/textosErro.ts`: texto do admin para `COBRANCA_INDISPONIVEL` ("O Stripe não respondeu agora. Tente de novo em
  instantes.") — senão a tela mostraria a frase do lojista, "iniciar a cobrança" (CR11).
- `ROTULOS_ACAO["tenant.assinatura_ressincronizada"] = "Assinatura ressincronizada"` (o `Record` exaustivo obriga).
- Se D5 = só leitura: C4 sai inteiro; C7 perde a rota e o E2.

### C5 (#133) — recebimentos na L2 (D2)

- Contrato: `TenantAdminDetalhe.recebimento = z.object({ estado: EstadoContaRecebimento, podeCobrar: z.boolean(),
  origem: OrigemContaRecebimento.nullable(), stripeContaId: z.string().nullable(), sincronizadoEm:
  z.coerce.date().nullable() })` — **não** anulável: sem linha, `estado: "nao_conectada"`, resto nulo/false (a
  `derivarEstadoContaRecebimento(null)` já devolve isso). O enum de origem é `OrigemContaRecebimento`
  (`contracts/core/recebimentos.ts:80`, P5).
- `DetalharTenantService`: quarta consulta no `Promise.all`: `this.prisma.contaRecebimento.findUnique({ where: {
  tenantId } })` (PK = `tenantId`, `schema.prisma:1003`). Projeção por `estadoDaLinha` + `podeCobrar`
  (`core/recebimentos/services/projetarContaRecebimento.ts`) — a mesma regra do painel, sem segunda implementação.
  ⚠️ **Não** usar `projetarContaRecebimento` (devolve `detalhes` do dono, `podeVincular`): a projeção do admin é própria
  e explícita. `select` **explícito** com só os seis campos que `entradaDaLinha` lê (`desconectadaEm`, `semAcessoDesde`,
  `recusada`, `cadastroEnviado`, `cobrancasHabilitadas`, `pendenciasAbertas`) + `stripeContaId`, `origem`,
  `sincronizadoEm`; o parâmetro de `entradaDaLinha`/`estadoDaLinha` é estreitado para um `Pick<ContaRecebimento, …>`
  desses seis (mudança só de tipo, compatível com os chamadores atuais). O `recebimento` é um **objeto literal campo a
  campo, sem spread** — a api não passa a saída pelo zod (`routes.ts:136`), então é o `select` + o literal que fecham a
  projeção (G1, CR8).
- Teste: o mock devolve uma conta com `pendenciasAbertas: 3`, `prazoPendencias`, `pixAtivo`, `repassesHabilitados` e o
  teste afirma `Object.keys(res.body.recebimento)` **exatamente** igual à lista do contrato, e `Object.keys(res.body)`
  idem (G1). O mock do `admin.http.spec.ts` ganha `contaRecebimento.findUnique` (CR14).
- Tela: cartão "Recebimentos" (estado com selo, "Conta do Stripe pronta para cobrar", origem, `acct_…` em mono, última
  sincronização). Rótulos do estado num `Record<EstadoContaRecebimento, string>` local (o admin não importa do painel).
- Se D2 = sem `acct_…`: tira `stripeContaId`. Se D2 = com pendências: acrescenta `pendenciasAbertas: number`.

### C6 (#57) — mitigação (D3)

- `adminRateLimiter.ts`: `skipSuccessfulRequests: true` nos quatro limitadores (login e desafio, rede e agregado), com
  docstring: o que afrouxa e por que é seguro (o texto do D3 da spec). O `limitadoresAnonimos.gate.spec.ts` lê `max:`
  por regex — conferir que continua casando (premissa P7).
- Teste HTTP (`admin.http.spec.ts`): 6 logins com senha certa da mesma rede → nenhum `429`; 5 errados + 1 → `429`
  (R2). Com o `reiniciarLimitadoresAdminParaTestes` entre os casos.
- `segundoFator.http.spec.ts` S13 (`:369-386`) usa códigos de recuperação **válidos** entre as 10 chamadas; com o D3
  eles deixam de contar e a 11ª não dá `429`. Reescrever o S13 só com respostas de erro (as 10 primeiras recusadas, a
  11ª `429`) e acrescentar o caso do D3 nas rotas de desafio: acertos seguidos não chegam ao `429` (CR3). O bloqueio
  por conta não pode interferir — mesma preparação que o S13 já faz.
- `SessaoAdminContext.tsx`: `useEffect` que, com `admin !== null`, registra `beforeunload` (`e.preventDefault();
  e.returnValue = ""`) e remove no cleanup / ao sair. Docstring: não é persistência, é aviso; o D1 continua intacto.
  `guardas.gate.spec.ts` não muda.
- Se D3 = só uma metade: tira a outra.

### C7 — as travas, atualizadas de propósito

- `core/admin/routes.gate.spec.ts`:
  - `SERVICOS_DE_ESCRITA = ["AlterarStatusTenantService.ts", "RessincronizarAssinaturaTenantService.ts"]` e o título do
    teste ("exatamente DOIS serviços de escrita — e os dois leem cross-tenant pela PK");
  - `ROTAS_AUTENTICADAS` + `"post /tenants/:tenantId/ressincronizar"`; "a superfície tem exatamente 11 rotas";
  - imports de billing: a lista passa a ter, além do de hoje,
    `"RessincronizarAssinaturaTenantService.ts → ../../../billing/services/RessincronizarAssinaturaService"` e
    `"RessincronizarAssinaturaTenantService.ts → ../../../../shared/infra/stripe/StripeClient"` (só
    `cobrancaConfigurada`; uma asserção extra afirma que o import desse arquivo é **só** `cobrancaConfigurada` — sem
    `obterStripe`, o atalho que contornaria o caminho único);
  - **novo**: a E2 ganha a lista fechada de imports de fora de `core/admin`, como a E1 (`routes.gate.spec.ts:179-198`):
    `AppError`, `RessincronizarAssinaturaService`, `StripeClient` — e nada de `modules/` (G3, CR9);
  - **novo** `describe("as projeções são travadas por chave (0043)")`: `Object.keys(TenantAdminDetalhe.shape)`,
    `Object.keys(TenantAdminDetalhe.shape.cobranca.unwrap().shape)`, `…recebimento.shape`,
    `Object.keys(AuditoriaItem.shape)`, `Object.keys(TenantAdminResumo.shape)` comparados a listas literais. Faz
    verdade a frase "alargar a projeção quebra o **contrato**" (hoje o gate só olha arquivo, import e escrita). O
    schema sozinho não trava o JSON (a api não faz parse da saída): a metade da api é o teste HTTP de chaves exatas do
    C5 e do C2 (G1);
  - **novo**: no fonte do `ListarAuditoriaService`, a única consulta fora de `auditoriaAdmin` é `tenant.findMany`, com
    `where: { id: { in` e `select` exatamente `{ id: true, nome: true }` (regex sobre o fonte sem comentários, como os
    outros; G2).
- `core/limitadoresAnonimos.gate.spec.ts`: `skipSuccessfulRequests: true` nos quatro do admin e **nenhum** `skip*` nos
  outros limitadores anônimos (G6).
- `apps/admin/src/lib/rotasAdmin.ts`: `ressincronizar: (tenantId) => \`/admin/tenants/${tenantId}/ressincronizar\``,
  `TOTAL_ROTAS_ADMIN = 11`, docstring ("onze"); `guardas.gate.spec.ts`: a lista literal das rotas e os títulos ("11").
- Texto "cinco leituras" → "seis" (L1–L4, E1, E2) em: `CLAUDE.md:19` raiz, `apps/admin/CLAUDE.md` ("10 rotas" → 11),
  `specs/system/invariantes.md` §1, `context-map.md:52`, `packages/contracts/src/core/admin.ts:17` (tabela do topo:
  linha **E2**), `core/admin/routes.ts:40`, `shared/http/routes.ts:48`, `routes.gate.spec.ts:11` e `:37` ("CINCO").
  Também as frases que ficam falsas sem dizer "cinco" (CR5, G8): `core/admin/routes.ts:48-51` ("não há caminho por
  onde ele conceda entitlement" → "não escreve direto; a E2 escreve pelo caminho único do billing"),
  `invariantes.md:83-84` ("importa de `core/billing` só a convergência" → a convergência e a ressincronização), o
  título do teste `routes.gate.spec.ts:162`, e `invariantes.md:219-224` (o login do admin "com o teto de sempre" →
  "com o teto de sempre, contando só erro — 0043"). Aceite: `grep -rni "cinco leituras" CLAUDE.md apps packages
  specs/system/invariantes.md specs/system/context-map.md` vazio (o `roadmap.md` e as specs antigas são história e
  ficam fora do grep).

## Mudanças no contrato (@aurea/contracts)

`packages/contracts/src/core/admin.ts`: `AuditoriaItem.tenantNome`; `TenantAdminDetalhe.cobranca.{sincronizadoEm,
reconciliadoEm}`; `TenantAdminDetalhe.recebimento`; `AcaoAuditoria` + 1; `ResultadoRessincronizacaoAdmin`;
`RessincronizarAssinaturaSaida`; tabela da lista fechada com E2. Consumidores: só api (`core/admin`) e `apps/admin`
(`grep -rn "TenantAdminDetalhe\|AuditoriaItem\|AcaoAuditoria" apps packages`). `ListarAuditoriaService` hoje monta o
item campo a campo — o typecheck força o `tenantNome`.

## Verificação das invariantes (evidências)

| Invariante | Como esta mudança a respeita | Evidência (teste/arquivo) |
|---|---|---|
| 1 — tenant | L2 lê `contaRecebimento` pela PK `tenantId` do path e dois campos a mais da `subscription` que já é `tenantId_moduleKey`; L4 lê `tenant` só dos ids da própria página, só `id`/`nome` (dado que a L1 já expõe para todos); E2 age sobre o tenant do path, pela PK, e o billing confere o customer do tenant antes de escrever (0013). Nenhum dado de consumidor/reserva/config. | `admin.http.spec.ts` [0043] (alvo do billing = tenant do path; JSON da L2 sem pendências/Pix/repasses); `routes.gate.spec.ts` (projeções por chave; `select` da L4; 2 escritas; 11 rotas) |
| 2 — entitlement | Nenhum `ensureEntitlement`/`portao*` na superfície (gate inalterado). E2 não concede acesso: aplica só o que o Stripe diz, para a assinatura deste módulo (`escolherAssinatura`). Admin não escreve `Subscription` (gate inalterado). | `routes.gate.spec.ts` ("nenhum serviço de admin escreve em `Subscription`", "nenhuma rota monta `withTenant`/portão"); imports de billing por lista fechada |
| 3 — pública | A rota nova é autenticada (depois do `ensureAdmin`), `uuid` no path, corpo estrito. Login: erro continua contando com os mesmos tetos; sucesso deixa de contar (D3). | `routes.gate.spec.ts` (ordem das camadas); `admin.http.spec.ts` (6º erro → 429; 6 acertos → sem 429); `limitadoresAnonimos.gate.spec.ts` verde |

## Verificação de premissas

| # | Premissa | Status | Evidência |
|---|---|---|---|
| P1 | `MAX_PAGINA_ADMIN` existe no contrato e é 10 000 | ✅ | `packages/contracts/src/core/admin.ts:56` |
| P2 | `AuditoriaAdmin` não tem relação Prisma com `Tenant` (precisa de 2ª consulta, não `include`) | ✅ | `schema.prisma:944-970` |
| P3 | Tenant não é apagado por código (o nome quase sempre existe; `null` é defesa) | ✅ | `grep tenant.delete` em `src/` e `scripts/` vazio |
| P4 | `RessincronizarAssinaturaService` já existe, é escopado a `(tenantId, moduleKey)`, recusa customer divergente e não carimba `reconciliadoEm` | ✅ | `core/billing/services/RessincronizarAssinaturaService.ts:24-160` |
| P5 | `OrigemContaRecebimento` existe como enum zod no contrato | ✅ | `packages/contracts/src/core/recebimentos.ts:80` |
| P6 | `estadoDaLinha`/`podeCobrar` reusáveis fora de `core/recebimentos` | ✅ | `projetarContaRecebimento.ts:15-27`, `podeCobrar` de `@aurea/contracts` |
| P7 | `limitadoresAnonimos.gate.spec.ts` lê só `max:`, `windowMs:` e `keyGenerator:` por regex — uma propriedade a mais não o quebra (confirmar rodando) | ✅ | `limitadoresAnonimos.gate.spec.ts:85-100` |
| P8 | `registrarLeituraAdmin` ignora `POST` (a ação não vira "admin.leitura") | ✅ | `registrarLeituraAdmin.ts` (`req.method !== "GET"`) |
| P9 | `acao` da auditoria é coluna livre — ação nova sem migration | ✅ | `schema.prisma:953` (`String`); `ListarAuditoriaService` faz `safeParse` |
| P10 | O script trava tenant não ativo mesmo para um slug só | ✅ | `scripts/ressincronizar.ts:130-135` |
| P11 | `limparTextoExibivel` existe no contrato | ✅ | `packages/contracts/src/texto.ts` |
| P12 | O gate de imports casa `infra/stripe` — importar `cobrancaConfigurada` exige atualizar a lista | ✅ | `routes.gate.spec.ts:162-177` |
| P13 | `RegistrarAuditoriaService.registrar` nunca lança; `registrarNa` propaga | ✅ (corrigido pela CR1: a E2 usa `registrarNa`) | `RegistrarAuditoriaService.ts:72-91` |
| P14 | O S13 do `segundoFator.http.spec.ts` conta acertos e quebra com o D3 | ✅ (reescrito no T6, CR3) | `segundoFator.http.spec.ts:369-386` |
| P15 | A api não faz `.parse` da saída das leituras do admin — o JSON é o objeto do serviço | ✅ (a projeção é o `select` + literal, G1) | `core/admin/routes.ts:136` |
| P16 | `StripeError` vira `502 COBRANCA_INDISPONIVEL` no `errorHandler` | ✅ | `shared/http/errorHandler.ts:38-45` |

## Arquivos por app (criar/alterar)

### contracts
- `packages/contracts/src/core/admin.ts`

### api
- `src/core/admin/services/leitura/ListarAuditoriaService.ts`
- `src/core/admin/services/leitura/DetalharTenantService.ts`
- `src/core/admin/services/escrita/RessincronizarAssinaturaTenantService.ts` (novo)
- `src/core/admin/routes.ts`
- `src/core/admin/http/adminRateLimiter.ts`
- `src/core/recebimentos/services/projetarContaRecebimento.ts` (só o tipo do parâmetro: `Pick`)
- `src/core/admin/routes.gate.spec.ts`
- `src/core/admin/admin.http.spec.ts`
- `src/core/admin/segundoFator.http.spec.ts` (S13)
- `src/core/limitadoresAnonimos.gate.spec.ts`
- `src/shared/http/routes.ts` (docstring)

### admin
- `src/lib/paginacao.ts` + `.spec.ts` (novos), `src/components/Paginacao.tsx`
- `src/components/ListaAuditoria.tsx`
- `src/pages/TenantDetalhePage.tsx`
- `src/hooks/useRessincronizar.ts` (novo), `src/lib/api/tenants.ts`
- `src/lib/rotasAdmin.ts`, `src/guardas.gate.spec.ts`
- `src/contexts/SessaoAdminContext.tsx`
- `src/lib/textosErro.ts` (+ `.spec.ts`)

### docs
- `CLAUDE.md`, `apps/admin/CLAUDE.md`, `specs/system/invariantes.md`, `specs/system/context-map.md`,
  `specs/system/roadmap.md`

## Ordem de execução
1. contracts (+ build) → 2. api: L4, L2, E2 + rota, limitador, gates e testes → 3. admin: paginação, trilha, detalhe,
ação, rotas, `beforeunload` → 4. docs e roadmap → 5. typecheck/lint/test de contracts, api e admin.

## Riscos / rollback
- Rollback: reverter a branch; sem migration, sem dado novo (a ação nova só escreve linhas na trilha, que é
  append-only e continua legível pelo `safeParse`).
- **R5:** auditoria da E2 gravada depois da aplicação, numa transação própria (`registrarNa`); falha ⇒ `500` (ver C4). Aceito.
- **R6–R8:** ver a spec (leitura antes da ida ao Stripe no billing, pré-existente; rótulo genérico depois de rollback;
  travas baixas endereçadas no C7).
- Os R1–R4 da spec.

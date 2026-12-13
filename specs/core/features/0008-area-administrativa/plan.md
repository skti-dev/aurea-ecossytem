# Plano — [0008] Área administrativa da plataforma

> Depende de `spec.md` (decisões **D1–D9**). Nada aqui reabre decisão: o plano descreve **como**.

## Design técnico

### §0. Movimentação pura, antes de tudo

Duas coisas que a 0007 criou passam a ter **dois consumidores**, e mover depois de escrever o
código novo faria o diff da feature carregar a movimentação junto:

1. **`TOLERANCIA_REVOGACAO_S`** sai de `shared/http/middlewares/ensureAuthenticated.ts` para
   `shared/auth/toleranciaRevogacao.ts`. O `ensureAdmin` precisa dela pela mesma razão
   (`iat` truncado ao segundo vs. carimbo da aplicação), e um middleware do admin importando do
   middleware do assinante é o formato que a 0007 corrigiu ao promover o `tokenOpaco`.
2. **`gerarToken` / `hashToken`** (`shared/infra/tokens/tokenOpaco.ts`) ganham o terceiro uso:
   os **códigos de recuperação** do admin. Nada muda ali — só o docstring, que lista os usos.

⚠️ **Movimentação primeiro, com os 370 testes verdes como referência** (lição **C2 da 0006**,
reaplicada na 0007). Commit próprio, zero mudança de comportamento.

### §1. Identidade do admin (D2)

```prisma
model PlatformAdmin {
  id    String @id @default(uuid())
  email String @unique          // normalizado: trim + minúsculo
  nome  String
  senhaHash String              // bcrypt custo 10, igual ao User
  senhaAlteradaEm DateTime      // ⚠️ escrito pela APLICAÇÃO/CLI, nunca `@default(now())`
  ativo Boolean @default(true)

  totpSecretCifrado String?     // AES-256-GCM; null = ainda não ativou
  totpAtivadoEm     DateTime?
  falhasTotp        Int       @default(0)
  bloqueadoAte      DateTime?

  criadoEm     DateTime @default(now())
  atualizadoEm DateTime @updatedAt

  codigosRecuperacao CodigoRecuperacaoAdmin[]
  @@map("platform_admins")
}

model CodigoRecuperacaoAdmin {
  id         String   @id @default(uuid())
  adminId    String
  codigoHash String   @unique   // SHA-256 de 128 bits de randomBytes
  criadoEm   DateTime @default(now())
  admin PlatformAdmin @relation(fields: [adminId], references: [id], onDelete: Cascade)
  @@index([adminId])
  @@map("codigos_recuperacao_admin")
}
```

**Uso único do código de recuperação** = deleção condicional **dentro** da transação que emite a
sessão. Mesmo desenho do `ConfirmarCadastroService` e do `RedefinirSenhaService`: não existe
desfecho em que o código foi gasto e a sessão não saiu (nem o contrário).

⚠️ **`senhaAlteradaEm` sem `@default(now())`, de propósito.** No `User` a coluna tem o default
como rede de segurança e o comentário avisa que não é o caminho normal (achado **C1** da 0007).
Aqui a coluna nasce depois da lição, então nem a rede existe: quem escreve é o CLI, com o
relógio da aplicação. Dois relógios na comparação com o `iat` derrubariam a sessão recém-emitida.

### §2. Sessão do admin (D1, D8)

- **Emissão:** JWT `{ sub, typ: "admin" }` assinado com `ADMIN_JWT_SECRET`, validade
  `ADMIN_JWT_EXPIRES_IN` (default `8h`).
- **Transporte:** `Authorization: Bearer`, **e só**. `ensureAdmin` não lê cookie; nenhuma rota
  de `/admin` chama `setSessionCookie`.
- **Desafio de 2FA:** JWT curto (5 min), mesmo segredo, `typ: "desafio"`. `ensureAdmin` recusa
  qualquer token cujo `typ` não seja `"admin"` — um desafio não é sessão.
- **`ensureAdmin`** (o primeiro RBAC do sistema):

```
token ausente            → 401
jwt.verify falha         → 401   ← token do painel morre AQUI (segredo diferente)
typ !== "admin"          → 401
findUnique(admin) null   → 401
admin.ativo === false    → 401
iat ausente              → 401   (fail-closed, igual à 0007)
senhaAlteradaEm > iat+TOL→ 401
                         → req.admin = { id, email }
```

⚠️ **`req.admin`, nunca `req.user`.** `withTenant` lê `req.user.tenantId`; se `ensureAdmin`
populasse `req.user`, uma rota de admin que um dia ganhasse `withTenant` resolveria um tenant em
silêncio, e a exceção declarada viraria uma exceção acidental. `express.d.ts` ganha o campo novo.

⚠️ **Sem `ADMIN_JWT_SECRET`/`ADMIN_TOTP_KEY` ⇒ `503` na superfície inteira**, por um guarda
montado **antes** de todas as rotas de `/admin`. Jamais cair de volta no `JWT_SECRET`.

⚠️ **E `503` também quando `ADMIN_JWT_SECRET === JWT_SECRET`** (achado **A3**). Copiar o valor do
assinante para a env nova é o caminho mais provável de configuração — é o que alguém faz para
"fazer subir" —, e com os dois iguais a separação criptográfica da **D8** silenciosamente vira
uma comparação de claim, que é exatamente o que ela existe para não ser.

⚠️ **A ordem de montagem é parte da garantia** (achado **A4**): uma rota registrada acima do
guarda fura o `503` sem erro nenhum, e a rota perigosa é justamente `/admin/login`, que é
anônima. O `routes.gate.spec.ts` afirma a ordem — mesmo cuidado que o `⚠️ ORDEM (C1)` de
`shared/http/routes.ts` documenta desde a 0003.

### §3. TOTP (D5, D9)

- Biblioteca: **`otplib`** (RFC 6238, SHA-1, 6 dígitos, janela 30s, tolerância de ±1 passo) +
  **`qrcode`** para devolver o QR como data-URL. Implementação própria foi considerada e
  recusada: o algoritmo é pequeno, mas segundo fator não é o lugar de estrear código.
- **Segredo cifrado em repouso**: `shared/infra/cripto/cifraSimetrica.ts` — AES-256-GCM,
  chave de `ADMIN_TOTP_KEY` (32 bytes em base64), IV aleatório por registro, tag concatenada.
  Sem isto, um dump do banco entregaria o segundo fator inteiro, e o 2FA passaria a proteger
  só contra senha vazada — metade do que ele existe para fazer.
- **Bloqueio por conta:** `falhasTotp` incrementa a cada código errado; ao chegar em **5**,
  `bloqueadoAte = agora + 15 min` e as tentativas recusam sem nem calcular o código. Sucesso
  zera os dois. O rate-limit por IP entra junto, e o comentário diz que **não é ele que fecha**
  (mesma forma do `authRateLimiter.ts`).
- **Códigos de recuperação:** 10 × 16 bytes (`gerarToken` → recortado e agrupado para leitura),
  guardados como SHA-256. Exibidos **uma vez** na ativação; a tela avisa que não voltam.

### §4. Fluxo de login (3 rotas + 1)

```
POST /admin/login            {email, senha}
  ├─ credenciais erradas → 401 genérico + auditoria "admin.login" resultado="recusado"
  ├─ TOTP ativo    → 200 {desafio:"totp",         desafioToken}
  └─ TOTP inativo  → 200 {desafio:"totp_cadastro", desafioToken, otpauthUri, qrCodeDataUrl}

POST /admin/totp/ativar      {desafioToken, codigo} → {token, admin, codigosRecuperacao[10]}
POST /admin/login/totp       {desafioToken, codigo} → {token, admin}
POST /admin/login/recuperacao{desafioToken, codigo} → {token, admin}   + auditoria própria
```

⚠️ O `desafioToken` **não é sessão** e não passa no `ensureAdmin` (`typ` diferente). Ele carrega
só o `sub` — a conta já foi provada pela senha; o que falta é o fator.

⚠️ **Os três consumidores de desafio reconferem `ativo` e `bloqueadoAte`** (achado **A5**). Sem
isso, um admin desativado durante os 5 minutos da janela conclui o login: a sessão morre na
primeira requisição (o `ensureAdmin` confere `ativo`), mas a **trilha** fica com um
`admin.login.totp` bem-sucedido de uma conta desativada — e a trilha é o produto aqui. O
`bloqueadoAte` valendo também para o código de recuperação é **custo, não defesa**: 128 bits não
se força-bruta.

⚠️ O login **não** revela se a conta existe nem se tem TOTP antes de a senha conferir. O ramo
`totp_cadastro` só é alcançável **depois** do `bcrypt.compare` passar.

### §5. Leitura cross-tenant (D7) — a exceção provável

Um arquivo por leitura, em `core/admin/services/leitura/`, cada um com `select` **fechado**:

| | Serviço | Consulta | Projeção |
|---|---|---|---|
| **L1** | `ListarTenantsService` | `tenant.findMany` paginado (+ busca por nome/slug, + filtro por status) | `id, nome, slug, status, criadoEm` + estado derivado + `planoKey` |
| **L2** | `DetalharTenantService` | `tenant.findUnique({id})` + `user.count({where:{tenantId}})` + `user.findFirst({where:{tenantId, role:"owner"}})` | L1 + `stripeCustomerId`, `owner {nome,email}`, `usuarios`, datas da assinatura |
| **L3** | `ResumoPlataformaService` | `tenant.groupBy(status)` + `subscription.findMany({select fechado})` + `reserva.count(30d)` | **só números** |
| **L4** | `ListarAuditoriaService` | `auditoriaAdmin.findMany` paginado, filtro por `tenantId`/`acao` | colunas da trilha |

⚠️ **Cruzar tenants é a exceção; consultar sem `tenantId` nunca foi — nem aqui.** (achado
**A1** do `invariantes-guard`.) Autorizar o diretório a cruzar tenants é fácil de ler como
"aqui não precisa de `tenantId`", e a leitura errada vaza dado de terceiro **dentro** da área
administrativa. Cada leitura tem o seu escopo, e ele é diferente:

| | Escopo | `tenantId` nas consultas derivadas |
|---|---|---|
| **L1** | todos os tenants, paginado | a junção com `Subscription` é `tenantId in [ids da página]` |
| **L2** | **exatamente um** tenant | **obrigatório em todas** |
| **L3** | agregado da plataforma | não se aplica (`count`/`groupBy`) |
| **L4** | a própria trilha | `tenantId` é **filtro de alvo** |
| **E1** | a leitura da escrita (`AlterarStatusTenantService`) | `findUnique` pela PK vinda do param |

São **cinco** leituras cross-tenant no total, não quatro: a escrita também lê um tenant
escolhido por quem chama (achado **A2**), e ela precisa estar na lista travada.

**Reuso de `derivarEstadoAssinatura`, sem N+1 e sem segunda implementação.** O
`EntitlementsService.situacao()` consulta **um** tenant por chamada — usá-lo em laço para L1/L3
seria N consultas. A saída é extrair dele a parte **pura**:

```ts
// core/subscriptions/services/EntitlementsService.ts
export function situacaoDaLinha(sub: Subscription, agora: Date): SituacaoCompleta
```

`situacao()` passa a ser `findUnique` + `situacaoDaLinha`. L1/L3 fazem **um** `findMany` e
chamam `situacaoDaLinha` por linha. O mapeamento (`planoKey` com `safeParse`, quais campos
entram na regra pura) fica num lugar só — que é o ponto do critério 15.

**Log de leitura (D4):** middleware `registrarLeituraAdmin` montado no router de leitura, que
emite uma linha estruturada (`{evento:"admin.leitura", adminId, rota, alvo, em}`) **depois** da
resposta. Middleware e não chamada no handler: handler é fácil de esquecer, middleware não.
O código diz, por escrito, que **não é fonte de verdade** — é `console.info`, sem retenção
garantida e sem consulta.

### §6. Escrita (b) — a alavanca

`AlterarStatusTenantService.execute({ tenantId, novoStatus, motivo, admin, ip })`:

```
tenant = findUnique(tenantId)             → 404 se não existe
if (tenant.status === novoStatus)         → auditoria(resultado:"sem_efeito"); devolve estado
$transaction:
   tenant.update({status: novoStatus})
   auditoriaAdmin.create({... resultado:"aplicado"})
```

**Uma transação, os dois efeitos.** Não existe desfecho em que o tenant foi suspenso e a trilha
não registrou — que é a única propriedade que faz a trilha valer alguma coisa.

**Idempotente com registro** (critério 19): repetir não é erro, mas **é registrado**. A forma do
campo `resultado` vem do `StripeWebhookEvent` (`aplicado | ignorado | fora_de_ordem | …`) — o
precedente da casa para "a ação chegou, e este foi o desfecho".

⚠️ **Não derruba as sessões abertas do lojista** (critério 20). Isso é a 0009. O que fecha o
acesso hoje é o `withTenant`, na requisição seguinte — verificado, não suposto.

### §7. Auditoria (D4)

```prisma
model AuditoriaAdmin {
  id         String   @id @default(uuid())
  adminId    String?             // ⚠️ ANULÁVEL — ver o parágrafo abaixo (achado CR1)
  adminEmail String              // o e-mail TENTADO. Sempre existe; nem sempre há conta atrás
  acao       String              // enum `AcaoAuditoria` em @aurea/contracts
  tenantId   String?             // ALVO, nunca escopo de consulta
  motivo     String?
  resultado  String              // aplicado | sem_efeito | recusado
  ip         String?
  criadoEm   DateTime @default(now())
  @@index([criadoEm]) @@index([tenantId]) @@index([adminId])
  @@map("auditoria_admin")
}
```

Ações registradas: `admin.login`, `admin.login.totp`, `admin.login.recuperacao`,
`admin.totp.ativado`, `admin.bloqueado`, `tenant.suspenso`, `tenant.reativado`.

⚠️ **`adminId` é anulável, e a razão é o evento que mais importa** (achado **CR1** do
`critique.md`). "Credenciais erradas" tem dois ramos: e-mail que existe com senha errada (há
`adminId`) e **e-mail que não existe** (não há). O segundo é a assinatura de alguém **sondando**
o login da plataforma — exatamente o que uma trilha de admin existe para mostrar. Com a coluna
`NOT NULL`, ele não teria onde ser gravado, e as duas saídas na hora do aperto seriam inventar um
`adminId` (linhas que apontam para nada) ou não gravar (critério 26 cumprido pela metade,
faltando justamente a metade que detecta ataque).

Isso muda o significado de `adminEmail`: ele **não** é "o e-mail do admin", é **o e-mail
tentado**. Nos eventos com conta os dois coincidem; nos de sondagem só ele existe. Não confundir
com a desnormalização — aquela existe para a trilha sobreviver ao admin **sumir**; esta é sobre
um admin que **nunca existiu**.

⚠️ Consequência: `adminEmail` passa a receber **string arbitrária de anônimo**. Normalizar
(trim + minúsculo) e **truncar** explicitamente — o `z.string().email()` do input já limita, mas
o truncamento é o que impede a tabela de virar depósito de payload.

**Append-only, e como isso é provado:** `RegistrarAuditoriaService` só expõe `registrar()`, que
só chama `create`. O teste `core/admin/routes.gate.spec.ts` lê o **código-fonte** de `src/` e
falha se encontrar `auditoriaAdmin.(update|delete|deleteMany|updateMany|upsert)` **ou** o nome da
tabela `auditoria_admin` perto de `$executeRaw`/`$queryRaw` (achado **A6** — o Prisma tem duas
portas a mais, e um tripwire com o vão de um `DELETE` avisa menos do que parece).

⚠️ **O nome do arquivo segue o padrão da casa**, não um inventado: já existem
`modules/agendamento/publicRoutes.gate.spec.ts` e `core/billing/webhookRoutes.gate.spec.ts`, que
leem o **stack real do router** e o comparam com uma allowlist nomeada. Reusar a forma é o que
impede o padrão de divergir (achado **A2**).

⚠️ **Honestidade sobre o alcance:** é garantia de **código**, não de banco. Fechar no banco
exigiria um segundo papel de Postgres (`REVOKE UPDATE, DELETE`), e o projeto tem uma
`DATABASE_URL` só, com direitos de dono. Está em §Escopo/Fora da spec com esse motivo — e não
vale escrever "trilha imutável" sem esta frase do lado.

### §8. #45 — a armadilha do reset (D6)

`RedefinirSenhaService`, **antes** do `$transaction` e antes de qualquer `deleteMany`:

```ts
if (user.tenant?.status !== "ativo") {
  throw new AppError(
    "Este estabelecimento está suspenso. Fale com o suporte.",
    403, "ESTABELECIMENTO_SUSPENSO"
  );
}
```

Zero consultas novas: o serviço já carrega `include:{user:{include:{tenant:true}}}` para a regra
de contexto da senha. `POST /auth/senha/esquecida` **não é tocada** — o porquê está na D6.

⚠️ **`!== "ativo"` é ALLOWLIST, e não pode virar `=== "suspenso"`** (achado **CR2**). As duas
formas se comportam igual hoje, porque `TenantStatus` tem dois valores — e é isso que torna a
troca invisível. No dia em que o enum ganhar um terceiro (`inadimplente`, `encerrado`, o que
for), a denylist deixa passar e a armadilha do #45 volta pela porta que esta spec fechou. O
comentário no código precisa dizer isto; sem ele, a linha é "simplificada" na primeira limpeza —
mesmo cuidado que o `TOLERANCIA_REVOGACAO_S` da 0007 carrega.

⚠️ **E o custo real: ~10 testes existentes quebram.** O fixture de
`core/auth/senha.http.spec.ts:90-99` é `user: { ...USER, tenant: { id, nome, slug } }` — **sem
`status`**. Então `undefined !== "ativo"` ⇒ `403`, e os testes do bloco de `/senha/redefinir`
que chegam ao serviço via `redefinicaoFeliz()` (linhas 348, 370, 385, 393, 404, 416, 449, 458,
472, 492) falham todos pela mesma causa, nenhum deles falando de suspensão. É trabalho mecânico
— mas dez testes vermelhos apontando para a linha nova são exatamente a pressão que produz a
inversão descrita acima.

### §9. Painel — a consequência da suspensão

`apps/painel/src/lib/api.ts` ganha um segundo ramo no interceptor, com as mesmas duas travas do
ramo de 402: reage **só** ao par `404` + `TENANT_NOT_FOUND`, e não redireciona se já estamos na
rota destino. Rota nova `/suspenso` com uma tela simples (reusa o formato da `AssinaturaPage`).

Verificado (**P1**): hoje o interceptor só trata `402 + ENTITLEMENT_REQUIRED`; um 404 cai no
`mensagemErro` genérico de cada tela. O ramo novo é acréscimo puro.

### §10. `apps/admin`

Vite + React + Tailwind + react-router + react-query + axios, espelhando `apps/painel`, **menos**:

- **sem `dev:tunnel`** (critério 32) — só `vite` em `localhost:5175`;
- **sem cookie**: `withCredentials: false`; a instância do axios recebe o bearer de um
  `SessaoAdminContext` que guarda o token em `useState` — **memória, nunca `localStorage`**;
- interceptor de `401` → limpa o estado e volta ao login;
- **nunca seta `--cor-primaria-*` no root** (critério 31, corrigido pelo achado **CR4**): não há
  tenant resolvido, então a rampa cai no fallback Aurea do preset
  (`packages/config/tailwind/preset.js:24-28`, `var(--cor-primaria-500, #6366f1)`). ⚠️ A regra é
  sobre as **CSS vars**, não sobre as classes: `@aurea/ui` usa `primaria-*` por dentro
  (`button.tsx:20-24`) e deve continuar usando — cumprir "nunca `primaria-*`" ao pé da letra
  exigiria forkar o design system. Consumir o preset de `@aurea/config` é, por isso, requisito e
  não conveniência.

Telas: `LoginPage` (senha → TOTP → ativação com QR + códigos), `TenantsPage`,
`TenantDetalhePage` (com o modal de confirmação exigindo motivo), `ResumoPage`, `AuditoriaPage`.

### §11. Bootstrap (R3)

`apps/api/scripts/admin.ts` (precedente: `scripts/assinatura.ts`), dois comandos:

- `criar <email> <nome>` — gera senha aleatória forte, imprime **uma vez**, cria a linha com
  `totpSecretCifrado = null` (o primeiro login obriga a ativação) e grava auditoria
  `admin.criado`;
- `senha <email>` — quebra-vidro do **R4**: gera senha nova e carimba `senhaAlteradaEm` com o
  relógio da aplicação, o que **derruba as sessões abertas** daquele admin.

## Mudanças no contrato (@aurea/contracts)

Arquivo novo `src/core/admin.ts`, exportado por `core/index.ts`. **Nenhum contrato existente
muda de forma** — só entra código de erro novo.

| Schema | Papel |
|---|---|
| `AdminLoginInput` | `{ email, senha }` — `senha` é `z.string().min(1)`, igual ao `LoginInput` (ninguém é trancado para fora por um deploy) |
| `AdminDesafio` | `{ desafio: "totp" \| "totp_cadastro", desafioToken, otpauthUri?, qrCodeDataUrl? }` |
| `AdminCodigoInput` | `{ desafioToken, codigo }` — 6 dígitos para TOTP |
| `AdminRecuperacaoInput` | `{ desafioToken, codigo }` — código longo |
| `AdminSessao` | `{ token, admin: { id, nome, email } }` (+ `codigosRecuperacao?` só na ativação) |
| `TenantAdminResumo` / `TenantAdminDetalhe` | **as projeções fechadas de L1/L2** — o contrato é onde a exceção da invariante 1 fica legível de fora |
| `ResumoPlataforma` | só números |
| `AcaoAuditoria` | `z.enum([...])` das 7 ações |
| `AuditoriaItem` / `PaginaAuditoria` | a trilha |
| `AlterarStatusTenantInput` | `{ motivo: z.string().trim().min(3).max(500) }` |
| `Pagina<T>` | **tipo TS** `{ itens: T[]; total; pagina; porPagina }` + factory zod `paginaDe(item)`. ⚠️ Zod não tem schema genérico (achado **CR5**): pedir "`Pagina<T>` genérico" leva a `itens: z.array(z.any())`, e aí o contrato para de contratar. O teto de `porPagina` (`max(100)`) mora no schema de **query**, que é a entrada — é ali que ele impede a paginação de virar dump |

⚠️ **`SenhaForte` (0006) NÃO é aplicada no `AdminLoginInput`** — é schema de *entrada de login*,
e exigir política ali tranca para fora quem tem senha antiga. A política vale no **CLI**, que é
quem cria a senha. Mesma decisão que `LoginInput.senha` já carrega.

## Verificação das invariantes (evidências)

| Invariante | Como é garantida nesta feature | Evidência |
|---|---|---|
| **Isolamento por tenant** | ⚠️ **Exceção deliberada e declarada.** Quatro leituras cross-tenant nomeadas (L1–L4), cada uma com `select` fechado, todas em `core/admin/services/leitura/`; duas escritas por **um** serviço. **Nenhuma** consulta cross-tenant fora desse diretório | `spec.md` §Invariantes (tabela) · teste estrutural `admin.superficie.spec.ts` trava a lista de serviços **e** a lista de rotas · testes de projeção por leitura |
| | Nenhum caminho novo cruza tenant na superfície do **assinante**: `ensureAdmin` popula `req.admin`, e `withTenant` continua lendo `req.user` | `ensureAdmin.ts` (não escreve `req.user`) · teste "token de lojista em `/admin/*` ⇒ 401" e "token de admin em rota privada ⇒ 401" |
| | Os 3 modelos novos sem `tenantId` são exceção da família do `StripeWebhookEvent`/`CadastroPendente`: `PlatformAdmin` e `CodigoRecuperacaoAdmin` **não podem** ter dono; `AuditoriaAdmin.tenantId` é **alvo**, nunca escopo | docstrings no `schema.prisma`, no formato dos 3 precedentes |
| **Entitlement** | **Nenhuma exceção nova, nenhuma usada.** `ensureEntitlement` não aparece em `/admin/*` — não existe assinatura da SeabraTech consigo mesma. O admin **não escreve** em `Subscription` (fora de escopo) | `core/admin/routes.ts` · teste "nenhuma rota de `/admin` monta `ensureEntitlement`" · teste estrutural: `subscription.update|create` ausente de `core/admin/` |
| | O estado de assinatura que o admin **vê** sai de `derivarEstadoAssinatura`, via `situacaoDaLinha` extraída do `EntitlementsService`. Uma implementação só | `situacaoDaLinha` · teste comparando L1 com `EntitlementsService.situacao()` para o mesmo tenant |
| | Contar reservas (L3) não é consumir o módulo: é `count`, não devolve linha nenhuma | teste de projeção de L3 (só números) |
| **Superfície endurecida** | Login do admin é anônimo e é o alvo mais valioso: rate-limit por IP + **bloqueio por conta** no TOTP (o que fecha) + zod forte + resposta genérica + **zero `Set-Cookie`** | `adminRateLimiter.ts` · `falhasTotp`/`bloqueadoAte` · teste "5 falhas bloqueiam" · teste "nenhuma resposta de `/admin` traz `set-cookie`" |
| | Nenhuma rota `public/*` criada ou alterada. Das duas rotas anônimas da 0007, só o **passo 2** muda, e só para recusar antes de consumir o token | `RedefinirSenhaService` §8 · teste "passo 1 segue 202 e segue enviando para tenant suspenso" |
| | `apps/admin` sem túnel: a superfície não fica exposta na internet por configuração de dev | `apps/admin/package.json` sem `dev:tunnel` |

## Verificação de premissas

| # | Premissa | Estado | Evidência / consequência |
|---|---|---|---|
| **P1** | O painel trata `404` de rota privada como erro genérico (então o ramo novo é acréscimo) | ✅ | `apps/painel/src/lib/api.ts` só reage a `402 + ENTITLEMENT_REQUIRED` |
| **P2** | `derivarEstadoAssinatura` é pura e chamável em lote | ✅ | `packages/contracts/src/core/assinatura.ts` — recebe `agora` por parâmetro, sem `new Date()` interno. Exige extrair `situacaoDaLinha` para não virar N+1 (§5) |
| **P3** | A contagem de reservas de L3 tem índice | ❌ | `Reserva` tem `@@index([tenantId])` e `@@index([tenantId, status])`; **não há índice por `createdAt`**. Uma contagem cross-tenant por janela é **seq scan**. **Tratamento:** aceito e declarado — a base de dev tem 4 tenants, e criar índice agora seria fundação para um problema que não existe (mesmo raciocínio do #30/#38). Vira item de roadmap com o gatilho escrito ("quando a tela do resumo demorar") |
| **P4** | `TenantStatus` já é aplicado nos 3 pontos, então a alavanca tem efeito imediato | ✅ | `withTenant.ts:22` · `TenantAtivoService` · `AutenticarAssinanteService.ts:44` |
| **P5** | Nada em produção escreve `Tenant.status` hoje (a alavanca é a primeira) | ✅ | único `tenant.update` é `CriarCheckoutSessionService.ts:185` (escreve `stripeCustomerId`) |
| **P6** | `RedefinirSenhaService` já tem o tenant carregado (o #45 custa 0 consultas) | ✅ | `include: { user: { include: { tenant: true } } }` |
| **P7** | Nenhum teste existente quebra com o middleware novo | ✅ | `ensureAdmin` só é montado em rotas novas. **Diferente da 0007**, onde o middleware alterado atingiu 51 testes em 6 arquivos (C2). O helper `shared/testing/sessao.ts` ganha um irmão `sessaoAdmin.ts` para os testes novos não divergirem |
| **P8** | `otplib` e `qrcode` instaláveis e sem peer-dep conflitante com Node 20 | ⚠️ **a verificar na 1ª tarefa** | Se algum falhar, o plano B é TOTP próprio sobre `node:crypto` (HMAC-SHA1 + base32) — mais código, mesma decisão de produto. Não bloqueia a spec, mas muda uma tarefa |
| **P9** | `apps/*` entra sozinho no workspace e no Turborepo | ✅ | `pnpm-workspace.yaml` usa `apps/*`; `turbo.json` define as tasks por nome. ⚠️ Consequência: `pnpm dev` na raiz passa a subir **4** processos — declarar no README |

## Arquivos por app (criar/alterar)

### contracts (`@aurea/contracts`)
- **criar** `src/core/admin.ts` · **alterar** `src/core/index.ts` (export)
- **criar** `src/core/admin.spec.ts` (validação dos schemas: motivo obrigatório, código de 6
  dígitos, paginação)

### api
- **criar** `prisma/migrations/…_0008_area_administrativa/` — 3 tabelas + 1 relação. **Aditiva.**
- **alterar** `prisma/schema.prisma` — `PlatformAdmin`, `CodigoRecuperacaoAdmin`,
  `AuditoriaAdmin` (com os docstrings de exceção)
- **criar** `src/shared/auth/toleranciaRevogacao.ts` (§0) · **alterar** `ensureAuthenticated.ts`
- **criar** `src/shared/infra/cripto/cifraSimetrica.ts` (+ `.spec.ts`)
- **criar** `src/shared/infra/totp/totp.ts` (+ `.spec.ts`)
- **criar** `src/shared/testing/sessaoAdmin.ts`
- **alterar** `src/shared/types/express.d.ts` (`req.admin`)
- **alterar** `src/env.ts` (`ADMIN_JWT_SECRET`, `ADMIN_JWT_EXPIRES_IN`, `ADMIN_TOTP_KEY` — as
  três opcionais no schema, fail-closed em runtime)
- **criar** `src/core/admin/routes.ts`, `http/ensureAdmin.ts`, `http/adminRateLimiter.ts`,
  `http/exigeConfiguracaoAdmin.ts` (o 503), `http/registrarLeituraAdmin.ts`
- **criar** `src/core/admin/services/auth/{AutenticarAdminService, ConcluirLoginAdminService,
  AtivarTotpAdminService, UsarCodigoRecuperacaoService, emitirTokenAdmin, desafioAdmin}.ts`
- **criar** `src/core/admin/services/leitura/{ListarTenants, DetalharTenant, ResumoPlataforma,
  ListarAuditoria}Service.ts`
- **criar** `src/core/admin/services/escrita/AlterarStatusTenantService.ts`
- **criar** `src/core/admin/services/RegistrarAuditoriaService.ts`
- **alterar** `src/core/subscriptions/services/EntitlementsService.ts` (extrair
  `situacaoDaLinha`)
- **alterar** `src/core/auth/services/RedefinirSenhaService.ts` (#45)
- **alterar** `src/shared/http/routes.ts` (montar `/admin`) · `src/container.ts`
- **criar** `scripts/admin.ts` · **alterar** `package.json` (script `admin`, deps `otplib`,
  `qrcode`)
- **testes:** `core/admin/admin.http.spec.ts`, `admin.superficie.spec.ts`,
  `admin.totp.spec.ts`, `admin.auditoria.spec.ts`, `core/admin/services/leitura/*.spec.ts`,
  e o caso do #45 em `core/auth/senha.http.spec.ts`

### apps/admin (novo)
`package.json`, `vite.config.ts`, `tailwind.config.js`, `postcss.config.js`, `tsconfig*.json`,
`index.html`, `.eslintrc`/`eslint.config`, `src/{main.tsx,routes.tsx,index.css}`,
`src/lib/{api.ts,erros.ts}`, `src/contexts/SessaoAdminContext.tsx`,
`src/pages/{LoginPage,TenantsPage,TenantDetalhePage,ResumoPage,AuditoriaPage}.tsx`

### painel
- **alterar** `src/lib/api.ts` (ramo `404 + TENANT_NOT_FOUND`) · `src/routes.tsx`
- **criar** `src/pages/SuspensoPage.tsx`

### agendar
**Nenhuma alteração.**

## Ordem de execução

```
0. movimentação pura (§0) — commit próprio, 370 verdes antes e depois
1. contracts  → src/core/admin.ts + build
2. api-schema → prisma models + migration + prisma generate
3. api-infra  → cifra, totp, tolerância, env, express.d.ts
4. api-auth   → ensureAdmin + 4 rotas de login + auditoria de autenticação
5. api-leitura→ situacaoDaLinha + L1..L4 + log de leitura + teste estrutural
6. api-escrita→ AlterarStatusTenantService + 2 rotas
7. api-#45    → RedefinirSenhaService + teste
8. cli        → scripts/admin.ts
9. painel     → interceptor + SuspensoPage
10. apps/admin→ scaffold + telas
```

⚠️ **O passo 7 (#45) não vai para o fim.** Ele fica logo depois da escrita existir, e antes do
front, porque é a metade que impede a spec de criar uma armadilha ao entregar a alavanca. Ficar
por último é como ele viraria "sobra de sprint".

## Riscos / rollback

| Risco | Tamanho real | Tratamento |
|---|---|---|
| **Tamanho da spec** | ~10 etapas, 3 tabelas, app novo, ~35 arquivos novos na api + ~20 no app. **É maior que a 0007.** | O gate recebe o número, não uma sensação. Linha de corte sugerida: adiar `apps/admin` (etapa 10) e entregar 0008 só com API + CLI, virando 0008b o app. Perde-se usabilidade, não segurança |
| **Primeiro RBAC do sistema** | `ensureAdmin` é portão novo, montado só em rotas novas | **P7**: nenhum teste existente quebra. Contraste explícito com a 0007, onde o middleware alterado derrubou 51 testes |
| **`situacaoDaLinha` mexe no `EntitlementsService`** | É a fonte da invariante 2 | Extração **pura**, sem mudança de comportamento: `situacao()` continua com a mesma assinatura e passa a delegar. Commit próprio, com a suíte de assinatura verde antes e depois |
| **`ADMIN_*` ausentes em produção** | Superfície de admin sem segredo próprio | `503` na superfície inteira, montado antes das rotas. **Nunca** fallback para `JWT_SECRET` (D8) — o fallback é o modo de falha silencioso que importa |
| **Segredo TOTP** | Dump do banco | AES-256-GCM com chave fora do banco. ⚠️ A chave viver no mesmo ambiente da app é limitação declarada: protege dump de banco, não comprometimento do host |
| **Rollback** | Migration **aditiva** (3 tabelas, zero coluna em tabela existente) | Reverter = reverter o deploy de api+painel e não subir `apps/admin`. As tabelas ficam órfãs sem quebrar nada. ⚠️ Exceção: reverter o deploy **não reverte a suspensão** (ela está no banco). Um rollback depois de suspender deixa o tenant cortado **e** a armadilha do #45 de volta — a ordem certa de reversão é reativar o tenant primeiro, deploy depois |
| **Sem flag de desligamento** | Coerente com 0004 (`ASSINATURA_ENFORCEMENT` removido), 0006 e 0007 | Uma flag aqui seria "não auditar" ou "não exigir TOTP" — bypass permanente da metade que protege. A ausência das envs já é o desligamento, e ele é fail-**closed** |
| **P3 (seq scan em L3)** | Base de dev: 4 tenants | Aceito e declarado, com gatilho escrito para revisitar |

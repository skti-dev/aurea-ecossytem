# Plano — [0041] Vincular a conta Stripe que o lojista já tem

## Design técnico

### Banco (migration `*_0041_vinculo_conta_stripe`)

- `enum OrigemContaRecebimento { criada vinculada }`; `ContaRecebimento.origem OrigemContaRecebimento @default(criada)`
  (as linhas de hoje são todas criadas).
- `ContaRecebimento.cobrancasHabilitadasDesde DateTime?` — monotônico por conta (C12). Backfill no SQL da migration:
  `= COALESCE("sincronizadoEm", now())` onde `"cobrancasHabilitadas"` **ou** existe `agendamento_sessoes_pagamento` (nome
  real a conferir no schema) com o mesmo `tenantId` e `stripeContaId`.
- Tabela `estados_oauth_recebimento` (`EstadoOAuthRecebimento`): `id uuid`, `tenantId @unique` (um pendente por
  estabelecimento), `userId`, `stateHash @unique`, `expiraEm`, `criadoEm`; `@@index([expiraEm])`. Sem relação Prisma
  (no padrão das trilhas: sem escrita aninhada, sem cascata surpresa) — a linha vence em 10 min e a limpeza a apaga.

### Escritor único (`EscritorContaRecebimento`)

Todas as escritas em `contaRecebimento` e em `estadoOAuthRecebimento` moram nele (o gate de escritores ganha a tabela
nova).

- `guardarEstadoOAuth(tenantId, userId, stateHash, expiraEm)` — `upsert` por `tenantId` (um pedido novo substitui).
- `consumirEstadoOAuth(tenantId, userId, stateHash, agora)` → `deleteMany({ where: { stateHash, tenantId, userId,
  expiraEm: { gt: agora } } })`; devolve `count`. Recusa `tenantId`/`userId`/`stateHash` vazios com `Error` genérico.
- `vincular(tenantId, stripeContaId, origem)` — o `create` de hoje ganha `origem` (a 0020 passa `"criada"`).
- `trocarPorVinculada(tenantId, stripeContaIdAntigo, nova)` → `updateMany` com a REGRA no `where` (C10):
  `{ tenantId, stripeContaId: antigo, OR: [ { desconectadaEm: { not: null } }, { semAcessoDesde: { not: null } },
  { origem: "criada", cobrancasHabilitadas: false, cobrancasHabilitadasDesde: null } ] }`; `data` zera todas as colunas
  de estado (como o `reconectar`), `stripeContaId: nova`, `origem: "vinculada"`, `cobrancasHabilitadasDesde: null`.
  Devolve `count`.
- `aplicar(...)` (existente): depois da escrita de hoje, se a leitura trouxe `charges_enabled`, um segundo `updateMany`
  `{ tenantId, stripeContaId, cobrancasHabilitadasDesde: null }` → `{ cobrancasHabilitadasDesde: agora }`.

### Regra "pode vincular" (função pura, `core/recebimentos/services/regraVinculo.ts`)

`podeVincularLinha(linha | null): boolean` = sem linha · `desconectadaEm` · `semAcessoDesde` · (`origem === "criada"` e
`!cobrancasHabilitadas` e `cobrancasHabilitadasDesde === null`). É a MESMA regra do `where` do `trocarPorVinculada`
(teste de equivalência por tabela). A projeção do painel usa `vinculoConfigurado() && dono && podeVincularLinha(linha)`.

### `IniciarVinculoRecebimentoService` — `POST /recebimentos/vinculo`

1. `vinculoConfigurado()` (chave do Stripe **e** `STRIPE_CONNECT_CLIENT_ID`), senão `503 RECEBIMENTOS_INDISPONIVEL`;
2. lê a linha por `{ tenantId }`; `!podeVincularLinha` ⇒ `409 VINCULO_NAO_PERMITIDO`;
3. `gerarToken()` / `hashToken()` (`shared/infra/tokens/tokenOpaco.ts`); `escritor.guardarEstadoOAuth(..., agora + 10
   min)`;
4. URL por `obterStripe().oauth.authorizeUrl({ response_type: "code", client_id: env.STRIPE_CONNECT_CLIENT_ID, scope:
   "read_write", redirect_uri: \`${env.APP_PAINEL_URL}/recebimentos/vinculo\`, state })` — local, sem rede; tudo de env;
5. devolve `{ url }`. O `state` em claro só existe nessa resposta.

### `ConfirmarVinculoRecebimentoService` — `POST /recebimentos/vinculo/confirmar`

Ordem fixa (cada passo só depois do anterior):
1. `vinculoConfigurado()` ⇒ senão 503;
2. `consumirEstadoOAuth(tenantId, userId, hashToken(state))` — `count !== 1` ⇒ `400 VINCULO_EXPIRADO` (**nenhuma
   chamada ao Stripe**, C5);
3. pré-checagem da regra pela linha atual (barata; a de verdade é o passo 6): não vale ⇒ `409 VINCULO_NAO_PERMITIDO`
   **antes** de trocar o código (o código não usado vence sozinho; nada a desfazer);
4. `obterStripe().oauth.token({ grant_type: "authorization_code", code }, { maxNetworkRetries: 0, timeout: 10_000 })`.
   `StripeInvalidGrantError` ⇒ `400 VINCULO_EXPIRADO`; outro erro ⇒ log (tipo, código, mensagem do Stripe — sem o
   `code`) e `503`. Da resposta, lê SÓ `stripe_user_id`, `scope`, `livemode` (C8; gate);
5. valida `^acct_[A-Za-z0-9]+$`, `scope === "read_write"`, `livemode === env.STRIPE_SECRET_KEY.startsWith("sk_live_")`
   ⇒ senão `desfazerSeOrfa(acct)` e `503`;
6. escreve: sem linha ⇒ `escritor.vincular(tenantId, acct, "vinculada")`; com linha ⇒ `escritor.trocarPorVinculada`.
   - mesma conta que já está na linha do tenant (o dono revinculou a própria vinculada desconectada) ⇒ `trocarPorVinculada`
     de `acct` para `acct` funciona (zera estado e limpa as marcas) — caso coberto por teste;
   - `P2002` no `stripeContaId` ⇒ a conta é de outro estabelecimento ⇒ `409 CONTA_STRIPE_EM_USO`, **sem** desfazer
     (ela está numa linha);
   - `count === 0` ⇒ a regra deixou de valer ⇒ `desfazerSeOrfa(acct)` e `409 VINCULO_NAO_PERMITIDO`;
7. `escritor.liberarVerificacao(tenantId)` e releitura `RelerContaStripeService` com 3 s (fail-open, como o POST da 0020);
8. devolve `projetarContaRecebimento(linhaAtual, true)` com `podeVincular`.

`desfazerSeOrfa(acct)`: `contaRecebimento.findUnique({ where: { stripeContaId: acct }, select: { tenantId: true } })`;
só sem linha ⇒ `oauth.deauthorize({ client_id, stripe_user_id: acct })` best-effort (log, sem relançar). É a única
leitura por `stripeContaId` fora do webhook, e não devolve nada a ninguém (só decide se desfaz).

### `IniciarCadastroRecebimentoService` (0020) — conta vinculada

No começo de `resolverConta`: linha com `origem === "vinculada"` e sem `desconectadaEm`/`semAcessoDesde` ⇒ `409
CONTA_VINCULADA` ("Esta conta é a que você já tinha no Stripe. Resolva as pendências pelo seu Stripe."), sem chamar o
Stripe. Vinculada desconectada ⇒ segue o caminho de hoje (`trocarConta` cria uma conta nova, `origem: "criada"` pelo
`reconectar`, que passa a gravar `origem: "criada"`).

### Rotas (`core/recebimentos/routes.ts`)

```
POST /vinculo            ensureAuthenticated → withTenant → ensurePapel("owner") → rateLimitVinculoRecebimento → parse {}
POST /vinculo/confirmar  ensureAuthenticated → withTenant → ensurePapel("owner") → rateLimitVinculoRecebimento → parse
```
`rateLimitVinculoRecebimento`: por tenant, **10 por hora somando as duas** (mesma instância), `skipFailedRequests:
false` (um `state` errado gasta cota: freia tentativa de adivinhar). Fora do portão de entitlement (rota de conta).

### Limpeza (core/0037)

`LimparExpiradosService` ganha `estadoOAuthRecebimento.deleteMany({ where: { expiraEm: { lt: agora } } })` e o resumo
`estadosOAuth`. O `cadastroPendente.gate` (G5) continua valendo; a nova operação é travada no gate de escritores (a
limpeza entra na lista de quem toca a tabela, só com `deleteMany` por `expiraEm`).

### Painel

- `lib/api/recebimentos.ts`: `iniciarVinculo()` e `confirmarVinculo({ code, state })`.
- `lib/recebimentos.ts`:
  - `apresentarConta` passa a receber `origem`/`podeVincular`: ação **"abrir_stripe"** para vinculada em
    `cadastro_pendente`/`com_pendencias`/ativa com pendência (C14); `podeVincular` ⇒ ação secundária "Já tenho conta no
    Stripe" (e "Prefiro usar a conta que já tenho" quando há uma criada pendente);
  - `rotuloOrigem(origem)` (C15);
  - `lerRetornoVinculo(params)` ⇒ `{ tipo: "cancelado" } | { tipo: "confirmar", code, state } | { tipo: "invalido" }`;
  - guarda de envio único em memória de módulo: `jaEnviado(code): boolean` / `marcarEnviado(code)` (C6).
- `pages/RecebimentosVinculoPage.tsx` (rota `recebimentos/vinculo`, fora do paywall, dentro do `Protegida`): no efeito,
  com `useRef` + guarda de módulo, lê os parâmetros, `window.history.replaceState({}, "", "/recebimentos/vinculo")`
  **antes** do POST, `<meta name="referrer" content="no-referrer">` (padrão de `RedefinirSenhaPage`), chama
  `confirmarVinculo` uma vez, `setQueryData` da conta, toast e `navigate("/recebimentos", { replace: true })`. Erro ⇒
  toast com a mensagem da api e volta. `access_denied` ⇒ toast local (C3), sem api.
- `RecebimentosPage`: botões (primário à direita = "Criar conta no Stripe"/ação de hoje; secundário "Já tenho conta no
  Stripe"), rótulo da origem, `abrir_stripe` tratado (link para `dashboard.stripe.com`, que já existe).

## Mudanças no contrato (@aurea/contracts) — `core/recebimentos.ts`

```ts
export const OrigemContaRecebimento = z.enum(["criada", "vinculada"]);
// ContaRecebimentoPainel (.strict) ganha:
origem: OrigemContaRecebimento.nullable(),   // null = sem conta
podeVincular: z.boolean(),                    // false para quem não é dono
export const IniciarVinculoRecebimentoInput = z.object({}).strict();
export const ConfirmarVinculoRecebimentoInput = z.object({
  code: z.string().min(1).max(256).regex(/^[A-Za-z0-9_-]+$/),
  state: z.string().min(1).max(128).regex(/^[A-Za-z0-9_-]+$/)
}).strict();
export const SessaoVinculoRecebimento = SessaoCadastroRecebimento; // { url }
```
(O formato exato do `code` do Stripe é `ac_…`; o regex aceita letras, dígitos, `_` e `-`. O `state` é base64url de
`gerarToken()` — conferir o alfabeto real no `tokenOpaco.ts`.)

## Verificação das invariantes (evidências)
| Invariante | Como é garantida nesta feature | Evidência |
|---|---|---|
| Isolamento — rota | `ensureAuthenticated → withTenant → ensurePapel("owner")`; corpo `.strict()` só com `code`/`state` | padrão de `core/recebimentos/routes.ts:53-65` |
| Isolamento — `state` | guardado com `tenantId`+`userId` do servidor; consumo por `deleteMany` com os DOIS da sessão + hash + validade; `count === 1` antes do Stripe | `tokenOpaco.ts:27-31,46,60`; `RedefinirSenhaService.ts:140` |
| Isolamento — `acct_` | só da resposta do `oauth.token` com a chave da plataforma; nunca do cliente | C7; gate (b) |
| Isolamento — escrita | escritor único, `tenantId` no `where`, regra no `where` | `EscritorContaRecebimento.ts:49-77` (padrão do `reconectar`); `contaRecebimentoWriters.gate.spec.ts:22-26` |
| Isolamento — uma conta, um tenant | `stripeContaId @unique`; `P2002` ⇒ 409 sem desfazer | `schema.prisma:1007` |
| Isolamento — `deauthorize` | só `acct_` fora de toda linha (D6) | `desfazerSeOrfa`; gate (c) |
| Isolamento — webhook | inalterado: tenant por `event.account` no nosso banco; `deauthorized` já é terminal | `ProcessarEventoConnectService.ts:66-82` |
| Entitlement | fora do portão (rota de conta), como a 0020; cobrar segue atrás de `ensureEntitlement` + `podeCobrar` | `invariantes.md` §2; `recebimentos.gate.spec.ts:72-77` |
| Superfície | nenhuma rota anônima nova; retorno do Stripe numa página do painel → POST com cookie + `x-aurea-cliente` (CSRF da 0034); URL do Stripe só de env | D4; `requisicaoPropria.gate.spec.ts` |
| Sessão esperada | `recebimentosRoutes` entra no `sessaoEsperada.gate.spec.ts` (hoje fora) | `sessaoEsperada.gate.spec.ts:90-94` |
| Tokens do OAuth | nunca lidos/guardados/logados | gate (b) |

## Verificação de premissas
| Premissa | Status | Evidência |
|---|---|---|
| stripe-node 22.5 tem `oauth.authorizeUrl` (local), `oauth.token`, `oauth.deauthorize` | ✅ | `stripe/esm/resources/OAuth.js:9-41`, `OAuth.d.ts:9-48` |
| `StripeInvalidGrantError` para código usado/vencido | ✅ | `stripe/esm/Error.js:27-45,195-217` |
| Código de 5 min, uso único; trocar duas vezes revoga | ✅ (docs) | docs.stripe.com/connect/oauth-reference |
| `account.application.deauthorized` já é tratado e é terminal | ✅ | `ProcessarEventoConnectService.ts:80-82` |
| A releitura não depende de campo exclusivo de conta criada | ✅ (código) / ⚠️ conferir no teste (R2) | `traduzirContaStripe.ts:17-35` |
| Infra de portador de uso único | ✅ | `shared/infra/tokens/tokenOpaco.ts` |
| Nada guarda "já habilitou cobranças" hoje | ✅ ⇒ coluna nova + backfill | `schema.prisma:1011`; `EscritorContaRecebimento.ts:63,127` |
| Backfill alcança a tabela de sessões de pagamento pelo SQL | ✅ | `schema.prisma:1177-1182` (`SessaoPagamento.stripeContaId`) |
| StrictMode no dev (efeito duplo) e remonte na troca de sessão | ✅ ⇒ guarda de módulo + `replaceState` antes do POST + C5 | `painel/src/main.tsx:25,35`; `lib/sessao.ts:38-39` |
| `redirect_uri` de teste aceita o túnel do dev | ⚠️ R2 — passo do deploy/teste | docs não dizem; o túnel é HTTPS |
| Account Link não serve para conta não criada pela plataforma | ⚠️ assumido; o desenho não chama (C14) | docs só documentam para contas criadas |

## Arquivos por app (criar/alterar)
### contracts
- `packages/contracts/src/core/recebimentos.ts` (+ spec).
### api
- `prisma/schema.prisma` + migration `*_0041_vinculo_conta_stripe` (enum, 2 colunas, tabela, backfill).
- `src/env.ts` (`STRIPE_CONNECT_CLIENT_ID`, `^ca_`, opcional) e `.env.example`.
- `src/shared/infra/stripe/StripeClient.ts`: `vinculoConfigurado()`.
- `src/core/recebimentos/services/EscritorContaRecebimento.ts` (métodos novos; `aplicar` com o carimbo).
- criar `services/regraVinculo.ts`, `services/IniciarVinculoRecebimentoService.ts`,
  `services/ConfirmarVinculoRecebimentoService.ts`, `http/rateLimitVinculoRecebimento.ts` (no arquivo de limiters
  existente, se couber).
- `services/projetarContaRecebimento.ts`, `ObterContaRecebimentoService.ts` (origem, podeVincular).
- `services/IniciarCadastroRecebimentoService.ts` (409 `CONTA_VINCULADA`; `reconectar` grava `criada`).
- `routes.ts` (2 rotas).
- `src/core/limpeza/LimparExpiradosService.ts` (+ log).
- gates: `recebimentos.gate.spec.ts` (rotas e pilhas), `contaRecebimentoWriters.gate.spec.ts` (tabela nova; (a) só o
  Escritor e a limpeza tocam `estadoOAuthRecebimento`, a limpeza só por `expiraEm`; (b) `oauth.token(` num arquivo só e
  `access_token`/`refresh_token`/`stripe_publishable_key` em nenhum arquivo de `src/`; (c) `oauth.deauthorize(` só no
  serviço de confirmação, dentro de `desfazerSeOrfa`), `sessaoEsperada.gate.spec.ts` (inclui `recebimentosRoutes`).
- testes: `regraVinculo.spec.ts` (tabela + equivalência com o `where`), `IniciarVinculo…spec`, `ConfirmarVinculo…spec`
  (ordem, uso único, livemode/scope/acct, P2002, count 0, desfazer só órfã, sem retry), `EscritorContaRecebimento.spec`
  (carimbo monotônico, troca condicional), `recebimentos.http.spec.ts` (rotas novas: 401/403/404/409/400/429/503,
  corpo estrito, `state` de outro tenant/usuário ⇒ 400 sem Stripe, `409 SESSAO_DIVERGENTE`), limpeza.
### painel
- `lib/api/recebimentos.ts`, `hooks/useRecebimentos.ts` (mutações), `lib/recebimentos.ts` (+ spec),
  `pages/RecebimentosPage.tsx`, criar `pages/RecebimentosVinculoPage.tsx`, `routes.tsx` (rota fora do paywall).
### agendar
- nenhum.
### docs
- `deploy.md` (OAuth no Connect, `redirect_uri` por modo, `client_id`, envs; passo de conferência R2), glossário
  ("Conta vinculada"), context-map, invariantes (§1 e §2), roadmap (#132).

## Ordem de execução
contracts → api (migration → env → escritor → regra → serviços → rotas → limpeza → gates → testes) → painel (api/hook →
lib + spec → página de retorno → tela) → docs.

## Riscos / rollback
- Migration aditiva (enum, duas colunas com default/nulo, uma tabela). Rollback do código: reverter o merge; as colunas
  ficam inertes.
- Sem `STRIPE_CONNECT_CLIENT_ID`, nada muda para o lojista (C17).
- R1–R10 da spec.

## Emendas da revisão (2026-11-13) — VALEM SOBRE O TEXTO ACIMA

Três validadores (api, painel, invariantes) deram **GO com ajustes**. Tudo o que é procedente entrou aqui; onde houver
conflito com as seções acima, vale esta seção.

### Dinheiro (obrigatórios do guard e da crítica da api)

- **E1 — regra de troca nova (substitui a regra do `trocarPorVinculada` e do `podeVincularLinha`).** Pode vincular
  quando: sem linha · `desconectadaEm` (terminal) · **nunca cobrou** = `cobrancasHabilitadasDesde: null` **e**
  `cobrancasHabilitadas: false` **e** a porta `HistoricoCobrancasDaConta.houveSessao(tenantId, stripeContaId)` falsa.
  `semAcessoDesde` sozinho **não** basta (marca inferida e reversível). `where` do escritor:
  `{ tenantId, stripeContaId: antigo, OR: [ { desconectadaEm: { not: null } }, { cobrancasHabilitadasDesde: null,
  cobrancasHabilitadas: false } ] }`. A porta é conferida no serviço no início, na pré-checagem e **logo antes** da
  escrita.
- **E2 — porta `HistoricoCobrancasDaConta`** (token DI no `core/recebimentos`, no padrão de
  `RevogarSessoesPublicasDoTenant`), implementada no agendamento por uma contagem de `sessaoPagamento` com
  `{ tenantId, stripeContaId }` (recusa vazio); ligada no `container.ts`. Gate: o core não importa o módulo.
- **E3 — carimbo atômico.** No `aplicar`, o carimbo `cobrancasHabilitadasDesde` entra na MESMA transação da escrita da
  leitura (a escrita de hoje + o `updateMany` condicional do carimbo num `$transaction`). O `reconectar` da 0020 passa a
  zerar `cobrancasHabilitadasDesde` e gravar `origem: "criada"` (conta nova). A troca de `acct` para `acct` não existe
  mais (E4).
- **E4 — mesma conta (C12b):** `acct === linha.stripeContaId` ⇒ `escritor.revincularMesma(tenantId, acct, agora)`:
  `updateMany({ where: { tenantId, stripeContaId: acct } })` limpando `desconectadaEm`/`semAcessoDesde` e gravando
  `vinculadaEm`, **sem** mexer em `origem` nem no carimbo. Depois relê.
- **E5 — `vinculadaEm` (C12c).** Coluna nova `DateTime?`, gravada no `vincular`, no `trocarPorVinculada` e no
  `revincularMesma`. O `desconectar` (webhook) ganha a data do evento: `where` com `OR: [{ vinculadaEm: null },
  { vinculadaEm: { lte: eventoCriadoEm } }]`.
- **E6 — `P2002` por alvo.** `meta.target` com `stripeContaId` ⇒ `409 CONTA_STRIPE_EM_USO` (+ `desfazerSeOrfa`, que só
  desfaz sem linha VIVA). Com `tenantId` (um `POST /cadastro` concorrente criou a linha) ⇒ relê por tenant: mesma conta
  ⇒ sucesso; senão ⇒ `desfazerSeOrfa` + `409 VINCULO_NAO_PERMITIDO`.
- **E7 — erro desconhecido depois do token:** `try` na escrita; log com o tenant (sem o `code`), `desfazerSeOrfa`
  best-effort, `503`. Timeout no `oauth.token` ⇒ log de alerta, `503`, conexão possivelmente pendurada (R6).
- **E8 — "órfã" = sem linha VIVA** (`desconectadaEm: null`). `desfazerSeOrfa` lê `findFirst({ where: { stripeContaId,
  desconectadaEm: null } })`. Correção de texto: o `ReconciliarPagamentosService.ts:218` também lê por `stripeContaId`;
  esta é a segunda leitura fora do webhook, e não devolve nada a ninguém.

### Stripe / operação

- **E9 — modo da chave:** `chaveDeProducao` e `urlPublicaHttps` saem de `modules/agendamento/.../ambientePagamento.ts`
  para `shared/infra/stripe/ambiente.ts` (o agendamento passa a importar de lá; o core não importa o módulo). `livemode`
  confere com `chaveDeProducao(env.STRIPE_SECRET_KEY)` — `sk_live_` e `rk_live_` são produção.
- **E10 — `vinculoConfigurado()`** = chave + `STRIPE_CONNECT_CLIENT_ID` + (chave de teste **ou** `APP_PAINEL_URL`
  https pública). Aviso no boot quando faltar só a URL.
- **E11 — retries:** `maxNetworkRetries: 0` explícito (o default da casa é 2), sabendo do R7.
- **E12 — log sem segredo:** o log dos erros do OAuth redige `ac_[A-Za-z0-9]+`; nunca loga `code`/`state`. Comparar o
  erro por `erro.type === "StripeInvalidGrantError"` (padrão da casa).
- **E13 — rate-limit:** um limitador por rota, 10/h por tenant cada (o `state` tem 256 bits; não há o que adivinhar).
  Mensagem leiga no `429`.
- **E14 — `CONTA_VINCULADA`:** o `IniciarCadastroRecebimentoService` confere `origem === "vinculada"` em todo ponto que
  devolveria o `acct_` da linha, inclusive depois da releitura; nunca chama `accountLinks` para vinculada.
- **E15 — desvio declarado do `tokenOpaco`:** o `state` é consumido ANTES do efeito (fora da transação), de propósito
  (C5): um `503` depois do consumo perde o código, e o dono recomeça.

### Painel

- **E16 — remonte:** no `catch` da página de retorno, `ehRespostaDeOutraSessao(e)` ⇒ não faz nada (a árvore nova
  resolve). **Sem flag de cancelamento no cleanup** do efeito (no StrictMode a 2ª execução sairia pela guarda e a 1ª
  ignoraria a resposta).
- **E17 — estados da página:** `replaceState` em TODO ramo (sucesso, `error`, inválido); inválido/vazio ⇒
  `navigate("/recebimentos", { replace: true })` sem toast de erro; `error` diferente de `access_denied` ⇒ texto neutro
  nosso; nunca mostrar `error_description`. Sucesso ⇒ `setQueryData` **síncrono logo depois** do `await` (época) e
  navegar para `/recebimentos?cadastro=retorno` (liga a reconsulta curta da 0020).
- **E18 — ações:** `acao === "abrir_stripe"` ⇒ o principal é um `<a href>` para o Stripe e o link secundário "Abrir meu
  Stripe" some. Rótulos: com `podeVincular`, o principal de `nao_conectada`/`desconectada` é "Criar conta no Stripe"; o
  secundário é sempre "Já tenho conta no Stripe". Sem `podeVincular`, os rótulos de hoje. No celular, botões empilhados
  em largura total (primário embaixo); no desktop, à direita com o primário por último. Os dois ficam desabilitados
  enquanto um vai ao Stripe. O card de ações aparece também quando só há o secundário.
- **E19 — confirmação:** com uma conta criada na linha, "Já tenho conta no Stripe" abre o `useConfirm`: "A conta que
  você começou a criar fica parada no Stripe. Continuar?". Sem conta ou desconectada, sem modal.
- **E20 — testes e fixtures:** atualizar `contracts/src/core/recebimentos.spec.ts` e `painel/src/lib/recebimentos.spec.ts`
  (`conta()` e literais); a guarda de módulo exporta `_reiniciarParaTeste`.

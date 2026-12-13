# Plano — [0039] Recurso por plano — a base do Premium

> Revisado depois da 1ª rodada de validação (critique: GO com ajustes A1–A10; invariantes-guard: NO-GO em
> entitlement por E1, ajustes G1–G7). Todos os ajustes obrigatórios e os de custo baixo foram absorvidos; ver a
> seção "Ajustes da validação" no fim.

## Design técnico

Três camadas, uma regra só:

```
@aurea/contracts  RECURSOS_DE_PLANO + recursoLiberado({ estado, planoKey }, recurso)   ← a regra (pura)
apps/api          ensureRecurso(recurso) → portaoRecurso   (rota PRIVADA)               ← usa a regra
                  EntitlementsService.recursoLiberado(tenantId, recurso) (serviço/worker/pública)
apps/painel       useRecurso(recurso) sobre o GET /assinatura (planoKey + estado)        ← usa a regra
```

### A regra (contracts)

- **Onde:** em `packages/contracts/src/core/index.ts`, junto do `ModuleKey` (`:69`), para o `moduleKey` de cada recurso
  ser tipado como `ModuleKey` pelo compilador (em `assinatura.ts` daria import circular — A4). O que é só sobre plano e
  estado fica em `assinatura.ts`.
- `assinatura.ts`:
  - `ESTADOS_LIBERADOS = ["ativa", "em_teste", "em_graca"]` e `estadoLiberado(estado)`. Teste: em todos os ramos de
    `derivarEstadoAssinatura`, `estadoLiberado(r.estado) === r.liberado`.
  - `planoAtendeMinimo` **trava na dúvida** (G3): plano ou mínimo fora da escada ⇒ `false` (hoje `indexOf` dá `-1` e
    um mínimo desconhecido liberaria qualquer plano).
  - `NOME_PLANO: Record<PlanoKey, string>` (fallback do nome na tela).
- `index.ts`:
  - `DefinicaoRecurso = { moduleKey: ModuleKey; planoMinimo: PlanoKey; nome: string; descricao: string }`;
  - `RECURSOS_DE_PLANO = { promocoes: { moduleKey: "agendamento", planoMinimo: "premium", nome: "Promoções", descricao:
    "Descontos em serviços, em dias e horários que você escolhe." } } as const satisfies Record<string,
    DefinicaoRecurso>`;
  - `RecursoPlano = z.enum([...chaves])`;
  - `recursoLiberado({ estado, planoKey }, recurso)`: `RecursoPlano.safeParse(recurso)` falho ⇒ `false` (G3: nada de
    `"__proto__"`/`"constructor"` indexando o catálogo); senão `estadoLiberado(estado) && planoAtendeMinimo(planoKey,
    def.planoMinimo)`. Recebe `estado` (não `liberado`) porque o `AssinaturaPainel` só tem `estado`; a equivalência é
    o teste acima. Quem chama passa a situação do `moduleKey` do recurso — na api, lido do catálogo, nunca de entrada.
  - `FluxoPortal = z.enum(["trocar_plano"])`, `PortalInput = z.object({ fluxo: FluxoPortal.optional() }).strict()`.

### Plano só por assinatura que vale (D4 — G1 do guard)

`AplicarAssinaturaStripeService.ts:106-117`: o `planoKey` passa a ser gravado só quando `assinatura.status` ∈
`STATUS_COM_PLANO = ["active", "trialing", "past_due"]` (constante ao lado de `STATUS_STRIPE`, em `assinatura.ts`,
com o porquê). `incomplete` (checkout não pago), status desconhecido e os que encerram não mexem no plano — encerrada
já não libera nada, e `incomplete` não pode conceder recurso. Testes em `webhook.http.spec.ts`: `incomplete` + preço
Premium mantém `basico`; `active`, `trialing` e `past_due` + Premium gravam (R-5). Teste de contrato (H3):
`STATUS_COM_PLANO` é **exatamente** o conjunto de status que `STATUS_STRIPE` traduz para `ativa` — um status novo
mapeado para `ativa` sem entrar aqui (ou o contrário) quebra o teste. O único escritor de `planoKey` fora do cadastro
é este serviço (`subscriptionWriters.gate.spec.ts:44-70`), e os cinco caminhos do Stripe passam por ele. Corrige a premissa da 1ª versão
deste plano, que dava "`planoKey` reflete o plano pago" como ✅ sem essa ressalva.

### O portão (api)

- `EntitlementsService.recursoLiberado(tenantId, recurso): Promise<boolean>` — valida `recurso` pelo `RecursoPlano`,
  `situacao(tenantId, RECURSOS_DE_PLANO[recurso].moduleKey)` + a regra do contrato. Sem assinatura ⇒ `false`.
- `EntitlementsService.assertRecurso(tenantId, recurso)` — sem assinatura ou estado não liberado ⇒ `402
  ENTITLEMENT_REQUIRED` (o mesmo do portão de módulo); plano abaixo ⇒ `402 PLANO_INSUFICIENTE`, mensagem "Este recurso
  faz parte do plano {NOME_PLANO[mínimo]}.".
- `shared/http/middlewares/ensureRecurso.ts` — fábrica tipada por `RecursoPlano` que devolve `async function
  portaoRecurso(req, _res, next)`, espelho de `ensureEntitlement.ts:10-26` (`req.tenant` ausente ⇒ 500). O prefixo
  `portao` faz o `core/admin/routes.gate.spec.ts:204-207` já proibi-lo no admin.
- **Montagem:** só em router **privado**, por rota, entre o portão do módulo e o handler — `post("/promocoes",
  ensureRecurso("promocoes"), handler)` no router que já tem `ensureAuthenticated, withTenant, portaoEntitlement` no
  `use`. Nunca no `router.use` (quebraria `cobranca.gate.spec.ts:351-356`) e **nunca no router público** (G7).
- **Convenção leitura × escrita × uso efetivo (D2)**, no docstring do `ensureRecurso` e nas invariantes:
  listar/ver o que já existe ⇒ só o portão do módulo (o lojista vê o que tinha, travado); criar/editar/ligar/apagar ⇒
  `portaoRecurso`; uso efetivo (preço no agendar, job, e-mail) ⇒ `recursoLiberado` no serviço, na hora do uso, sem erro.

### O gate (`apps/api/src/shared/http/recursos.gate.spec.ts`) — refeito por A1/G4

Modelo de percurso: **o `createApp()` lendo `camada.name`**, como o `requisicaoPropria.gate.spec.ts:26-28` — o
`express-async-errors` (`app.ts:2`) embrulha todo `handle` num `newFn`, então identidade de função e `handle.name` não
servem; o `layer.name` sobrevive. Percurso recursivo pelos `router` aninhados, mantendo, para cada pilha, a **lista
ordenada** das camadas anteriores.

- **G1** — toda rota com uma camada `portaoRecurso` tem `portaoEntitlement` ou `portaoCarveOut` **antes** dela: na
  própria pilha da rota (índice menor), ou numa camada de `use` de um router ancestral que (a) está **antes** da
  camada que leva até a rota, pelo índice no `stack`, e (b) é **sem caminho** (`layer.regexp` do `use` na raiz do
  router — um `use("/x", portao)` não conta como ancestral para rotas fora de `/x`).
- **G2** — nenhuma camada de `use` se chama `portaoRecurso`.
- **G3 (positivo — H1 da 2ª rodada)** — toda rota com `portaoRecurso` tem `ensureAuthenticated` **antes** dele (mesma
  regra de ordem e de `use` sem caminho do G1). O router público nunca usa `ensureAuthenticated`, então isso proíbe o
  portão em qualquer superfície anônima — sem depender de reconhecer "público" pelo prefixo `public/` (G7).
- **G4 (o verificador verifica)** — sanidades: o percurso **acha** o `portaoEntitlement` do router privado do
  agendamento **e** alcança o `agendamentoPublicRoutes` (as rotas públicas aparecem na lista), senão G1–G3 passariam
  em vazio. E reprova seis routers de fixture: recurso sem portão de módulo; recurso antes do portão; portão de módulo
  num `use` registrado **depois** da rota; portão de módulo num `use` **com caminho** diferente do da rota; rota
  pública (sem `ensureAuthenticated`, com `portaoEntitlement`) com `portaoRecurso` (G3); `use(portaoRecurso)` (G2).
- O percurso avalia **cada caminho de montagem** de um router (sem memoizar por router): o mesmo router montado em
  dois lugares é conferido nos dois. No express 4.22.2, "`use` sem caminho" é `layer.regexp.fast_slash`.
- O `moduleKey` de cada recurso é checado pelo compilador (`ModuleKey`), sem gate de texto do seed (A4).

Com zero rotas reais usando o portão nesta spec, G1–G3 passam em vazio; o G4 prova que o gate funciona.

### Portal direto na troca de plano (A2, G5, G6)

- Rota `POST /assinatura/portal`: `PortalInput.parse(req.body ?? {})` e passa `moduleKey: MODULO` (a constante da rota,
  `routes.ts:45`, como o checkout já faz — G6). Ordem inalterada: `rateLimitCobranca → ensureAuthenticated →
  withTenant`, fora do portão (rota de CONTA). `express.json` vem antes das rotas (`app.ts:92-97`).
- `CriarPortalSessionService.execute({ tenantId, moduleKey, fluxo })`:
  - lê `Tenant.stripeCustomerId` (como hoje) e, com `fluxo`, `Subscription.stripeSubscriptionId` por
    `tenantId_moduleKey` — os dois do tenant da sessão;
  - sem `stripeSubscriptionId` ⇒ portal comum (não há o que trocar);
  - com assinatura: `flow_data: { type: "subscription_update", subscription_update: { subscription }, after_completion:
    { type: "redirect", redirect: { return_url } } }`;
  - **fallback estreito (G5, H2):** só o erro de "troca de plano indisponível no portal" vira portal comum — erro de
    requisição inválida do Stripe com `param` começando em `flow_data` **e** a mensagem de recurso não habilitado na
    configuração do portal, **excluído** `code === "resource_missing"` (o Stripe usa o mesmo `param` para um `sub_` que
    não existe mais e para assinatura de outro customer — esses têm de subir). O formato exato é confirmado no Stripe de
    teste durante a T9a e fixado como fixture na forma real. Registra
    `console.warn("[portal] troca de plano indisponível no portal do Stripe; abrindo o portal comum")`. Qualquer outro
    erro (assinatura inexistente, de outro customer, rede) **sobe** como hoje.
  - Classificação por **duck typing** (`type`/`rawType`), no padrão do `errosStripe.ts:29-32` — que hoje mora em
    `modules/agendamento/services/pagamentos/` e o core não pode importar de lá. **Mover** o classificador para
    `apps/api/src/shared/infra/stripe/errosStripe.ts` (os 9 importadores atuais passam a apontar para lá, sem
    mudar comportamento) e acrescentar `erroDeFluxoDoPortalIndisponivel(erro)`.

### Painel

- `lib/api/assinatura.ts`: `criarPortal(fluxo?: FluxoPortal)` manda `{ fluxo }` só quando definido.
- `ExigeAssinatura.tsx`: a guarda (`:31-32`) **e** o `useModuloLiberado` (`:38-44`) passam a usar `estadoLiberado`
  (A3) — mesmo resultado; sem assinatura carregada o hook segue `true`.
- `hooks/useIrParaOStripe.ts` — **hook** extraído da `AssinaturaPage.tsx:256-267` (ele usa estado do componente e o
  toast — A8), comportamento igual; a página passa a usá-lo.
- `hooks/useRecurso.ts`: `useRecurso(recurso)` → `{ liberado, planoMinimo, nomePlanoMinimo, carregando, assinatura }`
  sobre `useAssinatura()`. Carregando ou erro ⇒ `liberado: false` (o portão da api é a verdade). `nomePlanoMinimo` de
  `usePlanos()` com fallback para `NOME_PLANO`.
- `components/SeloPlano.tsx`: pílula `primaria` ("Premium"), padrão do `SeloAssinatura.tsx:39`.
- `components/RecursoTravado.tsx` (A9): **não renderiza nada** enquanto carrega; com a assinatura não liberada
  (`vencida`/`encerrada`) não fala de plano (a guarda de rota já leva ao bloqueio). Liberada e abaixo do plano: card com
  o `SeloPlano`, `nome`/`descricao` do recurso, "Disponível no plano {plano}. O que você já criou fica guardado e
  volta a valer quando você mudar de plano." e a ação de `acaoDoConvite(assinatura)` (`lib/recursoTravado.ts`, pura):
  `status !== "ativa"` ⇒ "Ver planos" (`/assinatura`); `ativa` + `podeGerenciarCobranca` ⇒ "Mudar para o {plano}"
  (portal com `fluxo: "trocar_plano"`); resto ⇒ "Ver planos".
- **402 `PLANO_INSUFICIENTE`:** o interceptor de `lib/api.ts` não muda (só reage a `ENTITLEMENT_REQUIRED`,
  `:113-131`). `lib/planoInsuficiente.ts` exporta `aoErroDePlano(qc)(erro)`: com esse código, `invalidateQueries({
  queryKey: ["assinatura"], exact: true })` (A7 — não recarrega a vitrine). Ligado a `QueryCache`/`MutationCache` no
  `main.tsx`. `ehPlanoInsuficiente(e)` em `lib/erros.ts`. O toast segue com quem chamou.

## Mudanças no contrato (@aurea/contracts)

- `core/assinatura.ts`: `ESTADOS_LIBERADOS`, `estadoLiberado`, `planoAtendeMinimo` fail-closed, `NOME_PLANO`,
  `STATUS_COM_PLANO`.
- `core/index.ts`: `DefinicaoRecurso`, `RECURSOS_DE_PLANO`, `RecursoPlano`, `recursoLiberado`, `FluxoPortal`,
  `PortalInput`; `PLANO_INSUFICIENTE` documentado no docstring.
- Sem mudança em `AssinaturaPainel` (já tem `estado` e `planoKey`). Rebuildar o `contracts` antes dos apps.

## Verificação das invariantes (evidências)

| Invariante | Como é garantida nesta feature | Evidência (arquivo:linha / decisão) |
|-----------|-------------------------------|-------------------------------------|
| Isolamento por tenant | Nenhum modelo nem consulta nova de dado de tenant. `recursoLiberado` reusa `situacao(tenantId, moduleKey)` (`findUnique` por `tenantId_moduleKey`) com `req.tenant.id`; o `moduleKey` sai do catálogo. O portal lê `stripeCustomerId` e `stripeSubscriptionId` do tenant da sessão, com `MODULO` da rota; o corpo só traz `fluxo` de um enum fechado e estrito. `stripeSubscriptionId` é `@unique` e só o webhook o escreve, depois de achar o tenant pelo customer. | `EntitlementsService.ts:93-104`; `CriarPortalSessionService.ts:24-27`; `routes.ts:45, 105-117`; `schema.prisma` (`stripeSubscriptionId @unique`) |
| Entitlement | `portaoRecurso` é segundo portão (G1, com ordem e caminho); nunca no `use` (G2). `assertRecurso` exige estado liberado, então a carve-out nunca concede recurso de plano. O `planoKey` só muda por assinatura `active`/`trialing`/`past_due` (D4) — checkout `incomplete` não concede Premium. A regra trava na dúvida (mínimo fora da escada, recurso fora do enum). Portal segue rota de CONTA. | `ensureEntitlement.ts:10-26`; `ensureCarveOutOuEntitlement.ts:27-59`; `AplicarAssinaturaStripeService.ts:106-117`; `assinatura.ts:83-85, 318-332`; `cobranca.gate.spec.ts:351-356` |
| Superfície pública endurecida | Nenhuma rota pública nova nem alterada. `portaoRecurso` proibido no router público (G3 do gate): a superfície pública nunca responde `PLANO_INSUFICIENTE`, que enumeraria quem é Premium pelo slug. Lá o recurso só deixa de valer em silêncio (`recursoLiberado`). | `publicRoutes.ts:91-94`; spec critério 9 |

## Verificação de premissas

| Premissa | Status | Evidência |
|---|---|---|
| `planoKey` reflete o plano **pago** | ⚠️ era falsa (`incomplete` gravava o plano — E1) ⇒ **corrigida nesta spec (D4)** | `AplicarAssinaturaStripeService.ts:107-117`; `STATUS_STRIPE` `assinatura.ts:327` |
| Troca de plano no portal chega pelo webhook | ✅ | `AplicarAssinaturaStripeService.ts:93-104`; `webhook.http.spec.ts:666-683` |
| Teste = `basico`; cadastro anônimo não escolhe plano | ✅ | `ConfirmarCadastroService.ts:209`; `onboarding.http.spec.ts:443-451` |
| `GET /assinatura` devolve `estado` e `planoKey` | ✅ | `packages/contracts/src/core/index.ts:106-146` |
| `estado` ⇔ `liberado` em todos os ramos | ✅ | `assinatura.ts:186-261` (critique) — travado por teste |
| Interceptor do painel não desvia em 402 de outro código; retry não repete 402 | ✅ | `apps/painel/src/lib/api.ts:113-131`; `retry.ts:95-103` |
| Gate pode ler middlewares do `createApp()` pelo `layer.name` | ✅ | `requisicaoPropria.gate.spec.ts:26-28` |
| `portaoRecurso` por rota não quebra o `cobranca.gate` | ✅ | `cobranca.gate.spec.ts:200, 351-356` |
| Stripe aceita `flow_data.subscription_update` | ✅ nos tipos do SDK fixado (`stripe@22.5.0`, `BillingPortal/Sessions.d.ts:127`) | exige troca de plano ligada no portal (R-1) |
| Troca de plano ligada no portal de produção | ❓ não verificável pelo código | passo no `deploy.md` |
| Comportamento de upgrade com cartão recusado | ❓ a confirmar no Stripe de teste | R-5 |

## Arquivos por app (criar/alterar)

### contracts
- `src/core/assinatura.ts`, `src/core/index.ts`, `src/core/assinatura.spec.ts` (regra, fail-closed, equivalência,
  `PortalInput`)

### api
- criar `src/shared/http/middlewares/ensureRecurso.ts`
- alterar `src/core/subscriptions/services/EntitlementsService.ts` (+ `EntitlementsService.gate.spec.ts` /
  `EntitlementsService.spec.ts` para `assertRecurso` e `recursoLiberado` — A5)
- alterar `src/core/billing/services/AplicarAssinaturaStripeService.ts` (D4) + `webhook.http.spec.ts`
- mover `src/modules/agendamento/services/pagamentos/errosStripe.ts` → `src/shared/infra/stripe/errosStripe.ts`
  (+ 9 importadores; spec do classificador junto, se houver)
- alterar `src/core/subscriptions/services/CriarPortalSessionService.ts` e `src/core/subscriptions/routes.ts`
- criar `src/shared/http/recursos.gate.spec.ts` (G1–G4)
- criar `src/shared/http/ensureRecurso.http.spec.ts` — app mínimo com `import "express-async-errors"` antes do router e
  o `errorHandler` montado (A6); casos: sem assinatura ⇒ 402 ENTITLEMENT_REQUIRED; teste básico ⇒ 402
  PLANO_INSUFICIENTE; premium ativa ⇒ 200; premium vencida ⇒ 402 ENTITLEMENT_REQUIRED; premium em graça ⇒ 200;
  `planoKey` inválido ⇒ `basico` ⇒ 402 PLANO_INSUFICIENTE; tenant ausente ⇒ 500
- alterar `src/core/subscriptions/cobranca.http.spec.ts` (portal)

### painel
- `src/lib/api/assinatura.ts`, `src/components/ExigeAssinatura.tsx`, `src/pages/AssinaturaPage.tsx`
- criar `src/hooks/useIrParaOStripe.ts`, `src/hooks/useRecurso.ts`, `src/components/SeloPlano.tsx`,
  `src/components/RecursoTravado.tsx`, `src/lib/recursoTravado.ts`, `src/lib/planoInsuficiente.ts`
- alterar `src/lib/erros.ts`, `src/main.tsx`
- testes: `src/lib/recursoTravado.spec.ts`, `src/lib/planoInsuficiente.spec.ts`, caso de controle em
  `src/lib/api.sessao.spec.ts` (402 `PLANO_INSUFICIENTE` não chama `location.assign`)

### agendar
- nada.

### docs
- `specs/system/invariantes.md` (§2: portão de recurso — segundo portão, só privado, por rota, convenção, D4; ordem dos
  middlewares), `glossario.md` ("Recurso de plano", "Plano insuficiente"), `context-map.md` (§4/§6), `deploy.md`
  (portal: troca entre os três preços, `always_invoice`; resultado do teste de R-5), `roadmap.md` (Trilha 3; item novo
  para o R-7 `incomplete_expired`).

## Ordem de execução

contracts (regra + catálogo + `PortalInput`, testes, rebuild) → api (D4, mover `errosStripe`, serviço, middleware,
portal, gate, testes) → painel (api client, guarda, hooks, componentes, cache, testes) → docs.

## Riscos / rollback

- Rollback: nenhuma migration, nenhuma rota real com o portão. Reverter o merge basta; o `POST /assinatura/portal`
  sem corpo continua idêntico ao de hoje. A D4 é mais restritiva que hoje (só deixa de gravar plano em `incomplete` e
  status desconhecido) — revertê-la volta ao comportamento anterior, sem dado a migrar.
- R-1 (portal sem troca de plano), R-2 (atraso do webhook), R-5 (upgrade com cartão recusado), R-6 (Premium no teste),
  R-7 (anterior, roadmap): ver a spec.

## Ajustes da validação (1ª rodada)

| Achado | Origem | Onde foi absorvido |
|---|---|---|
| E1 / G1 — `incomplete` grava plano | guard (NO-GO entitlement) | D4, seção "Plano só por assinatura que vale", T5a |
| E2 / G2 — upgrade com cartão recusado | guard | R-5 na spec (proposta: aceitar), passo no `deploy.md`, conferência no Stripe de teste |
| E3 / G3 — regra não trava na dúvida | guard | `planoAtendeMinimo` fail-closed + `RecursoPlano.safeParse` |
| E4 / G4 — gate sem ordem/caminho | guard | G1 do gate com índice e `use` sem caminho; fixtures |
| G5 — fallback largo | guard | fallback estreito por classificador |
| G6 — `moduleKey` do portal | guard | `MODULO` da rota |
| G7 — 402 público enumera o plano | guard | critério 9 da spec; G3 do gate |
| A1 — modelo de percurso do gate | critique | `createApp()` + `layer.name` |
| A2 — erro do Stripe e logger | critique | duck typing, `errosStripe` em `shared/infra/stripe`, `console.warn` |
| A3 — guarda repete a regra | critique | `ExigeAssinatura` inteiro usa `estadoLiberado` |
| A4 — `moduleKey` tipado | critique | catálogo em `core/index.ts` |
| A5 — gate do `EntitlementsService` | critique | T5 |
| A6 — app mínimo do teste | critique | `express-async-errors` + `errorHandler` |
| A7 — invalidar só `["assinatura"]` | critique | `exact: true` |
| A8 — `irParaOStripe` é hook | critique | `hooks/useIrParaOStripe.ts` |
| A9 — `RecursoTravado` carregando/vencida | critique | não renderiza / não fala de plano |
| A10 — DoD sem teste do painel | critique | DoD |
| H1 — G2/G3 do gate passavam em vazio | guard 2ª rodada | G3 positivo (`ensureAuthenticated` antes); sanidade do público; 2 fixtures novas; sem memoizar |
| H2 — fallback engolia `resource_missing` | guard 2ª rodada | `param` **e** mensagem, sem `resource_missing`; fixture real |
| H3 — `STATUS_COM_PLANO` × `STATUS_STRIPE` | guard 2ª rodada | teste de contrato + caso `trialing` |
| H4 / RA-3 — `STATUS_STRIPE["constructor"]` | guard 2ª rodada | risco aceito (anterior, não explorável) |
| RA-1 — 1ª fatura recusada no teste | guard 2ª rodada | frase na R-6 da spec |

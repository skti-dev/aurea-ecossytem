# invariantes-guard — [0039] Recurso por plano

- Alvo: `spec.md`, `plan.md`, `tasks.md` desta pasta, contra o código de `staging` (509b633).
- Data: 2026-11-10.
- Mandato: furar as 3 invariantes no que o plano propõe.

## Veredito

| Invariante | Veredito |
|---|---|
| 1. Isolamento por tenant | **GO com ajustes** (G5, G6) |
| 2. Entitlement | **NO-GO POR INVARIANTE**: o `planoKey` é gravado sem pagamento (cenário E1). Corrigido por G1, com G2 a G4, vira GO |
| 3. Superfície pública endurecida | **GO com ajustes** (G7) |

O mecanismo em si (segundo portão, `assertRecurso` exigindo `liberado` antes do plano, nada vindo do corpo além do
enum) se sustenta. A falha está na **premissa** que a tabela do plano dá como ✅: "`planoKey` reflete o plano
pago" (`plan.md:247`). Ela não vale. O `planoKey` reflete o **preço que o Stripe anexou à assinatura**, e isso acontece
antes do pagamento. Até hoje nada dependia do `planoKey`, então o defeito era inofensivo. A 0039 é a primeira a ler
o campo como direito, e é ela que dá ao defeito o efeito de conceder recurso.

---

## 2. Entitlement

### E1: Premium sem pagar pela assinatura `incomplete` (violação, plausível)

**Código:**
- `AplicarAssinaturaStripeService.ts:91`: `status = traduzirStatusStripe(assinatura.status)`. Para `incomplete`, devolve
  `null` (`assinatura.spec.ts:318-320`: "checkout começado não é checkout pago").
- `AplicarAssinaturaStripeService.ts:106-117`: o `planoKey` é derivado do preço e gravado **sem olhar o status**.
  `...(status ? { status } : {})` protege o status. `...(planoKey ? { planoKey } : {})` não tem condição nenhuma.
- `ProcessarEventoStripeService.ts:104-106`: `customer.subscription.created/updated` passam todos por aí.
- `CriarCheckoutSessionService.ts:52-53` (`fimDoTesteNoCheckout`): só quem está `em_teste` ganha `trial_end`. Quem está
  em `em_graca` (teste acabado, dentro dos `DIAS_GRACA = 7`, `assinatura.ts:32`) vai ao checkout **sem** trial, e a
  primeira fatura precisa ser paga.
- O plano define `ESTADOS_LIBERADOS = ["ativa", "em_teste", "em_graca"]` e `recursoLiberado = estadoLiberado(estado) &&
  planoAtendeMinimo(planoKey, …)` (`plan.md:144-150`).

**Cenário:**
1. Estado: o tenant T está com `status: "trial"`, o teste venceu há 2 dias (`estado: "em_graca"`, `liberado: true`) e
   o `planoKey` é `basico`.
2. O lojista abre `POST /assinatura/checkout { planoKey: "premium" }` e chega à página do Stripe sem `trial_end`.
3. Ele informa um cartão com 3DS e abandona o desafio, ou escolhe um meio assíncrono, se a conta oferecer algum. O
   checkout não restringe `payment_method_types`. O Stripe cria a assinatura `incomplete` com o `price` do Premium e
   emite `customer.subscription.created`.
4. O webhook resolve T pelo customer e chama `AplicarAssinatura`. O status não muda (`null`), mas
   `planoKey = "premium"` e `stripeSubscriptionId = sub_incompleta` são gravados.
5. O estado continua `em_graca`, e `recursoLiberado(T, "promocoes")` dá **true**. O `portaoRecurso` deixa criar
   promoções, e o `recursoLiberado` no serviço público aplica a promoção no agendar. Tudo isso sem nenhuma fatura paga,
   até o `incomplete_expired` (cerca de 23 h), ou indefinidamente se nenhum evento posterior chegar ou se o webhook
   falhar. Pela D2, as promoções criadas ficam guardadas para sempre.

O mesmo vale para qualquer evento futuro com status desconhecido (`traduzirStatusStripe` devolve `null`, o fail-safe
de `assinatura.spec.ts:330-332`). Esse fail-safe protege o **acesso** e, ao mesmo tempo, deixa o **plano** subir.

> Efeito colateral pré-existente, fora da invariante e anotado para o roadmap: o `incomplete_expired` vira `cancelada`
> (`assinatura.spec.ts:308`). O lojista em graça que abandona o checkout perde o restante da graça (vira `encerrada`).

### E2: Upgrade pelo portal sem cobrança efetiva (hipótese a verificar no Stripe em modo teste)

**Código:** o plano abre o portal direto em `subscription_update` (`plan.md:197-198`) e delega a configuração ao
dashboard (`plan.md:255`, R-1). A troca chega por `customer.subscription.updated` com o novo `price`. O `planoKey` sobe
na hora (`AplicarAssinaturaStripeService.ts:107-117`), e `past_due` continua `ativa` (`assinatura.spec.ts:305`).

**Cenários, que dependem da configuração do portal, ainda não escrita no `deploy.md`:**
- (a) `proration_behavior = create_prorations` (o padrão do portal): o Premium vale na hora e a diferença só vai para a
  próxima fatura. O lojista sobe no dia 1 e agenda o cancelamento no fim do período. A fatura seguinte não existe, então
  ele usa o Premium pelo período inteiro pagando o Básico.
- (b) `always_invoice` com o cartão recusado: se o portal aplicar a troca mesmo com a fatura aberta (`past_due`), o
  estado fica `ativa` com `planoKey: premium` até o teto de `fimDoPeriodo` + graça.

Não é violação provada pelo código (depende do comportamento do Stripe e da configuração), mas a spec fixa a regra
"Premium só pago" sem fixar a configuração que a sustenta.

### E3: fail-open da regra com chave fora do catálogo (latente)

- `assinatura.ts:83-85`: `planoAtendeMinimo` compara `ESCADA.indexOf(plano) >= ESCADA.indexOf(minimo)`. Um `minimo`
  fora da escada dá `-1`, e **qualquer plano atende**.
- O plano indexa `RECURSOS_DE_PLANO[recurso].planoMinimo` (`plan.md:147-148, 157-158`). Em runtime, se `recurso` chegar
  de fora do tipo (um cast; um parâmetro de rota ou um argumento de ferramenta do #213, o MCP), as chaves herdadas
  `"constructor"`, `"toString"` e `"__proto__"` devolvem um objeto sem `planoMinimo`. O resultado é
  `planoAtendeMinimo(p, undefined) = true`, e o recurso aparece **liberado** para o Básico. No serviço da api, o
  `moduleKey` também sai `undefined` e cai no `findUnique` com chave incompleta: hoje dá erro, e amanhã depende do Prisma.
- Hoje ninguém passa `recurso` vindo de entrada, e o `RecursoPlano` (z.enum) existe no contrato. Mesmo assim, a regra
  única é justamente o lugar onde o fail-closed tem de morar.

### E4: o gate G1 e a ordem real do Express (não viola hoje)

- `plan.md:179-181`: o G1 aceita `portaoEntitlement` "nos `use` dos routers ancestrais". No Express, um `router.use`
  registrado **depois** de uma rota não roda para ela. Um `use(path, …)` com caminho só cobre o prefixo. Um percurso
  que acumula nomes por ancestralidade, sem índice nem caminho, aprova uma rota que escapa do portão.
- O `cobranca.gate.spec.ts:352-358` já faz direito no router privado do agendamento: confere as camadas **antes** da
  primeira rota pelo índice.
- Não vira violação de entitlement porque o próprio `assertRecurso` exige `liberado` do módulo do recurso
  (`plan.md:159-160`). Mesmo sem o portão do módulo, nada passa. Isso, porém, só vale enquanto a ordem das checagens
  dentro do `assertRecurso` não mudar, e o G1 promete mais do que verifica.
- Também se sustenta: G1 por **nome** não confere se o `portaoEntitlement` é do mesmo módulo do recurso. Coberto pelo
  mesmo motivo (o `assertRecurso` lê a `situacao` do `moduleKey` do catálogo).

### O que se sustenta (evidência)
- **A carve-out não concede recurso:** a `portaoCarveOut` passa com `carveOutAtiva` sem `liberado`
  (`ensureCarveOutOuEntitlement.ts:41-48`). O estado nesse caso é `vencida`, e
  `estadoLiberado("vencida")` é falso. O `assertRecurso` responde `ENTITLEMENT_REQUIRED`. Não fura.
- **O G1–G4 não passa em vazio:** o G4 exige que o percurso enxergue o `portaoEntitlement` real do agendamento e
  reprove duas fixtures (`plan.md:184-188`). Basta que as fixtures incluam o caso de E4 (G3).
- **Portal fora do portão:** é uma rota de CONTA (`invariantes.md:111-114`). Não serve recurso, devolve uma URL do
  Stripe. A troca de plano feita lá só **sobe** o plano quando o webhook traduz um preço do catálogo
  (`PlanosService.ts:143-178`, só banco, nunca env). Um preço fora do catálogo não mexe no plano.
- **Metadata do Stripe não escolhe o plano:** `CriarCheckoutSessionService.ts:138-146` (o plano não viaja no
  metadata). `ProcessarEventoStripeService.ts:305-317` (o `tenantId` do metadata só serve para recusar; o `moduleKey`
  é um enum fechado). O cadastro anônimo grava só `PLANO_TRIAL` (`ConfirmarCadastroService.ts:209`).

---

## 1. Isolamento por tenant

### I1: portal com fluxo, assinatura de outro tenant (não fura)
- O `stripeCustomerId` vem do `Tenant` da sessão (`CriarPortalSessionService.ts:24-27`), e o
  `stripeSubscriptionId` vem da `Subscription` por `tenantId_moduleKey` do mesmo tenant (`plan.md:195-196`).
  O `stripeSubscriptionId` é `@unique` global e só é escrito pelo webhook depois do `resolverAlvo` pelo customer do
  nosso banco (`ProcessarEventoStripeService.ts:288-317`; `AplicarAssinaturaStripeService.ts:133-135` recusa colisão).
  Não há caminho para a linha de T apontar para o `sub_` de outro tenant. Mesmo que apontasse, o Stripe recusa o
  `flow_data` de uma assinatura de outro customer.
- O corpo é `{ fluxo?: "trocar_plano" }` estrito (`plan.md:192`). Nada nele identifica tenant, assinatura ou preço.
- **Divergência silenciosa (G5):** o plano captura **qualquer** `StripeInvalidRequestError` e abre o portal comum com
  um warn genérico (`plan.md:199-201`). Com isso, "a assinatura não é deste customer" e `resource_missing` (o `sub_`
  gravado não existe mais) somem no mesmo saco de "portal sem troca de plano". Não é vazamento, mas é a mesma classe de
  sinal que o `tenant_divergente` do webhook se recusa a engolir.

### I2: `recursoLiberado` lendo assinatura do módulo errado (não fura, com a condição de G6)
- `plan.md:149-150, 157-158`: o `moduleKey` sai do catálogo, nunca de parâmetro. O `tenantId` sai de `req.tenant`
  (privada: `withTenant` do usuário; pública: o slug). É a mesma consulta do `assertAtiva`
  (`EntitlementsService.ts:92-104`).
- Na rota do portal, o `moduleKey` da leitura do `stripeSubscriptionId` precisa ser a constante `MODULO` do router
  (como no checkout, `routes.ts:94`), e não um campo de entrada. O plano diz "por `tenantId_moduleKey`" sem nomear a
  origem (G6).

### I3: papel (R-4)
- Um `operador` abre a troca de plano. Isso está dentro do tenant, então não é isolamento. A decisão de produto está
  registrada em R-4 e não muda aqui.

---

## 3. Superfície pública endurecida

### P1: oráculo do plano no #212 (não há rota pública nesta spec)
- O plano **recomenda** que a rota pública use `recursoLiberado` em silêncio, mas deixa ao #212 "decidir se a rota
  pública chega a responder" `402 PLANO_INSUFICIENTE` (`plan.md:241`). Se um `portaoRecurso` for montado num `GET`
  público (`plan.md:166-167` até mostra esse exemplo: `get(..., comEntitlement, ensureRecurso("x"), handler)`),
  qualquer anônimo com o slug descobre o **plano comercial** do estabelecimento. É dado interno do lojista
  (`invariantes.md:126-127`: "nunca dados internos do estabelecimento"). Com um recurso por plano, isso vira um
  enumerador de quem é Premium na base inteira (os slugs são públicos).
- Sem o 402, a diferença observável (o preço com ou sem promoção) é a que o próprio lojista escolheu mostrar. Não vaza.
- **G7:** isso precisa virar regra e gate agora, e não ficar como recomendação.

### O que se sustenta
- Nenhuma rota pública nova ou alterada (`spec.md:93`; `tasks.md` não toca `publicRoutes.ts`).
- O `POST /assinatura/portal` é privado, com `rateLimitCobranca`, `ensureAuthenticated` e `withTenant`
  (`routes.ts:105-111`), atrás do CSRF de header próprio (core/0034). O corpo estrito com zod mantém a validação forte.

---

## Ajustes

**Obrigatórios (levantam o NO-GO de entitlement):**

- **G1 (E1):** o `AplicarAssinaturaStripeService` só grava `planoKey` quando o status do Stripe concede acesso pago:
  `active`, `trialing` ou `past_due`, ou seja, `status !== null` e diferente de `cancelada`. `incomplete` e status
  desconhecido **não** mexem no plano, como já não mexem no status. Teste no `webhook.http.spec.ts`: um tenant em graça
  recebe `customer.subscription.created` `incomplete` com o preço do Premium, e o `planoKey` continua `basico`. Corrija
  na tabela de premissas do `plan.md:247` o texto para "`planoKey` reflete o preço de uma assinatura viva". Nova tarefa
  na api, antes do T5.
- **G2 (E2):** o `deploy.md` (T21) fixa a configuração do portal, e não só "habilitar a troca":
  `features.subscription_update.proration_behavior = always_invoice` e os três preços do catálogo como únicos
  produtos/preços. A tarefa inclui a verificação em modo teste: upgrade com cartão recusado (`4000 0000 0000 0341`)
  não deve deixar o `price` do Premium aplicado. Se deixar, registre como risco aceito explícito na spec (com o Augusto)
  ou exija `!pagamentoPendente` no `recursoLiberado`. A decisão sobre a regra fica com o Augusto. O que não pode é
  passar sem decisão.
- **G3 (E3):** fail-closed na regra única. `planoAtendeMinimo` devolve `false` quando `minimo` ou `plano` estão fora da
  escada. `recursoLiberado` (contrato) e `EntitlementsService.recursoLiberado`/`assertRecurso` validam o `recurso` com
  `RecursoPlano.safeParse` (ou `Object.hasOwn`) antes de indexar: chave desconhecida dá `false` no contrato e
  `500`/erro de programação na api. Nunca liberado. Testes em T2: `"constructor"`, `"__proto__"`, `"inexistente"` e
  `planoAtendeMinimo("premium", "x" as PlanoKey)` são falsos.
- **G4 (E4):** o G1 do gate considera só as camadas `use` **anteriores** à rota no `stack` de cada router (pelo
  índice, como o `cobranca.gate.spec.ts:352-358`) e sem caminho, ou com caminho que é prefixo do caminho da rota. O G4
  ganha uma terceira fixture que precisa reprovar: o router com a rota e `use(portaoEntitlement)` **depois** dela.

**Recomendados (não bloqueiam):**

- **G5 (I1):** no fallback do portal, recaia no portal comum só para o erro da troca de plano indisponível (filtre pelo
  `param`/`code` do erro, por exemplo `flow_data`). `resource_missing` ou uma assinatura de outro customer sobem como
  erro, com log distinto, como o `tenant_divergente` do webhook. T11 ganha o caso "erro de outro `param` sobe".
- **G6 (I2):** em T9, deixe explícito que o `moduleKey` da leitura do `stripeSubscriptionId` é o `MODULO` constante do
  router/serviço. T11 já cobre "outro tenant no mock não é lido". Acrescente "assinatura de outro módulo do mesmo tenant
  não é lida" quando houver um segundo módulo.
- **G7 (P1):** registre em `invariantes.md` (T20), como regra e não como recomendação: **rota pública nunca monta
  `portaoRecurso` e nunca responde `PLANO_INSUFICIENTE`. O plano só pesa no serviço, por `recursoLiberado`, sem erro
  visível.** Trave no gate (G2b do `recursos.gate.spec.ts`): nenhuma rota de `agendamentoPublicRoutes` (e de nenhum
  router público futuro) contém `portaoRecurso`. Remova do `plan.md:166-167` o exemplo do `get(...)` público com
  `ensureRecurso`.

## Riscos aceitos (abaixo de média, regra do congelamento)
- **D1 por desenho:** no teste, assinar o Premium com cartão (com `trial_end`, `trialing`, estado `ativa`) libera o
  Premium pelos dias restantes do teste, e cancelar antes do fim não cobra nada. É a decisão D1 ("o `planoKey` passa a
  valer na hora"), com o cartão como prova. Fica registrado para não ser redescoberto como furo.
- **R-2 (atraso do webhook):** só atrasa a liberação, nunca concede. Está aceito na spec.
- **`incomplete_expired` vira `cancelada`** e encerra a graça do teste de quem abandona o checkout. É pré-existente e
  fora da 0039. Vale um item no roadmap.

---

## 2ª rodada

- Alvo: `spec.md`, `plan.md` e `tasks.md` revisados (tabela "Ajustes da validação" no fim do `plan.md`), contra o
  código de `staging` (509b633), express `4.22.2`.
- Data: 2026-11-10.
- Mandato: (1) conferir se cada ajuste da 1ª rodada está resolvido pelo que o plano descreve, e não só citado;
  (2) tentar furar de novo as 3 invariantes com o desenho revisado.

### Veredito

| Invariante | Veredito |
|---|---|
| 1. Isolamento por tenant | **GO** (G6 resolvido; G5 absorvido pela metade, ver H2, sem efeito de isolamento) |
| 2. Entitlement | **GO**: o NO-GO da 1ª rodada (E1) cai. A D4 fecha o único caminho de escrita do `planoKey`. Os ajustes H3 e H4 são recomendados |
| 3. Superfície pública endurecida | **GO com ajustes** (H1): a regra G7 entrou na spec e no plano, mas o G3 do gate pode passar em vazio |

### (1) Conferência dos ajustes da 1ª rodada

| Ajuste | Situação | Evidência |
|---|---|---|
| G1 (E1) `incomplete` gravava plano | **Resolvido** | Ver "D4: há outro caminho que escreve `planoKey`?" abaixo. A regra é por status bruto do Stripe (`STATUS_COM_PLANO`), no único escritor. Testes em T5a: `incomplete`, `active`, `past_due` e desconhecido. A premissa foi corrigida (`plan.md`, Verificação de premissas). |
| G2 (E2) portal com cartão recusado | **Resolvido como decisão pendente explícita**, que é o que o G2 exigia ("não pode passar sem decisão") | R-5 na spec (proposta: aceitar), T12 confere no Stripe de teste, T22 grava `always_invoice` no `deploy.md`. Falta só o "ok" do Augusto em R-5 no gate. |
| G3 (E3) fail-open da regra | **Resolvido** | `planoAtendeMinimo` fail-closed (hoje `assinatura.ts:83-85` usa `indexOf`, então a mudança é necessária e está descrita). `recursoLiberado` faz `RecursoPlano.safeParse` antes de indexar. O `EntitlementsService` valida antes do `situacao`. Testes em T2 e T3 com `"__proto__"`, `"constructor"` e `"x"`. |
| G4 (E4) gate sem ordem/caminho | **Resolvido e implementável**, ver abaixo | — |
| G5 fallback largo do portal | **Parcial**: o critério descrito engole justamente o que o G5 queria fazer subir (H2) | `plan.md`, "fallback estreito" |
| G6 `moduleKey` do portal | **Resolvido** | `moduleKey: MODULO` (`routes.ts:45`, igual ao checkout em `routes.ts:94`), T10 |
| G7 público nunca revela o plano | **Resolvido na regra**, **frágil no gate** (H1) | Critério 9 da spec, G3 do gate, exemplo público removido do plano |

### (2) Novas tentativas de furo

#### D4: há outro caminho que escreve `planoKey`? (não fura)

- Escritores de `Subscription` estão travados pelo `subscriptionWriters.gate.spec.ts:44-70` (lista fechada). Entre eles,
  só `AplicarAssinaturaStripeService.ts:117` escreve `planoKey` vindo do Stripe. Os outros escrevem `pagamentoPendente`
  (`ProcessarEventoStripeService.ts:219`, `RessincronizarAssinaturaService.ts:230`) ou só `reconciliadoEm`
  (`ObterAssinaturaService.ts:156`, `ReconciliarAssinaturasService.ts:312`). Fora disso, só o cadastro grava
  `PLANO_TRIAL` (`ConfirmarCadastroService.ts:209`), mais o seed e o script de dev.
- Todos os caminhos do Stripe convergem para o aplicador: `customer.subscription.created/updated/deleted`
  (`ProcessarEventoStripeService.ts:104-107`), `checkout.session.completed`, que faz `retrieve` e cai no mesmo
  `daAssinatura` (`:132-147`), a ressincronização (`RessincronizarAssinaturaService.ts:144`) e a convergência da pausa
  (`ConvergirCobrancaDoTenantService.ts:65`). Uma condição no aplicador cobre os cinco.
- A regra é por **status do objeto**, não por caminho. Então ela vale também para os casos que a 1ª rodada não listou.
  Uma segunda assinatura `incomplete` (corrida de duas abas, `CriarCheckoutSessionService.ts:163-182`) troca o
  `stripeSubscriptionId` da linha, mas não sobe o plano. Uma troca de preço numa assinatura `incomplete`, pelo portal,
  também não sobe.
- `paused` (`STATUS_STRIPE`: `cancelada`) e desconhecido ficam fora. O `includes` num array não tem o problema de
  protótipo do `STATUS_STRIPE[status]` (ver H4).

**Risco que sobra, abaixo de média (risco aceito sugerido, RA-1):** `past_due` está em `STATUS_COM_PLANO`. Isso cobre
também o caso "teste com cartão (`trialing`), a primeira fatura falha". A assinatura vai a `past_due` com o
`current_period_end` já do mês seguinte. Pelo ramo `ativa` de `derivarEstadoAssinatura` (`assinatura.ts:186-190`) e
pela `graca`, o Premium vale cerca de 1 mês mais 7 dias **sem nenhuma fatura paga**, até o Stripe desistir das
retentativas. É o mesmo teto e a mesma exposição que o módulo inteiro já tem, aceitos como R-4 da core/0036
(`CriarCheckoutSessionService.ts:43-45`). A R-5 da spec fala só do upgrade pelo portal, e a R-6 só do cancelamento
antes da 1ª fatura. Sugestão: uma frase na R-5 ou na R-6 cobrindo "1ª fatura pós-teste recusada", para não ser
redescoberto como furo.

#### Gate refeito pelo `layer.name` do `createApp()` (implementável, mas G2 e G3 sem prova de que não passam em vazio)

- **Implementável:** express `4.22.2` (`node_modules/express`). O `layer.name` sobrevive ao embrulho do
  `express-async-errors`, como medido em `requisicaoPropria.gate.spec.ts:26-28, 36-41`. O "`use` sem caminho" da
  condição (b) é `layer.regexp.fast_slash === true`, que o Express 4 marca em todo `use(fn)` sem caminho (`path === "/"`,
  `end: false`). Fica mais robusto que testar a regex. O índice no `stack` é o mesmo do `cobranca.gate.spec.ts:351-356`.
  O caminho real do agendamento privado satisfaz o G1 como desenhado: `routes.use("/modules/agendamento", …)`, com
  caminho, e é só a camada que leva até a rota, enquanto `agendamentoRoutes.use(ensureAuthenticated, withTenant,
  portaoEntitlement)` fica sem caminho e antes das rotas (`modules/agendamento/routes.ts:105-109`).
- **G1 não passa em vazio:** o G4 acha o `portaoEntitlement` real e reprova quatro fixtures.
- **G2 e G3 passam em vazio sem defesa.** Com zero rotas reais usando `portaoRecurso`, os dois são verdes por
  construção, e o G4 só tem fixtures do G1. Se o percurso não reconhecer o router público, o G3 fica verde para sempre.
  Isso acontece, por exemplo, se a regex da montagem `/modules/agendamento/public/:tenantSlug` for testada contra a
  string errada, ou se houver memoização por identidade de `stack`, que esconde um router montado duas vezes. E é
  exatamente o G3 que trava a regra G7 da invariante 3.
- **O critério do G3 é por nome de caminho ("montado sob `public/`").** Um router anônimo futuro montado fora desse
  prefixo, como o `/p/:slug` de um link curto ou o router de outro módulo com outro nome, escapa. Já existe um sinal
  melhor e positivo: o router público usa `withTenant` também, pelo slug (`publicRoutes.ts:88`), mas **nunca**
  `ensureAuthenticated` (`publicRoutes.ts:74`). A sessão do consumidor (`comSessaoConsumidor`) não é autenticação do
  lojista.

#### Fallback estreito do portal (G5 absorvido pela metade)

- O plano aceita como "troca de plano indisponível" um erro `invalid_request_error` **com `param` começando em
  `flow_data` OU** com a mensagem de recurso não habilitado. O Stripe põe o `param` do campo ofensor também no
  `resource_missing` de um id aninhado. Um `sub_…` gravado que não existe mais volta como `resource_missing` com
  `param: "flow_data[subscription_update][subscription]"`, e a assinatura de outro customer é recusada no mesmo `param`.
  Os dois casos que o G5 queria **fazer subir** caem no fallback com o warn "troca de plano indisponível". Isso é um
  diagnóstico errado.
- Também não é vazamento. O portal aberto é sempre o do `stripeCustomerId` do tenant da sessão
  (`CriarPortalSessionService.ts:24-37`), e o Stripe recusa assinatura alheia. Por isso não muda o GO de isolamento.
  O teste de T11 "assinatura inexistente sobe", se montado com um erro **sem** `param`, passa pelo motivo errado.
- Observação colateral: a D4 continua gravando `stripeSubscriptionId` de uma assinatura `incomplete`
  (`AplicarAssinaturaStripeService.ts:118`, sem condição). O portal com fluxo de quem abandonou um checkout aponta
  para ela. O Stripe recusa no `flow_data` e o fallback abre o portal comum. O comportamento é aceitável, desde que o
  classificador distinga os dois casos.

#### `portaoRecurso` no router público (fechado na regra, ver H1 para o gate)

- O router público monta `portaoEntitlement` **por rota** (`publicRoutes.ts:91, 104, 112`). Por isso o G1 sozinho
  **aprovaria** um `portaoRecurso` numa rota pública. O G3 é a única trava, e daí o peso de H1.
- O `assertRecurso` e o 402 `PLANO_INSUFICIENTE` só existem no middleware. O serviço público usa `recursoLiberado`
  (boolean, sem erro), e o resultado observável (preço com ou sem promoção) é o que o lojista já publica. Não vaza.

#### Isolamento, segunda passada (não fura)

- O portal com fluxo lê `stripeCustomerId` e `stripeSubscriptionId` do tenant da sessão, com `MODULO` constante. O
  corpo é `PortalInput` estrito (só `fluxo` de enum). O `return_url` do `after_completion` vem do `env`.
- `recursoLiberado(tenantId, recurso)` usa a chave composta e o `moduleKey` do catálogo tipado como `ModuleKey`, por
  compilador (A4).

### Ajustes novos

**H1 (invariante 3, levanta o "com ajustes"): o G3 do gate não pode passar em vazio e deve ser positivo.**
- Mude o G3 para a forma positiva, mantendo também a negativa: toda rota com `portaoRecurso` tem `ensureAuthenticated`
  **antes** dela, com a mesma lógica de índice e de `use` sem caminho do G1. Assim nenhum router anônimo, com qualquer
  prefixo, monta o portão.
- Sanidade do G4 para G2 e G3: o percurso **alcança** o `agendamentoPublicRoutes` pelo `createApp()` (por exemplo, acha
  `GET /servicos` com `portaoEntitlement` na própria pilha). Reprova também uma fixture de router público (sem
  `ensureAuthenticated`, com `portaoEntitlement` por rota, como o real) com `portaoRecurso`, e uma fixture com
  `use(portaoRecurso)`, para o G2.
- O percurso avalia **por caminho de montagem**, sem memoizar por router. Um router montado em dois lugares é avaliado
  nos dois.
- Custo: algumas linhas em T8.

**H2 (invariante 1 / observabilidade, recomendado, custo baixo): fechar de fato o G5.**
- `erroDeFluxoDoPortalIndisponivel` exclui `code === "resource_missing"` e casa o sinal **específico** de configuração
  do portal (o `code` ou a mensagem fixada como fixture em T9a), em **E** com `param` em `flow_data`, não em **OU**.
- Em T11, o caso "assinatura inexistente sobe" usa a forma realista (`resource_missing` com
  `param: "flow_data[subscription_update][subscription]"`). Pela regra do congelamento, se ficar de fora, vai como
  risco aceito: o erro de diagnóstico não tem efeito de acesso.

**H3 (invariante 2, recomendado): ancorar `STATUS_COM_PLANO` em `STATUS_STRIPE`.** Um teste em T2 garante que
`STATUS_COM_PLANO` é exatamente o conjunto das chaves de `STATUS_STRIPE` que traduzem para `"ativa"`. Assim um status
novo mapeado para `ativa` no futuro não fica com acesso e sem plano, e um mapeado para outra coisa não fica com plano. E
T5a ganha o caso `trialing` + Premium grava (D1).

**H4 (abaixo de média, risco aceito sugerido, pré-existente):** `traduzirStatusStripe` faz `STATUS_STRIPE[status] ??
null` (`assinatura.ts:342-344`), e `"constructor"` devolveria uma função, não `null`. O Stripe não manda isso, então
não é explorável. Fica anotado porque a 0039 acabou de corrigir a mesma classe no catálogo de recursos (G3). Vale um
`Object.hasOwn` quando alguém mexer ali.

### Riscos aceitos sugeridos (abaixo de média, regra do congelamento)
- **RA-1:** Premium com a 1ª fatura pós-teste recusada (`past_due`) por cerca de 1 período mais a graça. É a paridade
  com o módulo (R-4 da core/0036). Registrar na R-5 ou na R-6.
- **RA-2:** H2, se não for absorvido: fallback do portal com diagnóstico errado para um `sub_` inexistente ou alheio.
  Não concede nem vaza.
- **RA-3:** H4.
- **Nota não-invariante:** o `errosStripe.ts` tem **9** importadores hoje (8 em `services/pagamentos/` e
  `services/reservas/CancelarReservaPainelService.ts`), não 6 como dizem `plan.md` e T9a. O compilador pega o que
  faltar, mas a contagem da tarefa está errada.

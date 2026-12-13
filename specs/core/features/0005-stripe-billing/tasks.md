# Tarefas — [0005] Stripe Billing

> Branch: `feat/0005-stripe-billing`, criada a partir de **`staging`**.
> A 0004 **já está mergeada em `staging`** (`e727d83`, verificado com `git merge-base
> --is-ancestor`), então a base correta é `staging` — a dúvida herdada está resolvida.

Ordem: `contracts → api (schema → infra → leitura → checkout/portal → webhook) → painel`.

## contracts (@aurea/contracts)

- [x] **c-1** `derivarEstadoAssinatura`: aceitar `fimDoPeriodo?: Date | null` e devolvê-lo como
  `fimDoAcesso` no ramo `suspensa`/`cancelada` — critério: parâmetro **opcional** (as chamadas
  da 0004 seguem compilando); as 6 linhas de `trial`/`encerrada` com `liberado` **idêntico** ao
  de hoje. Invariante 2 (não afrouxa o portão: só ancora a carve-out).
- [x] **c-1b** ⚠️ **Ajuste A1 do `critique.md`** — `status = "ativa"` com `fimDoPeriodo` já
  vencido cai na graça de `DIAS_GRACA` e depois em `vencida` (tabela do plano § 1.1) — critério:
  reusa `DIAS_GRACA`, **não** cria constante nem estado novo; `fimDoPeriodo` nulo ou futuro ⇒
  `ativa` liberado, como sempre. É o teto que impede `past_due` eterno virar acesso grátis
  indeterminado. Invariante 2.
- [x] **c-1c** Testes do A1 — critério: `ativa` + `fimDoPeriodo` vencido há 3d ⇒ `em_graca` e
  **liberado**; vencido há 8d ⇒ `vencida` e **não** liberado; `fimDoPeriodo` futuro ⇒ `ativa`
  (o caminho saudável nunca encosta na regra).
- [x] **c-2** Teste: `cancelada` **com** `fimDoPeriodo` ⇒ `carveOutAtiva` verdadeiro até +90d e
  falso depois; `cancelada` **sem** `fimDoPeriodo` ⇒ carve-out desligada (comportamento de hoje
  preservado) — critério: os dois casos nomeados, para a mudança ser escolha e não efeito
  colateral.
- [x] **c-3** `STATUS_STRIPE` (mapa Stripe → `SubscriptionStatus`) em `core/assinatura.ts` —
  critério: `past_due → "ativa"` com comentário defendendo a decisão **e apontando para o teto
  do A1** (confiar no Stripe para retentar ≠ confiar nele para terminar); **nenhum** valor
  mapeia para `suspensa`.
- [x] **c-4** Teste do mapa — critério: um caso afirmando que status desconhecido cai em
  "não mexer no acesso"; um caso afirmando que `suspensa` não é alcançável por webhook
  (invariante 2: o freio de abuso continua sendo nosso).
- [x] **c-5** `AssinaturaPainel` + `pagamentoPendente`, `cancelaNoFimDoPeriodo`, `fimDoPeriodo`,
  `podeGerenciarCobranca` — critério: aditivo; **nenhum** identificador do Stripe (`cus_`/`sub_`)
  atravessa a borda (exposição mínima).
- [x] **c-6** `SessaoCobranca` (`{ url }`) — critério: `z.string().url()`.
- [x] **c-7** Build de contracts verde antes de mexer na api (a api consome o `dist`).

## api — schema

- [x] **api-1** Migration aditiva: `Tenant.stripeCustomerId` (`@unique`),
  `ModuleCatalog.stripePriceId`, `Subscription.{stripeSubscriptionId @unique, fimDoPeriodo,
  cancelaNoFimDoPeriodo, pagamentoPendente, sincronizadoEm, cobrancaSincronizadaEm}`, tabela
  `stripe_webhook_events` — critério: **conferir o SQL gerado** antes de aplicar; nenhuma coluna
  `NOT NULL` sem default sobre tabela existente; zero backfill. Parar o dev server da api antes
  do `migrate dev` (Windows trava a engine).
- [x] **api-2** Comentário no schema marcando `StripeWebhookEvent` como **exceção deliberada**
  à regra "todo modelo carrega `tenantId`" — critério: diz que é ledger de plataforma e que o
  `tenantId` é auditoria, **nunca** escopo de consulta. Invariante 1.

## api — infra

- [x] **api-3** Dependência `stripe` em `@aurea/api` — critério: `pnpm --filter @aurea/api add
  stripe`; lockfile commitado.
- [x] **api-4** Envs em `env.ts`: `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`,
  `STRIPE_PRICE_ID` (todas `.optional()`), `APP_PAINEL_URL` (com default) — critério: a API
  **sobe sem nenhuma delas**, como já acontece com o R2.
- [x] **api-5** `shared/infra/stripe/StripeClient.ts` — critério: singleton preguiçoso;
  `apiVersion` **pinada** (sem pino, o Stripe muda o formato dos objetos sem commit nosso);
  sem chave ⇒ `AppError(503, "COBRANCA_INDISPONIVEL")`, nunca crash no arranque.
- [x] **api-6** Documentar as 4 envs nos **três** `.env.example` — critério: cada uma com o
  caminho no dashboard e o alerta de que o `whsec_` do `stripe listen` é **diferente** do
  `whsec_` do endpoint. Não criar Product/Price nem tocar em chave nenhuma.

## api — leitura da assinatura

- [x] **api-7** `EntitlementsService.situacao`: passar `fimDoPeriodo` para
  `derivarEstadoAssinatura` e devolver os campos novos — critério: `assertAtiva` **intocado** no
  comportamento; 402 e `ENTITLEMENT_REQUIRED` iguais. Invariante 2.
- [x] **api-8** `ObterAssinaturaService`: preencher os 4 campos novos de `AssinaturaPainel`
  (`podeGerenciarCobranca` = tenant tem `stripeCustomerId`) — critério: nenhum `cus_…`/`sub_…`
  no corpo da resposta. ⚠️ Atualizar `assinatura.http.spec.ts:108-121`, que afirma o **conjunto
  exato** de chaves: ele quebra de propósito, guardando a exposição mínima — campo novo na borda
  é decisão consciente, não efeito colateral.
- [x] **api-9** Teste: `status=ativa` + `pagamentoPendente=true` ⇒ **liberado** — critério:
  nomeado como decisão (falha de cobrança é aviso, não corte; quem retenta é o Stripe).

## api — checkout e portal

- [x] **api-10** `rateLimitCobranca` (10/h por IP) — critério: comentário deixa claro que **não**
  é a invariante 3 (rota é privada), e sim custo: cada chamada cria objeto na nossa conta Stripe.
- [x] **api-11** `CriarCheckoutSessionService` — critério: (a) `estado === "ativa"` ⇒ 409
  `JA_ASSINADO`; (b) Price = `catálogo ?? env`, faltando ⇒ 503; (c) customer **gravado no
  `Tenant` ANTES** de criar a sessão (senão uma falha no meio deixa customer órfão e o próximo
  checkout cria um segundo — cobrança duplicada possível); (d) `metadata.tenantId/moduleKey`
  na `subscription_data`; (e) **A3**: `moduleKey` vem de **constante do servidor**, nunca do
  corpo do request — validar só pelo enum não basta quando existir o 2º módulo. Invariante 1.
- [x] **api-11b** ⚠️ **Ajuste A2** — havendo `stripeCustomerId`, conferir no Stripe se o customer
  já tem assinatura viva (`active`/`trialing`/`past_due`/`incomplete`) ⇒ 409 `JA_ASSINADO`
  apontando para o portal — critério: fecha a janela de dois cliques em duas abas, que geraria
  **duas assinaturas do Stripe para o mesmo customer** e debitaria o cliente duas vezes.
- [x] **api-12** `CriarPortalSessionService` — critério: sem `stripeCustomerId` ⇒ 409
  `SEM_COBRANCA`; `return_url` = painel.
- [x] **api-13** Rotas `POST /assinatura/checkout` e `/portal` — critério: cadeia
  `rateLimitCobranca → ensureAuthenticated → withTenant`, **sem** `ensureEntitlement`, com o
  comentário do router registrando a 3ª exceção e sua razão estrutural. Invariante 2.
- [x] **api-14** Testes HTTP de checkout/portal (Stripe mockado) — critério: 401 sem sessão;
  **200 com a assinatura vencida** (é o ponto todo da exceção — se alguém pendurar o gate aqui,
  quebra); 409 em `ativa`; 409 quando o customer já tem assinatura viva (A2); 503 sem chave;
  reuso do customer existente **sem** criar outro; `moduleKey` do corpo **ignorado** (A3).

## api — webhook

- [x] **api-15** `app.ts`: montar `/webhooks/stripe` com `express.raw({ type:
  "application/json", limit: "1mb" })` — critério: posição **exata** (ajuste **A4**) = depois de
  `helmet()` (`app.ts:21`) e `cors()` (`app.ts:25`), **antes** de `express.json()` (`app.ts:26`);
  "antes do json" sozinho permitiria montar antes do helmet e a rota pública nasceria sem os
  cabeçalhos de segurança do resto da API. Comentário explicando que montar o `raw` dentro do
  router **não funciona** (`express.json` marca `req._body` e o `raw` vira no-op), para ninguém
  "arrumar" a inconsistência aparente.
- [x] **api-16** `rateLimitWebhook` (100/min por IP) — critério: cabe rajada legítima do Stripe.
  Invariante 3.
- [x] **api-17** Router `core/billing/webhookRoutes.ts` — critério: `constructEvent` **antes de
  qualquer acesso ao banco**; sem secret ⇒ 503 (jamais aceitar sem verificar); resposta
  **sempre** `{ recebido: true }`. **A5**: header ausente, corpo não-`Buffer` (Content-Type
  errado ⇒ o `raw` não age) e assinatura inválida colapsam no **mesmo**
  `AppError(400, "ASSINATURA_INVALIDA")` — senão o não-`Buffer` cai no ramo genérico do
  `errorHandler.ts:26`, vira 500 com stack no log e passa a distinguir "malformado" de
  "mal-assinado" para um anônimo. Invariante 3.
- [x] **api-18** Idempotência: `create` no ledger dentro de `try/catch` de violação de
  unicidade — critério: é a **PK** que garante, não um "consulta e depois escreve" (duas
  entregas simultâneas não podem ambas achar que não existe). Payload **não** persistido.
- [x] **api-19** `ProcessarEventoStripeService` — resolução do tenant: `findUnique({
  stripeCustomerId })` no **nosso** banco; `metadata.tenantId` divergente ⇒ registra e
  **recusa**; desconhecido ⇒ `sem_tenant` + 200. Invariante 1.
- [x] **api-20** Guarda de ordem: `event.created` anterior a `sincronizadoEm` (assinatura) ou
  `cobrancaSincronizadaEm` (fatura) ⇒ `fora_de_ordem`, ignorado — critério: trilhas
  **separadas**, senão um fluxo bloqueia o outro.
- [x] **api-21** `aplicarAssinaturaStripe` **única** para os 4 eventos de assinatura
  (`checkout.session.completed` faz retrieve e converge) — critério: escrita pela PK composta
  `(tenantId, moduleKey)`; `moduleKey` validado pelo enum. Quatro caminhos de escrita para o
  mesmo estado é onde divergência nasce.
- [x] **api-22** `invoice.payment_failed` / `invoice.paid` ⇒ só `pagamentoPendente` — critério:
  **não** tocam `status` nem `liberado`.
- [x] **api-23** Evento não reconhecido ⇒ `ignorado` + 200 — critério: 200 para o Stripe parar
  de reentregar o que não vamos tratar.
- [x] **api-24** Testes do webhook — critério: (a) sem header ⇒ 400 **e nenhuma escrita**;
  (b) assinatura inválida ⇒ 400; (c) mesmo `event.id` 2× ⇒ efeito **uma** vez; (d) evento
  fora de ordem não desfaz estado novo; (e) customer desconhecido e evento aplicado devolvem
  **o mesmo corpo** (sem diferença observável — exposição mínima); (f) `metadata.tenantId`
  divergente não escreve; (g) `deleted` grava `cancelada` **mantendo** `fimDoPeriodo` (a
  âncora da carve-out); (h) **A5**: `Content-Type: text/plain` ⇒ **400**, nunca 500.
- [x] **api-25** `stripeWebhook.gate.spec.ts` — critério: percorre o **stack real** do router
  (mesma técnica do ajuste A3 da 0004) e exige rate-limit + verificação de assinatura em toda
  rota; rota nova sem endurecimento **quebra o teste**. Invariante 3.

## painel

- [x] **p-1** `lib/api/assinatura.ts`: `criarCheckout()` e `criarPortal()` — critério: tipados
  por `SessaoCobranca`.
- [x] **p-2** `AssinaturaPage`: botão **"Assinar"** em `em_teste`/`em_graca`/`vencida`/
  `encerrada` — critério: redireciona para a URL do Stripe; erro ⇒ mensagem leiga e o canal de
  atendimento **permanece** como plano B (deixa de ser a única saída).
- [x] **p-3** Botão **"Gerenciar assinatura"** quando `podeGerenciarCobranca` — critério: some
  quando não há cobrança.
- [x] **p-4** Aviso de `pagamentoPendente` na tela, com o portal ao lado — critério: linguagem
  leiga, sem "dunning"/"past due"/"invoice" (convenção de UI do painel).
- [x] **p-5** `cancelaNoFimDoPeriodo` ⇒ "seu acesso vai até <data>" — critério: usa `fimDoPeriodo`
  formatado no fuso do navegador.
- [x] **p-6** Retorno `?checkout=sucesso` — critério: **não afirma** sucesso antes do webhook;
  mostra "estamos confirmando", reconsulta por uma janela curta que se desliga sozinha, e ao
  esgotar pede para recarregar — nunca mostra erro, porque o pagamento **foi feito**.
- [x] **p-7** Retorno `?checkout=cancelado` ⇒ estado normal, sem toast de erro — critério:
  desistir do checkout não é falha.
- [x] **p-8** `FaixaAssinatura` ganha o caso `pagamentoPendente` — critério: é o único aviso
  que aparece com o acesso funcionando, que é quando ainda dá para resolver sem perder nada.

## fecho

- [x] **f-1** `roadmap.md`: #16b como concluído, com os achados e desvios.
- [x] **f-2** `pnpm typecheck && pnpm lint && pnpm build && pnpm test` na raiz — critério: sem
  regressão nos 230 testes da api e 81 de contracts.
- [x] **f-3** Registrar no roadmap o que ficou de fora e por quê: retenção/purga do ledger de
  eventos · reconciliação por polling do Stripe · proration ao assinar no meio do teste ·
  **`charge.dispute.created` (chargeback mantém acesso até a renovação seguinte falhar)** —
  achado (e) do `critique.md`, fluxo próprio e com resposta humana obrigatória · limite conhecido
  da guarda de ordem (`event.created` tem resolução de segundos).
- [x] **f-4** Recomendar no `.env.example`, junto do `STRIPE_WEBHOOK_SECRET`, configurar a conta
  do Stripe para **cancelar** a assinatura quando as tentativas de cobrança acabarem — critério:
  fica claro que é **defesa em profundidade**, não requisito: o teto do A1 já limita a cauda sem
  depender dessa configuração.

## Desvios e achados da implementação

- **`current_period_end` mudou de lugar na API do Stripe.** Na versão pinada
  (`2026-07-29.dahlia`) ele vive nos **itens** da assinatura, não na assinatura. Ler do lugar
  errado devolveria `undefined` em silêncio — desligando de uma vez o teto do acesso pago (A1)
  **e** a âncora da carve-out, sem erro nenhum aparecer. Isolado em `fimDoPeriodoDe()`
  (`StripeClient.ts`) com teste próprio.
- **`req.user` não carrega e-mail** (o JWT tem `sub`/`tenantId`/`role`). Em vez de inchar o
  token, o serviço lê o e-mail do banco com `findFirst({ id, tenantId })` — escopado, como os
  serviços de token do agendamento.
- **Idempotência conferida por `code === "P2002"`, não por `instanceof`.** `instanceof
  PrismaClientKnownRequestError` depende de a instância vir da mesma cópia do módulo; quando
  não vem, falha em silêncio — e aqui a duplicata deixaria de ser reconhecida, viraria 500 e o
  Stripe reentregaria em laço.
- **Falha no processamento DEVOLVE a reivindicação do ledger.** Não estava no plano e é
  necessário: sem isso, um erro transitório deixaria a linha gravada com o evento não aplicado,
  a reentrega concluiria "já processei" e o evento seria engolido — se fosse o
  `checkout.session.completed`, o lojista teria pagado sem ser liberado. Coberto por teste.
- **O guarda do router compara por IDENTIDADE, não por nome.** O middleware do
  `express-rate-limit` é anônimo, então a técnica da 0004 (casar pelo nome da função) não
  serviria aqui. Comparar a referência é exato e não depende de detalhe interno da biblioteca.
- **`rateLimitCobranca` zerado entre os testes** em vez de mockado: o teto real (10/h) é menor
  que o número de casos, e mockar faria o arquivo deixar de exercitar a cadeia de produção.
- **Migration aplicada no dev** (`20260818140000_0005_stripe_billing`), SQL conferido antes:
  puramente aditiva, nenhum `NOT NULL` sem default sobre tabela com dados, zero backfill.
- **`assinatura.http.spec.ts` atualizado com mock completo.** O teste de exposição mínima
  quebrou de propósito com os 4 campos novos; sem completar o mock ele passaria a guardar menos
  do que afirma (campo `undefined` some do JSON).

## Definition of Done

- As 3 invariantes verificadas com evidência (plan § 8), incluindo os testes de webhook.
- `typecheck`, `lint`, `build` e `test` verdes no monorepo.
- Nenhuma chave/Price criada ou tocada por nós — só envs definidas e **documentadas**.
- Commits pequenos e em PT-BR na branch `feat/0005-stripe-billing`. **Sem** merge/push em
  `staging`/`main` sem pedido explícito.
- Teste funcional no browser é do Augusto (Claude fica em testes unitários + build/typecheck).

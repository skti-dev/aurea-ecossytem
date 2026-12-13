# invariantes-guard — [0035] (plano, antes de implementar)

| Invariante | Veredito |
|---|---|
| 1. Isolamento por tenant | **GO com ajustes** (I1–I4, todos baixa) |
| 2. Entitlement | **GO com ajustes** (E1 **média**: decisão ou ajuste antes do T3; E2 baixa) |
| 3. Superfície pública endurecida | **GO com ajustes** (S1–S3, todos baixa) |

Nenhum cenário construído escreve no Stripe ou no banco de **outro** tenant, nem fura o portão. O único achado de
severidade média (E1) é um vazamento de **cobrança**, não de escopo: o lojista reativado usa o resto do ciclo cuja
fatura foi anulada sem pagar por ele. Esse comportamento é consequência direta da D1 (`behavior: "void"`) e o texto
da spec não o declara. Pela regra do congelamento, os achados abaixo de média viram ajuste barato dentro das tarefas
que já existem ou risco aceito sugerido. Nenhum vira item novo no roadmap.

## 1. Isolamento por tenant — GO com ajustes

### Cenários tentados que se sustentam

- **Pausar a assinatura de outro tenant pela alavanca.** O alvo é o `:tenantId` do path, que já era o alvo da rota
  (`core/admin/routes.ts:157-184`, `UuidParam.parse`). A convergência lê `Tenant` por id e o `sub_` **da nossa
  linha** pela PK composta, e confere `idDoCustomer(sub.customer) === tenant.stripeCustomerId` com não-nulidade
  explícita antes do `update` (plano §2, cópia do passo 0 + dono de `RessincronizarAssinaturaService.ts:114-139`).
  `Tenant.stripeCustomerId` é único (`ProcessarEventoStripeService.ts:211-214` faz `findUnique` por ele). Linha
  corrompida com o `sub_` de B: `sub.customer = cus_B ≠ cus_A` ⇒ lança **sem** escrever. `customer` nulo nos dois
  lados ⇒ recusa (`null === null` não passa). Sustenta-se.
- **`subscriptions.list` sem escopo.** A convergência só faz `retrieve(linha.stripeSubscriptionId)` e sai em
  `sem_cobranca` sem `sub_` ou sem customer. Não existe o ramo `list` da ressincronização. Sustenta-se.
- **Escrita local fora do caminho único.** O objeto devolvido pelo `update` vai ao `aplicador`, que escreve pela PK
  composta (`AplicarAssinaturaStripeService.ts:111-128`) e recusa `sub_` de outra linha pelo `@unique` global
  (`:180`). Sustenta-se, desde que a convergência **não** grave `cobrancaPausada` direto no caminho `inalterada`
  (o plano manda ao `aplicador` e o gate `subscriptionWriters.gate.spec.ts:44-72,80-82` quebraria).
- **Varredura nova.** `findMany` com `select { tenantId }` e filtro relacional em `tenant.status`. Não devolve dado a
  ninguém e cada linha é relida e escrita por id dentro da convergência. É a exceção já declarada
  (`invariantes.md` §1 "Varreduras de sistema"). O T13 acrescenta a linha. Sustenta-se.
- **Contestação de customer alheio ou de conta conectada.** Evento com `account` é descartado antes do
  `reivindicar` (`webhookRoutes.ts:108-114`). No dev, o `stripe listen` assina Connect com o mesmo segredo e cai no
  mesmo descarte. Não há cobrança de plataforma com customer nosso fora da assinatura: todo `checkout`/`paymentIntent`
  do módulo usa `stripeAccount` (`IniciarPagamentoService.ts:685-686` e os demais). O `charges.retrieve` roda na
  conta da plataforma com o id de um evento **verificado**. O tenant sai de `resolverAlvo` no nosso banco
  (`ProcessarEventoStripeService.ts:202-217`), e customer desconhecido vira `sem_tenant`. Nada do corpo vira escopo.
  Sustenta-se.
- **E-mails ao lojista.** `user.findMany({ tenantId, role: "owner" })` com o `tenantId` do path, e cada owner recebe
  só o próprio e-mail. O motivo livre não entra no tipo de entrada do montador (T5). Sustenta-se.
- **Alerta à operação.** O destino é sempre `ALERTA_OPERACAO_EMAIL` (env nossa), e nenhum caminho usa e-mail de
  lojista como destino. Um lojista não recebe dado de outro. Sustenta-se (ver I3 sobre o conteúdo).

### Ajustes sugeridos (baixa)

- **I1 (baixa) — o gate do admin não vê a escrita indireta.** `routes.gate.spec.ts:149-160` procura
  `prisma.subscription.update` só em `core/admin/` e continua verde. Só que a alavanca passa a causar escrita em
  `Subscription` via `core/billing`, e nenhum gate diz **qual** serviço de billing o admin pode chamar. Amanhã,
  importar `RessincronizarAssinaturaService` ou outro escritor do admin passaria em silêncio. Ajuste no T8: uma
  asserção em `routes.gate.spec.ts` de que os imports de `core/billing` dentro de `core/admin/` são só
  `ConvergirCobrancaDoTenantService`.
- **I2 (baixa) — a declaração da exceção do admin fica desatualizada.** O caminho de escrita (que já conta como uma
  das cinco leituras, `routes.gate.spec.ts:36-50`) passa a ler `Subscription` e a assinatura no Stripe (pela
  convergência) e os `User` owner (pelo aviso) do tenant-alvo. Nada disso volta ao admin além do enum `cobranca`,
  mas a lista fechada é uma declaração por escrito. Ajuste no T13: uma frase em `invariantes.md` §1, junto da
  exceção do admin, dizendo o que a alavanca lê e que não devolve nada disso.
- **I3 (baixa) — o alerta carrega texto do lojista.** A D8 põe o **nome** do tenant no alerta, e o plano §5 diz que
  as `linhas` são "texto nosso". O nome é escrito pelo lojista: HTML ou phishing no e-mail da operação. Ajuste no
  T7/T9: usar só o slug (como o §5 já pede), ou escapar e truncar cada linha em `montarEmailAlerta`. Nunca pôr o
  nome no assunto.
- **I4 (baixa) — a conferência de dono da convergência é mais fraca que a do webhook.** O `resolverAlvo` também
  recusa `metadata.tenantId` divergente (`ProcessarEventoStripeService.ts:219-224`), e a ressincronização confere
  o módulo (`escolherAssinatura`). A convergência só confere o customer. Em v1, com um módulo só e o customer único
  por tenant, não há cenário. Ajuste barato no T3: `sub.metadata?.tenantId` presente e ≠ `tenantId` ⇒ lança
  `tenant_divergente` sem escrever.

## 2. Entitlement — GO com ajustes

### Cenários tentados que se sustentam

- **`cobrancaPausada` liberando acesso.** O campo não entra em `derivarEstadoAssinatura`
  (`packages/contracts/src/core/assinatura.ts:183-226`) e `pause_collection` não muda o `status` (o
  `STATUS_STRIPE.paused` de `:328` é outra coisa). Enquanto o tenant está suspenso, o `withTenant` corta antes do
  portão em toda rota privada e pública, inclusive na carve-out (`AlterarStatusTenantService.ts:24-29`). A pausa
  sozinha não abre nada.
- **Admin concedendo acesso.** A convergência só escreve o que o Stripe devolveu. Nenhum `status` nasce no admin. O
  gate `subscriptionWriters.gate.spec.ts:170-172` e o `:149-160` do admin continuam verdes.

### E1 (média) — cauda grátis depois de reativar

Com `behavior: "void"`, o Stripe continua gerando as faturas dos ciclos e as anula, e `current_period_end` avança. Ao
retomar (`pause_collection: ""`), a próxima cobrança acontece no **fim do ciclo corrente**, e o espelho grava esse
`fimDoPeriodo` (`AplicarAssinaturaStripeService.ts:122`). O portão vê `ativa` dentro do período e libera
(`assinatura.ts:184-189`).

- **Cenário:** o ciclo renova no dia 1. O lojista pede pausa (`a_pedido`) no dia 30. A fatura do dia 1 é anulada. Ele
  pede para reativar no dia 3 e usa do dia 3 ao dia 1 seguinte **sem pagar** (~28 dias), perdendo ~3. Repetido a
  cada ciclo, vira assinatura quase grátis. A janela grátis é qualquer reativação depois de uma fatura anulada, até
  o fim daquele ciclo.
- **Por que média, e não alta:** cada pausa passa por uma pessoa (o admin) e fica na trilha com a categoria. Não há
  self-service (§Fora). Mas o e-mail promete só que "o período suspenso não é cobrado", e não que o resto do ciclo
  anulado sai de graça. Hoje a spec não declara essa cauda.
- **Ajuste (escolher um antes do T3):**
  - **(a) recomendado:** ao retomar, se a `latest_invoice` da assinatura está `void` (o ciclo corrente não foi
    pago) e o status é `active`/`past_due`, mandar no mesmo `update` `billing_cycle_anchor: "now"` e
    `proration_behavior: "none"`. A cobrança volta na reativação e o ciclo pago começa ali. Se a última fatura foi
    paga, retomar sem âncora, como hoje. **Nunca** usar a âncora em `trialing`, porque ela encerra o trial.
    Ajustar o texto do e-mail ("a cobrança volta hoje"). Conferir no Stripe de teste se a combinação é aceita no
    mesmo `update`. Se não for, fazer duas chamadas idempotentes por valor.
  - **(b)** registrar como **R-9** na spec, decisão do Augusto, com a frase do e-mail corrigida para não prometer
    menos do que entrega, e um teste que documente o comportamento.

### E2 (baixa, risco aceito sugerido) — ativo pausado quando a convergência falha sempre

Um tenant reativado cuja convergência falha em toda rodada (por exemplo, `customer_divergente`) fica ativo com a
cobrança pausada, ou seja, de graça. O alerta `convergencia:<tenantId>` sai uma vez a cada 24 h, então há gente
avisada todo dia. Aceitável como está.

## 3. Superfície pública endurecida — GO com ajustes

### Cenários tentados que se sustentam

- **Amplificação pelo webhook.** O tipo novo só roda depois de `constructEvent`, do descarte de `account` e do
  `reivindicar` (`webhookRoutes.ts:93-120`), com o mesmo limitador (`webhookRoutes.gate.spec.ts:59-90`). Um
  anônimo não forja `charge.dispute.created`. Cada evento real gera **um** `charges.retrieve` e no máximo um alerta
  (dedupe por `dp_`). Uma falha no `retrieve` devolve a reivindicação (`:122-140`) e o Stripe reentrega com o
  backoff dele, sem laço nosso. O alerta é destacado e não muda a resposta (`{ recebido: true }` igual em todo
  desfecho). Sustenta-se.
- **Rotas do admin.** São as mesmas duas rotas de escrita (`routes.gate.spec.ts:60-67,206-209`, 10 rotas). Os corpos
  passam a estritos, e o `semEfeito` agora chama o Stripe a cada requisição, atrás de `ensureAdmin` + 2FA +
  limitador. Os e-mails ao owner têm teto por destino (`ORCAMENTO_AVISO_CONTA`) e o admin repetindo
  suspender/reativar não fura isso. Sustenta-se.
- **Gates continuam válidos:** `subscriptionWriters` (a convergência escreve só pelo `aplicador`, sem entrar na
  allowlist), o do admin (nenhum arquivo novo em `services/escrita` ou `services/leitura`, porque
  `AvisarStatusTenantService` mora em `core/tenants`, nenhuma rota nova e nenhum `subscription.update` em
  `core/admin`) e `limitadoresAnonimos` (webhooks sem mudança).

### Ajustes sugeridos / riscos aceitos (baixa)

- **S1 (baixa) — o dedupe consome a chave antes do envio.** O `incrementarPorIp(chave) === 1` acontece antes do
  e-mail. Se o SES ou o orçamento falhar, o alerta da **contestação** (que tem prazo) vira só log e fica bloqueado
  por 24 h, e o webhook não reentrega porque o alerta é destacado. Ajuste no T7: em falha de envio, chamar
  `devolver(chave)` (o contrato do contador já tem, `HoldStoreMemoria.ts:55`), para a próxima ocorrência da mesma
  chave tentar de novo. Para a contestação, que não se repete, fica como risco aceito junto do R-7.
- **S2 (baixa, risco aceito sugerido) — o teto de 50 alertas por janela no destino único.** Uma onda de contestações
  (por exemplo, teste de cartão em massa) acima de 50 vira log. Aceitável, porque o dedupe por id já é o freio
  principal e a onda aparece no Dashboard do Stripe.
- **S3 (baixa, risco aceito sugerido) — despausa manual de um suspenso com o webhook perdido.** O rodízio pula o
  suspenso (`ReconciliarAssinaturasService.ts:186-190`) e a varredura nova confia no espelho. Se alguém tira a pausa
  pelo Dashboard e o `customer.subscription.updated` se perde, o espelho fica `true`, ninguém seleciona a linha e o
  suspenso volta a ser cobrado. Exige duas falhas juntas. Se quiser fechar barato: a varredura também visita, por
  rodízio, os suspensos com `cobrancaPausada = true` cujo `reconciliadoEm` é velho.

## Resumo dos achados

| Id | Invariante | Severidade | Ajuste |
|---|---|---|---|
| E1 | Entitlement | **média** | Âncora `now` ao retomar quando a última fatura foi anulada (fora de trial), ou R-9 decidido pelo Augusto com o e-mail corrigido |
| E2 | Entitlement | baixa | Risco aceito (alerta diário já cobre) |
| I1 | Isolamento | baixa | Gate do admin: `core/admin` importa de `core/billing` só `ConvergirCobrancaDoTenantService` (T8) |
| I2 | Isolamento | baixa | `invariantes.md` §1: o que a alavanca lê e não devolve (T13) |
| I3 | Isolamento | baixa | Alerta com slug, sem nome do lojista, ou escapado e truncado. Nunca no assunto (T7/T9) |
| I4 | Isolamento | baixa | Convergência recusa `metadata.tenantId` divergente (T3) |
| S1 | Superfície | baixa | `devolver(chave)` na falha de envio do alerta (T7) |
| S2 | Superfície | baixa | Risco aceito |
| S3 | Superfície | baixa | Risco aceito, ou rodízio dos suspensos pausados na varredura |

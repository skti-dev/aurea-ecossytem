# invariantes-guard — [0036] (plano, antes de implementar)

| Invariante | Veredito |
|---|---|
| 1. Isolamento por tenant | **GO** |
| 2. Entitlement (acesso grátis) | **GO com ajustes** (E1 média, E2–E3 baixas) |
| 3. Superfície pública endurecida | **GO** |

Nenhum cenário de **violação** de invariante foi construído. O mais forte (E1) não fura o portão: estende a
gratuidade de quem nunca pagou por um prazo **limitado**, mas o limite depende de uma configuração do dashboard do
Stripe que o repositório não controla, que é exatamente o tipo de dependência que o ajuste A1 da 0005 recusou. Por
isso fica em média, com ajuste barato. O resto vai como risco aceito sugerido (regra do congelamento).

## 1. Isolamento por tenant — GO

- A rota segue `rateLimitCobranca → ensureAuthenticated → withTenant` e passa `tenantId: req.tenant!.id`
  (`core/subscriptions/routes.ts:81-99`). O `moduleKey` é constante do router.
- A única entrada de cliente é `CheckoutInput = z.object({ planoKey })` (`packages/contracts/src/core/index.ts:188`).
  O zod descarta chave extra, então um `trial_end` no corpo nunca chega ao serviço.
- O `trial_end` sai de `situacao.trialEndsAt`, lido em `entitlements.situacao(tenantId, moduleKey)` pela PK composta
  (`CriarCheckoutSessionService.ts:48`, `EntitlementsService.ts:96-103`). Não há leitura de outro tenant.
- `subscription_data.metadata` continua `{ tenantId, moduleKey }` (`CriarCheckoutSessionService.ts:102`), e o
  webhook segue resolvendo o tenant pelo `stripeCustomerId` nosso, não pelo metadata.

## 2. Entitlement — GO com ajustes

### Cenários tentados que se sustentam

- **Cancelar no portal e voltar a assinar em trial (loop):** `canceled → "cancelada"` (`assinatura.ts:327`)
  ⇒ `estado: "encerrada"` (`assinatura.ts:209-223`). `fimDoTesteNoCheckout` só devolve data com
  `estado === "em_teste"` (plano §D1), então o segundo checkout cobra na hora. **Uma vez por tenant.** Não há
  caminho de volta para `status: "trial"`: o webhook nunca escreve `trial` (`STATUS_STRIPE`, `assinatura.ts:318-329`).
- **Repetir o mínimo de 48 h:** o piso desliza com o relógio, mas só vale com `em_teste`, e `em_teste` só existe
  com `agora <= trialEndsAt` (`graca`, `assinatura.ts:255-256`). Passou do `trialEndsAt` ⇒ `em_graca` ⇒ sem trial.
  Ganho máximo: `trialEndsAt + 49 h` uma vez (R-1). Sessões abertas em paralelo: só uma pode concluir
  (409 `ativa`, `CriarCheckoutSessionService.ts:58`, e `STATUS_VIVOS` em `reusarCustomer`, `:139`); o `trial_end`
  de cada sessão é fixo na criação, então completar tarde não estende nada.
- **Checkout abandonado:** em `mode: "subscription"` com trial a assinatura só nasce na conclusão. Abandonar deixa
  a linha em `trial` com o mesmo `trialEndsAt`; repetir recalcula do mesmo `trialEndsAt` (não estende).
- **`trialEndsAt` no passado com `em_teste`:** impossível, `graca` devolve `em_graca`/`vencida`. O único `em_teste`
  sem prazo é o fail-open de `trialEndsAt` nulo (`assinatura.ts:227-228`), e nele a função devolve `null` ⇒ cobrança
  imediata (o lado conservador).
- **Interação com a core/0035 (suspensão em `trialing`):** `trialing` está em `COBRAVEIS`
  (`ConvergirCobrancaDoTenantService.ts:24`) e recebe `pause_collection: void`. Se o trial acaba durante a
  suspensão, a primeira fatura é anulada e a assinatura vira `active` com fatura `void`; na reativação,
  `cicloAnulado` é verdadeiro e o ciclo reinicia com cobrança agora (`:121-126`, `:175-181`). Reativar ainda em
  `trialing` só tira a pausa, sem mexer na âncora (comentário `:172-173`). Nada de graça sai daqui. O acesso de
  tenant suspenso já é cortado por `withTenant` (`withTenant.ts:24`), independente do espelho.

### E1 (média): cartão que passa na coleta e falha na primeira cobrança

Hoje, cartão que falha no checkout deixa a assinatura `incomplete` (`STATUS_STRIPE.incomplete = null`): **nunca
houve acesso por essa via**. Com `trial_end`, o checkout só valida o cartão (SetupIntent). Cenário: lojista no dia
3 assina com um cartão pré-pago sem saldo (ou cancela o cartão depois). No fim do trial o Stripe gera a fatura,
avança o período em ~1 mês e a assinatura fica `past_due` ⇒ `"ativa"` (`assinatura.ts:322`) com `fimDoPeriodo` =
fim do novo período (`fimDoPeriodoDe`, `StripeClient.ts:62-68`). `derivarEstadoAssinatura` libera até
`fimDoPeriodo` e depois dá mais 7 dias de graça (`assinatura.ts:184-206`), porque `pagamentoPendente` não entra no
`liberado` (decisão da 0005). Teto por construção: `trial_end + ~1 mês + 7 dias`, contra `trialEndsAt + 7 dias`
de quem não assina. Só termina antes se a conta do Stripe estiver configurada para cancelar ao fim das retentativas.
A afirmação da spec ("a gratuidade não passa de `max(trialEndsAt, agora + 49 h)`") é falsa nesse ramo.

**Ajuste:** (a) corrigir a linha "Entitlement" da spec e do plano e registrar como **R-4** com esse teto; (b) no
fluxo manual do Augusto, conferir em *Billing → Manage failed payments* que o desfecho é "cancelar a assinatura" e
anotar a janela de retentativa na spec; (c) passar `payment_method_collection: "always"` **explícito** na sessão e
afirmá-lo no `cobranca.http.spec.ts`, porque a frase "o cartão é coletado no checkout" depende de um padrão do
Stripe que um `if_required` futuro desligaria em silêncio (com trial, `if_required` cria assinatura **sem**
cartão). Opcional e barato: `subscription_data.trial_settings.end_behavior.missing_payment_method: "cancel"`.

### E2 (baixa, risco aceito sugerido): R-2 depende da configuração do portal

O portal (`CriarPortalSessionService.ts`) usa a configuração do dashboard. Se o cancelamento for **imediato**, o
`trialing` vira `canceled` ⇒ `encerrada` na hora: o lojista perde o resto do teste e não pode voltar ao trial
(o próximo checkout cobra na hora). Não é acesso indevido, é o contrário. Ajuste: a R-2 dizer "se o portal cancela
no fim do período (conferir)" ou anotar a configuração.

### E3 (baixa, risco aceito sugerido): perde a graça ao cancelar no trial

Cancelar agendado no `trialing` encerra no `trial_end` (`fimDoPeriodoDe` usa o `cancel_at`) ⇒ `encerrada`, sem os
7 dias de `em_graca` que teria sem assinar. Só desfavorece o lojista. Registrar ou aceitar calado.

## 3. Superfície pública — GO

Nenhuma rota `public/*`, nenhum arquivo do `agendar`, nenhum middleware tocado (plano §Arquivos). As mudanças do
painel são só renderização sobre o que `GET /assinatura` já devolve (`trialEndsAt`, `estado`). O checkout é
privado e já tem `rateLimitCobranca`.

# spec-critique — [0036] (plano, antes de implementar)

**Veredito: NO-GO** · confiança alta (~0,85). Um leitor adversarial (api + painel + contracts), com conferência no
SDK instalado (`stripe` 22.5, `ApiVersion = "2026-07-29.dahlia"`, `node_modules/stripe/cjs/apiVersion.d.ts:1`).

O NO-GO é **de texto, não de desenho**: uma afirmação da seção "Invariantes" da spec (repetida na tabela do plano) é
falsa (A1). O código proposto está certo. O conserto é reescrever a afirmação com o limite real e o Augusto aceitar
(ou não) o risco R-4. Feito isso, o veredito passa a **GO com ajustes** sem nova rodada. Pela **regra do
congelamento**, os achados baixos vão para "Riscos aceitos" ou para ajustes de texto, e **nenhum** vira item novo no
roadmap.

## Premissas conferidas (tentativas de falsificar que falharam)

### api: Checkout com `trial_end`
- **O campo existe e exige 48 h.** `SessionCreateParams.SubscriptionData.trial_end?: number`, documentado como "Has
  to be at least 48 hours in the future" (`Checkout/Sessions.d.ts:3006-3009`). ✅
- **Convive com o cartão coletado.** `payment_method_collection` "Defaults to `always`", e `if_required` é o que
  dispensaria o cartão num total zero (`Sessions.d.ts:2284-2291`). O serviço não seta o campo
  (`CriarCheckoutSessionService.ts:90-106`), então o cartão é coletado. ✅
- **`trial_settings` não precisa ser setado.** O único campo é `end_behavior.missing_payment_method`
  (`Sessions.d.ts:4684-4725`), que só vale sem meio de pagamento, e com `always` sempre há um. ✅
- **`situacao` traz `estado` e `trialEndsAt`.** `SituacaoCompleta = SituacaoAssinatura & { trialEndsAt, … }`
  (`EntitlementsService.ts:13-20`), preenchido por `situacaoDaLinha` (`:52-71`). A leitura já acontece no começo do
  `execute` (`CriarCheckoutSessionService.ts:48`), pelo `tenantId` de `req.tenant`. ✅
- **O espelho trata `trialing`.** `STATUS_STRIPE.trialing = "ativa"` (`assinatura.ts:321`). `fimDoPeriodoDe` lê o
  `current_period_end` dos itens (`StripeClient.ts:62-80`), que no trial é o `trial_end`. `derivarEstadoAssinatura`,
  ramo `ativa` (`assinatura.ts:182-206`), libera até `fimDoPeriodo`. ✅
- **Webhook.** `doCheckout` busca a assinatura e converge por `daAssinatura` sem olhar pagamento
  (`ProcessarEventoStripeService.ts:133-148`). A ressincronização oportunista (`suspeitaDa` →
  `pagou_e_nao_liberou`, `ReconciliarAssinaturasService.ts:89-91`) escolhe `trialing` com o mesmo peso de `active`
  (`StripeClient.ts:161-162`). ✅
- **409 em novo checkout.** `trialing ∈ STATUS_VIVOS` (`StripeClient.ts:111`), então um segundo checkout é recusado
  (`CriarCheckoutSessionService.ts:139`). É o comportamento desejado: a troca de plano vai pelo portal, e a vitrine
  some com `status === "ativa"` (`AssinaturaPage.tsx:296`). ✅
- **Interação com a core/0035.** `ConvergirCobrancaDoTenantService` inclui `trialing` em `COBRAVEIS` (`:24`), e
  `cicloAnulado` exclui `trialing` de propósito (`:172-180`). Um tenant suspenso em trial do Stripe tem a fatura do
  fim do trial anulada pela pausa e, na reativação, é reancorado e cobrado. A varredura da reconciliação já seleciona
  `status: "ativa"`, o que inclui `trialing` (`ReconciliarAssinaturasService.ts:266-276`). ✅

### painel
- **Defeito 2 confirmado.** `diasRestantes` conta até `fimDoAcesso` (`useAssinatura.ts:52-57`), e em `em_teste` o
  `fimDoAcesso = prazo + DIAS_GRACA` (`assinatura.ts:245`, com `DIAS_GRACA = 7`, `:32`). Dentro do teste o número é
  ≥ 7, e o ramo `emTesteAcabando` (`dias ≤ 3`, `FaixaAssinatura.tsx:32-33`) nunca dispara. ✅
- `diasDeTesteRestantes` já existe e conta até `trialEndsAt` (`useAssinatura.ts:60-67`). `DIAS_TRIAL` é exportado
  (`assinatura.ts:21`). O painel tem o padrão `lib/*.ts` + `lib/*.spec.ts` com vitest (`apps/painel/src/lib/`,
  `package.json:20`). ✅
- A tela `ativa` diz "Sua próxima cobrança é em {fimDoPeriodo}" (`AssinaturaPage.tsx:66-73`), e o aviso de retorno
  some quando o estado vira `ativa` (`:236`). Cancelar no portal durante o trial cai em `APARENCIA_CANCELANDO`
  (`:174-182`), com o texto verdadeiro. ✅

## Achados

### A1 (alta, premissa ❌): a gratuidade **passa** de `max(trialEndsAt, agora + 49 h)`
A spec, em "Invariantes" (`spec.md:97-98`), e o plano, na tabela (`plan.md:57`), afirmam que não há caminho para
estender o acesso grátis além desse limite. Há um. Quando o trial do Stripe termina, começa um ciclo novo e o
`current_period_end` avança um intervalo. Se a primeira cobrança **falha** (cartão válido no checkout, sem saldo
depois), a assinatura vai para `past_due`, que vira `"ativa"` (`assinatura.ts:322`). `fimDoPeriodo` passa a ser
`trial_end + 1 ciclo`, e o acesso segue liberado até o Stripe desistir (`unpaid`/`canceled`). Se a conta estiver em
"deixar como está", o teto é `fimDoPeriodo + DIAS_GRACA` (`assinatura.ts:191-206`), ou seja **até ~1 ciclo + 7 dias
sem nunca ter pago**. Hoje esse caminho não existe, porque a cobrança é na hora e a falha vira `incomplete` → `null`,
sem acesso (`assinatura.ts:324`). A invariante 2, em si, continua de pé (o portão segue decidindo pelo estado
derivado). O que é falso é o limite afirmado.

**Ajuste:**
- Reescrever a afirmação com o limite real: "até o Stripe encerrar a assinatura pelas retentativas, no máximo
  `fimDoPeriodo + DIAS_GRACA`, com o aviso `pagamentoPendente` ligado".
- Registrar como **R-4**, para o Augusto aceitar.
- Anotar a verificação operacional da regra da conta Stripe para "todas as retentativas falharam" (recomendado:
  cancelar).

Mitigar no código (por exemplo, cortar `past_due` sem nenhuma fatura paga) é maior que esta fatia. Se o Augusto
recusar o R-4, isso vira item próprio, e não esta spec.

### A2 (média): o R-2 diz "é o mesmo que não assinar", e não é
Quem assina no teste e cancela no portal (no fim do período) cai em `canceled` → `"cancelada"` → `encerrada`, com
`liberado: false`, **exatamente no `trial_end`** (`assinatura.ts:209-224`). Quem não assina ganha `em_graca` por mais
7 dias (`graca`, `:240-262`). Ou seja, assinar e cancelar custa ao lojista a tolerância. E se o portal estiver
configurado para cancelar **na hora**, ele perde também o resto do teste.

**Ajuste:**
- Corrigir o texto do R-2 ("perde os 7 dias de tolerância que teria sem assinar").
- Conferir no dashboard que o portal cancela no **fim do período**, e registrar isso no R-2.
- Aceitar o risco: é raro e o lojista vê a data na tela de "Assinatura cancelada".

### A3 (baixa): a data da D3 erra nas últimas 48 h
Ali o `trial_end` vai para `agora + 49 h`, mas a linha da vitrine diz "em {trialEndsAt}". Isso cobra **depois** do
prometido, o que é inofensivo, e a tela `ativa` mostra a data certa logo depois. **Ajuste:** risco aceito, ou omitir a
data quando faltam menos de 49 h.

### A4 (baixa): "o agendamento continuar no ar" no último dia
Depois do teste ainda há 7 dias de `em_graca`, então a frase pressiona mais do que o fato justifica. **Ajuste:** risco
aceito (é convite, e o ramo `em_graca` assume no dia seguinte).

### A5 (baixa): comentário velho no contrato
`STATUS_STRIPE.trialing` diz "Não usamos trial do Stripe" (`assinatura.ts:320`), e passa a ser falso. **Ajuste:**
atualizar o comentário na T1. É só comentário: o contrato continua sem mudança de tipo.

### A6 (baixa): o `diasAte` não precisa sair do hook
O plano (`plan.md:37-38`) sugere exportar o `diasAte` de `useAssinatura.ts` ou movê-lo. Ele já é exportado por
`@aurea/contracts` (`assinatura.ts:292`, importado em `useAssinatura.ts:2`). **Ajuste:** a `lib/faixaAssinatura.ts`
importa direto do contracts, e o `useAssinatura.ts` sai da lista de arquivos.

### A7 (baixa): um teste existente quebra
A fixture padrão de `cobranca.http.spec.ts` é `trial` a 5 dias (`:166-168`), ou seja `em_teste`. A asserção de
`subscription_data` em `:524-527` compara o objeto **inteiro** dentro do `objectContaining`, então vai falhar com o
`trial_end`. **Ajuste:** a T1 cita a atualização (ou usa `expect.objectContaining` aninhado).

### A8 (baixa): a precedência de `em_teste` com `pagamentoPendente` não está definida
O critério 5 (`spec.md:80-81`) não cobre o caso, que é possível depois de um checkout falhado (`status` continua
`trial` e o webhook liga o aviso). **Ajuste:** declarar que vence o alerta (âmbar, "Resolver"), sem o convite, e
cobrir com um caso na spec da `lib`.

### A9 (baixa): o admin não distingue trial do Stripe de pagante
Os dois aparecem como "ativa". **Ajuste:** risco aceito. O detalhe do admin já mostra o `fimDoPeriodo`.

### A10 (baixa): `em_teste` sem `trialEndsAt` cobra na hora
Isso é o fail-open de backfill (`assinatura.ts:226-228`). **Ajuste:** risco aceito, já que a linha só existe por erro
nosso. Registrar uma linha no critério 3.

Também não fecha em uma linha: a spec cita `AssinaturaPage.tsx:295`, e a linha real é `:296`.

## Dimensões
- **Produto:** resolve os três defeitos, e o defeito 2 está confirmado no código.
- **Direção cross-app:** coerente. Não há mudança de contrato (só o comentário do A5); a api lê da nossa linha, e o
  painel só consome.
- **Invariantes:**
  - Isolamento: ✅ (`trial_end` derivado de `req.tenant`; o `CheckoutInput` segue só com `planoKey`).
  - Entitlement: o portão está ✅, mas o limite afirmado é ❌ (A1).
  - Superfície pública: intocada ✅.
- **Padrões:** `lib` pura com spec e vitest, tom `primaria`, linguagem leiga. ✅
- **Escopo / tasks↔plano:** T1 a T4 cobrem o plano. Faltam na T1 o A5 e o A7, e o A6 simplifica a T2.
- **Rollback:** só reverter o código. As assinaturas em `trialing` seguem válidas e cobram na data. ✅

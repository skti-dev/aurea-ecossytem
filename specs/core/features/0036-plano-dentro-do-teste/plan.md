# Plano — [0036] Plano dentro do teste

## Design técnico

### api: `CriarCheckoutSessionService` (D1)

```ts
/** O Stripe recusa `trial_end` a menos de 48 h; 1 h de folga para o relógio e a viagem. */
const MINIMO_TRIAL_STRIPE_MS = 49 * 60 * 60 * 1000;

export function fimDoTesteNoCheckout(
  situacao: { estado: EstadoAssinatura; trialEndsAt: Date | null },
  agora: Date
): number | null {
  if (situacao.estado !== "em_teste" || !situacao.trialEndsAt) return null;
  const minimo = agora.getTime() + MINIMO_TRIAL_STRIPE_MS;
  return Math.floor(Math.max(situacao.trialEndsAt.getTime(), minimo) / 1000);
}
```

`subscription_data: { metadata: { tenantId, moduleKey }, ...(trialEnd ? { trial_end: trialEnd } : {}) }` e
`payment_method_collection: "always"` explícito (E1c).
`situacao` já é lida no começo do `execute` (`EntitlementsService.situacao`), e o objeto tem `trialEndsAt`
(conferir na premissa). Exportar a função pura permite o teste unitário além do HTTP.

### painel: `lib/faixaAssinatura.ts` (D2)

```ts
export type Faixa = { texto: string; tom: "convite" | "alerta"; acao: "Ver planos" | "Ver detalhes" | "Resolver" } | null;
export function faixaDaAssinatura(a: AssinaturaPainel | undefined, agora = new Date()): Faixa
```

- `cobrancaFalhou` (= `pagamentoPendente`): alerta. O texto e a combinação com o prazo são os de hoje.
- `em_graca`: alerta com o prazo de hoje (`diasRestantes`, que conta até `fimDoAcesso`).
- `em_teste` com `diasDeTesteRestantes ≤ DIAS_TRIAL/2`: convite (D2). Com 0 dias, o texto do último dia.
- Senão, `null`.

`diasRestantes`/`diasDeTesteRestantes` hoje usam `new Date()` dentro deles (`useAssinatura.ts:52-67`). A função
pura recebe `agora` e calcula com o mesmo `diasAte` (exportá-lo de `useAssinatura.ts`, ou mover a função para a
`lib`), para o teste fixar o relógio. `FaixaAssinatura.tsx` vira só renderização: tom `primaria` no convite e âmbar
no alerta; o `Link` para `/assinatura` com o rótulo da ação.

### painel: `AssinaturaPage.tsx` (D3)

- Abaixo do `h3` da vitrine, se `assinatura.estado === "em_teste" && assinatura.trialEndsAt`: o `<p>` da D3 com
  `dataLonga(trialEndsAt)`.
- O bloco `aguardando`: "**Assinatura recebida.** Estamos confirmando com a operadora…" (o resto igual).

## Mudanças no contrato

Nenhuma. `DIAS_TRIAL` já é exportado (`assinatura.ts:21`).

## Verificação das invariantes (evidências)

| Invariante | Como é garantida | Evidência |
|---|---|---|
| Isolamento por tenant | O `trial_end` sai da situação do tenant de `req.tenant` (`entitlements.situacao(tenantId, moduleKey)`), não do corpo | `CriarCheckoutSessionService.ts` (`execute`, primeira leitura); o `CheckoutInput` só tem `planoKey` |
| Entitlement | A rota segue como a exceção deliberada da 0005 (não serve recurso). O `trialing` vira `ativa` com teto `fimDoPeriodo` = o trial do Stripe. ⚠️ Com a primeira cobrança falhando, o teto vira `trial_end + 1 ciclo + 7 dias` (R-4, a decidir) | `STATUS_STRIPE.trialing` (`assinatura.ts:321`); `derivarEstadoAssinatura`, ramo `ativa` |
| Superfície pública | Não tocada | — |

## Verificação de premissas

| Premissa | Status | Evidência |
|---|---|---|
| `situacao` traz `estado` e `trialEndsAt` | ✅ a conferir na T1 | `EntitlementsService.situacao` → `situacaoDaLinha` (usada também pelo admin com `trialEndsAt`, `DetalharTenantService.ts:90`) |
| O Checkout aceita `subscription_data.trial_end` ≥ 48 h | ✅ | Documentação do Stripe (Checkout Session, `subscription_data.trial_end`: "at least 48 hours in the future") |
| `trialing` é tratado pelo espelho | ✅ | `STATUS_STRIPE.trialing = "ativa"`; `fimDoPeriodoDe` lê `current_period_end` do item, que no trial é o `trial_end` |
| O webhook promove a assinatura no `checkout.session.completed` mesmo em trial | ✅ | `doCheckout` busca a assinatura e converge para `daAssinatura`, sem olhar pagamento (`ProcessarEventoStripeService`) |
| O aviso de retorno some quando vira `ativa` | ✅ | `AssinaturaPage.tsx:236` (`trialing` ⇒ `ativa`) |

## Arquivos

- api: `src/core/subscriptions/services/CriarCheckoutSessionService.ts`, `src/core/subscriptions/cobranca.http.spec.ts`.
- painel: `src/lib/faixaAssinatura.ts` (+ `.spec.ts`), `src/components/FaixaAssinatura.tsx`,
  `src/pages/AssinaturaPage.tsx`, e `src/hooks/useAssinatura.ts` se o `diasAte` precisar ser exportado.

## Ordem

api (T1) → painel (T2, T3) → docs (T4).

## Riscos / rollback

Rollback é reverter o código, sem dado a migrar. As assinaturas já criadas em `trialing` seguem válidas no Stripe e
cobram na data. Riscos aceitos: R-1 a R-3 da spec.

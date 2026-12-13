# Tarefas — [0036] Plano dentro do teste

> Branch: `feat/0036-plano-dentro-do-teste`, a partir da `feat/0035-…`, porque as duas specs são da mesma fatia e a
> 0036 atualiza o roadmap que a 0035 já editou. Isso evita conflito no `roadmap.md` (memória "Numeração do roadmap
> entre branches"). O merge na `staging` fica na ordem 0035 → 0036.

## api

- [x] **T1**: `fimDoTesteNoCheckout` (pura, exportada) e `trial_end` na sessão. Aceite em `cobranca.http.spec.ts` e
  num teste da função: com `em_teste` a 5 dias, `trial_end` = `trialEndsAt` em segundos; com `em_teste` a 10 h,
  `trial_end` ≈ agora + 49 h; com `em_graca` (o teste venceu há 2 dias), sem `trial_end`; o `metadata` é igual ao
  de hoje. Invariante: isolamento (a data sai da nossa linha).

## painel

- [x] **T2**: `lib/faixaAssinatura.ts` + spec e `FaixaAssinatura.tsx` só renderizando. Aceite: os casos do critério
  5 da spec, com relógio fixo; typecheck, lint e testes do painel verdes.
- [x] **T3**: `AssinaturaPage.tsx`, com a linha da vitrine em teste e o "Assinatura recebida". Aceite: typecheck e
  build.

## docs

- [x] **T4**: roadmap (#35 ✅ com a spec; a linha 1b fechada) e o fecho da spec.

## Validação final (Definition of Done)

- [x] `pnpm typecheck` e lint (api, painel) sem erros novos
- [x] `pnpm --filter @aurea/api test` e `pnpm --filter @aurea/painel test` verdes
- [ ] Fluxo manual (Augusto): tenant em teste assina pelo checkout de teste ⇒ o Stripe mostra o trial até o fim do
  teste e a tela diz "Sua próxima cobrança é em {data}"; a faixa aparece com 7 dias ou menos de teste.

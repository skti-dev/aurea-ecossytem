# Tarefas — [0050] Devolução de cortesia pelo painel

Ordem: contracts → api → painel → docs. Cada tarefa tem critério de aceite e o ponteiro de invariante.

## contracts

> Valem os ajustes AJ-1 a AJ-11 do `plan.md` (validação de 2026-11-12) sobre o texto das tarefas.

- [x] **T1.** `MotivoReembolsoPagamento` + `cortesia`; `ItemPagamento.valorServicosCentavos` (AJ-6); `DevolverCortesiaInput` (`valorCentavos` int 1..teto, strict).
  Build do pacote. **Aceite:** `pnpm --filter @aurea/contracts build` e testes verdes; corpo com chave extra ⇒ erro.

## api

- [x] **T2.** Enum `MotivoReembolso` + `cortesia` e migration `20261112200000_0050_devolucao_cortesia` (`ALTER TYPE …
  ADD VALUE`), aplicada com `migrate deploy` (memória: `--skip-generate`, generate, sem derrubar o túnel).
  **Aceite:** `prisma validate`; `migrate diff` sem drift.
- [x] **T3.** `EscritorPagamentoReserva.devolverCortesia` (plano §3; resolver P3). [Inv. 1] **Aceite (spec do
  escritor):** casa só com reserva cancelada + sessão `paga` da mesma reserva e do mesmo tenant, sem contestação em
  consulta/aberta/perdida; grava motivo, valor, `reembolsoDevolveTarifa: false`, `reembolsoSolicitadoEm`; segunda
  chamada ⇒ `false`; `tenantId` vazio ⇒ lança antes do Prisma; sessão de outro tenant / outra reserva ⇒ `false`.
  `pagamentoWriters.gate` e `ocupacao.gate` verdes (resolver P10).
- [x] **T4.** `DevolverCortesiaService` (plano §4 + AJ-1, AJ-2, AJ-4). [Inv. 1] **Aceite (spec do serviço, fakes):** 404
  reserva inexistente ou de outro tenant; 409 sem pagamento; conferência no Stripe com o `acct_` da sessão:
  `amount_refunded > 0` ⇒ 409 `DEVOLUCAO_JA_FEITA_NO_STRIPE`, Stripe fora ⇒ 503, PI nulo ⇒ 409 — sem escrita; 409 `DEVOLUCAO_INDISPONIVEL` com reserva confirmada, sessão não paga, pagamento não pago, corrida
  perdida; 409 `REEMBOLSO_EM_CONTESTACAO` (consulta, aberta, perdida; e na corrida); 400 `DEVOLUCAO_ACIMA_DO_PRECO`
  com valor > `min(serviços, total)` e aceita o próprio teto; nenhum dos erros escreve nem chama o reembolso; sucesso
  chama o `ReembolsarSessaoService` com `TIMEOUT_REEMBOLSO_PAINEL_MS`, e um erro dele não vira erro da rota.
- [x] **T5.** Rota `POST /reservas/:reservaId/pagamento/devolver` com `ensurePapel("owner")`; `cobranca.gate` com a
  rota em `STRIPE_PRIVADAS`/`COBRANCA_PRIVADAS` e na checagem de `exigirPapel`. [Inv. 2] **Aceite (HTTP):** dono ⇒ 200
  com `PagamentoResumo` (`reembolso_em_andamento` ou `reembolsado_parcial`); staff ⇒ 403; assinatura vencida ⇒ 402;
  sem sessão ⇒ 401; `reservaId` inválido / corpo com chave extra / valor 0 ⇒ 400; nada escrito nos recusados.
- [x] **T5b.** `ListarPagamentosService` devolve `valorServicosCentavos` por item (AJ-6). **Aceite:** teste da lista.
- [x] **T6.** `paragrafosReembolso` com o ramo `cortesia` (com e sem resto retido); `ReembolsarSessaoService.spec` com
  uma sessão `cortesia` (amount = valor, `refund_application_fee: false`). **Aceite:** testes verdes; nenhum texto do
  cliente no e-mail.
- [x] **T7.** `pnpm --filter @aurea/api test`, `typecheck` e `lint` sem erro novo.

## painel

- [x] **T8.** `lib/dinheiro.ts` com `textoParaCentavos`/`reaisParaTexto` tirados de `lib/promocoes.ts` (que passa a
  importar). **Aceite:** specs de promoções e do novo arquivo verdes.
- [x] **T9.** `devolverCortesia` na api do painel, `useDevolverCortesia` (invalida pagamentos e reservas),
  `MOTIVO_REEMBOLSO.cortesia`, `podeDevolverCortesia`, `tetoCortesia`, textos de toast e de recusa. **Aceite:** spec de
  `pagamentoOnline` cobre visibilidade (dono/staff × situações) e os textos.
- [x] **T10.** `DevolverCortesiaModal` (irmão do sheet, Esc — AJ-7) + botão no rodapé do `ReservaDetalheSheet` e na
  `LinhaPagamento` da `PagamentosPage` (AJ-6); botão só sem contestação e com teto ≥ 1 (AJ-2, AJ-9); texto do parcial
  menor que o preço (AJ-8) (C1–C7, critérios 1–5). **Aceite:**
  typecheck/lint/build do painel; o teste funcional é do Augusto no browser.

## agendar

- [x] **T10b.** `textoPagamentoResumo` com "({restante} não foi devolvido)" quando o devolvido é menor que o preço
  (AJ-8). **Aceite:** spec de `lib/pagamento` com os dois casos; typecheck/build.

## docs

- [x] **T11.** Glossário, context-map, invariantes (§2), deploy.md, roadmap (#141 ▶; ✅ no fechamento), status da spec.

## Definition of Done

- Contracts, api e painel com typecheck/lint sem erro novo; `@aurea/api` test verde (incluindo gates).
- Fumaça manual (Augusto): reserva paga com cartão de teste, cancelar pelo link fora do prazo (prazo de 720 h), devolver
  R$ X pelo painel, ver "Devolvido", o refund parcial no Stripe de teste sem devolução da tarifa da plataforma e o
  e-mail.
- Merge em `staging` é do Augusto.

## Resultados (2026-11-12)

- contracts 606 testes; api 3.313 testes, **1 falha que já existia na `staging`** e não é desta spec
  (`reservasPainel.http.spec.ts` › "409 RESERVA_NAO_EDITAVEL ao reagendar item de reserva não confirmada" responde
  503 — reproduzida com a árvore limpa da `staging`); painel 458; agendar 254. Typecheck e lint sem erro novo; build do
  painel e do agendar ok.
- Migration aplicada no banco de dev (`20261112200000_0050_devolucao_cortesia`).
- Teste funcional do Augusto no browser: aprovado em 2026-11-13. Mergeada em `staging` em 2026-11-13.

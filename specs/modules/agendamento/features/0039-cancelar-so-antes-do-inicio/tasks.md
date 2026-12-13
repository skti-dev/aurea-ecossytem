# Tarefas — [0039] Cancelar só antes do início: reserva que já começou não pode ser cancelada

> T0: criar `fix/0039-cancelar-so-antes-do-inicio` a partir de `staging` (não existe `sprint-NN`). Os artefatos desta
> spec vão no primeiro commit. Commits Conventional Commits em PT-BR, um por tarefa.

## contracts (@aurea/contracts)
- [x] **T1** `jaComecou: z.boolean()` em `ReservaPainel` e `ReservaPublica`, com docblock; build. — aceite: typecheck
  do contracts; api/painel/agendar acusam onde falta o campo.

## api
- [x] **T2** `services/reservas/inicioDaReserva.ts` (`primeiroInicio`, `reservaJaComecou`, `erroReservaJaComecou`) +
  spec (sem itens, 1 ms antes, igual, carrinho fora de ordem). — aceite: verde.
- [x] **T3** Montadores com `jaComecou` (`montarReservaPainel` com `agora` opcional; `montarReservaPublica` pelo
  `opcoes.agora`); callers com `Relogio` passam o relógio. — aceite: typecheck; teste dos dois valores.
- [x] **T4** Recusa no `CancelarReservaPainelService` e no `CancelarReservaPorTokenService` (antes de pagamento e
  escrita; cancelada segue idempotente). — aceite: testes de serviço/HTTP do plano (409 sem escrita, sem reembolso, sem
  aviso, sem Stripe; 200 na cancelada; cancela 1 min antes; 404 e não 409 para token/id de outro tenant; no 409 nada de
  pagamento lido; `prazoHoras = 0` no limite; itens relativos a `Date.now()`) — invariante: isolamento (reserva já lida por tenant),
  entitlement (carve-out do token sem Stripe — `cobranca.gate.spec.ts` verde).

## painel
- [x] **T5** `ReservaDetalheSheet` (botão só com `!jaComecou`; no `409`, relê) e `ConflitosExpedienteSheet` (botão só
  com `!jaComecou`, linha "Já começou — reagende este atendimento ou fale com o cliente.", texto `vazio` trocado; no
  `409`, `onResolvido()`); fixture `mensagensWhatsApp.spec.ts`. — aceite: `pnpm --filter @aurea/painel
  test` e typecheck verdes.

## agendar
- [x] **T6** `clientePodeCancelar(…, jaComecou)`, `MENSAGEM_RESERVA_JA_COMECOU`, `ReservaTokenPage` (sem botão +
  mensagem), `useCancelarReserva` relê no `409`, `format.ts` (`RESERVA_JA_COMECOU`), `pagamento.spec.ts` e o gate `pagamento.gate.spec.ts:81`.
  — aceite: `pnpm --filter @aurea/agendar test` e typecheck verdes — invariante: superfície pública (só um 409 novo).

## docs
- [x] **T7** Roadmap: item novo do relato do Augusto (seção nova, numeração a partir do #215 — conferir branches
  abertas) já ✅ pela 0039; fecho da spec e `Status`. — aceite: numeração conferida.

## Validação final (Definition of Done)
- [x] `pnpm typecheck` e `pnpm lint` sem novos erros em api, painel, agendar e contracts
- [x] `pnpm --filter @aurea/api test`, `@aurea/painel test` e `@aurea/agendar test` verdes
- [x] Fluxo manual (Augusto): reserva de ontem e reserva em andamento sem botão de cancelar no painel e na página do
  token; reserva de amanhã cancela como antes

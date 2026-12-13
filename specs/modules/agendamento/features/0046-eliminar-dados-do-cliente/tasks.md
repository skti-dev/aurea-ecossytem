# Tarefas — [0046] Área de clientes — eliminar os dados de um cliente a pedido dele

> Primeira tarefa: criar a branch `feat/0046-eliminar-dados-do-cliente` a partir de `staging` (não existe `sprint-NN`).

## contracts (@aurea/contracts)
- [x] C1. `CONFIRMACAO_ELIMINAR_CLIENTE`, `EliminarClienteInput` (estrito), `MotivoBloqueioEliminacao`,
  `EliminacaoBloqueada`; `ReservaPainel.clienteRemovido` opcional — critério: testes (estrito, só `"ELIMINAR"`, chave
  inválida, motivo fora da lista) verdes; `pnpm --filter @aurea/contracts build`.

## api
- [x] A1. Schema + migration `*_0046_eliminacao_cliente` (coluna `anonimizadaEm`, tabela `agendamento_eliminacoes_cliente`,
  função própria e triggers append-only) — critério: `migrate deploy` no dev, `migrate diff` vazio, `prisma generate` —
  invariante: isolamento (`tenantId` + índice).
- [x] A2. `EscritorPagamentoReserva.anonimizarConsumidor(tx, { tenantId, pagamentoIds })` + teste — critério: `where`
  com `tenantId`, lista vazia não escreve, `tenantId` vazio lança; `pagamentoWriters.gate` verde — invariante: isolamento.
- [x] A3. `services/anotacoes/apagarAnotacoesDoCliente.ts` e `services/anotacoes/travaCliente.ts` (M2: `comTrava` com
  hash da chave); o `CriarAnotacaoClienteService` passa a tomar a trava — critério: `deleteMany` por `{ tenantId, chaveTipo,
  chaveValor }`, recusa `tenantId` vazio; teste de contenção ⇒ `409 CLIENTE_EM_ALTERACAO` — invariante: isolamento.
- [x] A4. `services/eliminacao/EliminarClienteService.ts` (D3 + D11: guarda de `tenantId`, ramo de e-mail explícito,
  `semObservacoes` no JSON cru, pendências com o `where` das Pendências, trava, timeout 15 s, itens dos holds do ramo
  do e-mail) + spec — critério: todos os casos da seção "Testes" do plano e do D11 — invariante: isolamento.
- [x] A5. Rota `POST /clientes/eliminar` com `ensurePapel("owner")`, 409 com `motivos`, 204 — critério:
  `eliminacao.http.spec.ts` (401, 403 sem ler, 400, 402, 409, 204, CSRF) — invariante: entitlement + superfície.
- [x] A6. `montarReservaPainel` com `clienteRemovido` (e os `select` que o alimentam); `nomeOuNulo` em `ListarPagamentosService` e
  `PendenciasPagamentoService`; fakes e fixtures com `anonimizadaEm: null`; teste de reembolso com e-mail `""` ⇒ `sem_destino`.
- [x] A7. Gates: `ocupacao.gate` (classe "anonimiza", G2e + fixtures), `anotacoes.gate` (lista + importadores + fixture),
  `trilhasAppendOnly.gate` (lista de entradas), `eliminacao.gate` novo (G3/G4/G5 do guard + fixtures) — critério: todos verdes e as fixtures
  reprovam o que devem — invariante: as três.
- [x] A8. `apps/api/CLAUDE.md` (quatro classes de escritor da agenda; o Escritor aceita `tx` em um método; a pasta
  `services/eliminacao/`).

## painel
- [x] P1. `eliminarCliente` em `lib/api/agendamento.ts`; `lib/eliminacaoCliente.ts` (+ spec: `confirmacaoValida`,
  `motivosDoErro`, `textoDoMotivo`).
- [x] P2. `useEliminarCliente` (`removeQueries` do detalhe e das anotações do cliente, depois invalida
  `["agendamento","reservas"]` e `["agendamento","anotacoes"]` — P-M3).
- [x] P3. `EliminarClienteModal.tsx` (C2, aviso do Stripe, campo digitado, motivos do 409, ações à direita; irmão do
  `BottomSheet`, sem fechar durante o envio — P-A1/P-M2).
- [x] P4. `ClienteDetalheSheet` com o botão só para o dono e `onEliminado`; `ClientesPage` só fecha (mantém a seleção para a animação);
  toast "Dados do cliente eliminados." — critério: C1, C10.
- [x] P5. "Cliente removido" no `ReservaDetalheSheet` e no evento da `AgendaPage` — C11; `||` no nome do pagamento
  (`PagamentosPage`, `pagamentoOnline.ts` — P-M5).

## agendar
- [x] Nada (conferido no plano, D10).

## Docs
- [x] D1. `specs/system/context-map.md`, `invariantes.md` (isolamento: a eliminação; a trilha append-only nova),
  `glossario.md` ("Eliminação dos dados do cliente", "Cliente removido"), `deploy.md` (migration 0046), `roadmap.md` (#155
  com a 4ª fatia), spec → `em implementação`.

## Validação final (Definition of Done)
- [x] `pnpm typecheck` e `pnpm lint` sem novos erros (contracts, api, painel)
- [x] `pnpm --filter @aurea/contracts test`, `pnpm --filter @aurea/api test`, `pnpm --filter @aurea/painel test` verdes
- [x] Teste no browser pelo Augusto (2026-11-11)

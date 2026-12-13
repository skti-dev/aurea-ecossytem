# Tarefas — [0034] Exclusão por intervalo na ocupação

> Branch `fix/0034-exclusao-por-intervalo-na-ocupacao`, criada da ponta da `fix/0033-travas-sob-salto-de-relogio`
> (a 0033 ainda não está em `staging`: a branch dela é `staging` + 8 commits). Mergear a 0033 antes desta.
> Rodada 2 — após `spec-critique` (NO-GO ⇒ CR1–CR10) e `invariantes-guard` (GO com ajustes ⇒ A1–A7). Reverificação:
> guard GO (R2-1..3 incorporados), crítico GO com ajustes (R2-1, R2-3 incorporados).

## contracts (@aurea/contracts)
- (nada)

## api
- [x] T0 branch criada a partir da ponta da 0033.
- [x] T1 Premissa P5 (visibilidade em RC) com o script descartável do scratchpad contra o PG do dev: A trava a chave e
  insere uma linha numa **tabela temporária** (`CREATE TEMP TABLE` não serve entre sessões — usar uma escrita em
  `agendamento_reserva_servicos` dentro de transação que termina em `ROLLBACK` não prova o commit). Decisão: **aceitar
  pela semântica do PG** (crítico: o commit é publicado antes de soltar as travas) e registrar nas notas; nenhuma escrita
  no banco do dev. P1–P4 já ✅ — aceite: nota em `notas-implementacao.md`.
- [x] T2 `services/reservas/ocupacao.ts` (`OcupacaoIndisponivel`, `OcupacaoEmDisputa`, `ItemOcupacao`,
  `TENTATIVAS_OCUPACAO`, `PAUSAS_OCUPACAO_MS`, `ocupacaoAtivaWhere`, `chaveDaOcupacao`, `garantirOcupacaoLivre`,
  `comTransacaoDeOcupacao`) + `ocupacao.spec.ts`:
  - chave determinística, int8 com sinal, diferente por tenant e por profissional;
  - cliente raiz (`$transaction` presente) ⇒ erro, sem nenhuma query (CA9); itens vazios ⇒ erro (R2-2);
  - travas deduplicadas e em ordem crescente de `bigint`, uma `$queryRaw` por chave; `ok: false` ⇒ `OcupacaoEmDisputa`
    sem releitura;
  - `where` da releitura exato (`tenantId`, `profissionalId`, `inicio < fim`, `fim > inicio`, `ignorar.itemId` /
    `ignorar.reservaId`, `reserva: ocupacaoAtivaWhere(agora)`); achou ⇒ `OcupacaoIndisponivel`;
  - `comTransacaoDeOcupacao`: `isolationLevel: ReadCommitted`; disputa ⇒ repete até 3, com o `dormir` injetado chamado
    entre tentativas (nunca dentro do corpo); 3ª disputa ⇒ `OcupacaoEmDisputa` e um aviso `[ocupacao:disputa-esgotada]` só com ids (R2-3); `OcupacaoIndisponivel` e outros erros
    não repetem
  — invariante: isolamento (tenant na chave e no `where`); superfície (fail-closed, sem espera).
- [x] T3 `bancoOcupacaoFake.ts`: `$transaction(fn, opts)` que registra o `isolationLevel`, entrega um cliente de
  transação **sem** `$transaction`, e implementa: `$queryRaw` do `pg_try_advisory_xact_lock` por mapa de donos (solto no
  fim da transação, com ou sem erro), `reserva.create` com `itens.create`, `reserva.updateMany`/`findFirst`,
  `reservaServico.findFirst|findMany|updateMany` aplicando o `where` do helper, e o que o Escritor usa
  (`sessaoPagamento`/`pagamentoReserva.updateMany`). Escritas visíveis aos outros só no "commit"; erro ⇒ descarta. Só literais de objeto (nenhuma chamada por ponto que
  os outros gates detectem — R2-3); `pagamentoWriters.gate` e `travas.gate` verdes com ele.
  Sanidade: duas transações na mesma chave — a 2ª recebe `ok: false` enquanto a 1ª está aberta — aceite: usado por T9.
- [x] T4 `CriarHoldService` (C1): `comTransacaoDeOcupacao { garantir; reserva.create }`; todo erro solta as NX;
  mapeamento `SLOT_INDISPONIVEL`/`SLOT_EM_HOLD`; outro erro propaga. Ajustar `hold.spec.ts`, `reservas.http.spec.ts`,
  `isolamento.spec.ts` e os demais achados por `grep -l "CriarHoldService\|reservas/hold" src/**/*.spec.ts` (mock com
  `$transaction` + `$queryRaw` + `reservaServico.findFirst`) — aceite: CA1, CA2, CA6 (C1) — invariante: superfície.
- [x] T5 `ReagendarItemService` (C2): injeta `"Relogio"` (e o `container.ts`, se o registro não for automático); troca
  a `comTrava("reagendar-horario")` por `comTransacaoDeOcupacao { garantir(ignorar item); updateMany({ id, tenantId,
  reservaId }) }` com `count 1`; mapeamento. `reagendarItem.spec.ts` (sai o aviso `[trava:reagendar-horario]`; entram
  conflito, disputa, `where` com `tenantId`) e `reservasPainel.http.spec.ts` — aceite: CA3, CA6 (C2), CA8 (A6) —
  invariante: isolamento.
- [x] T6 Pagamento (C3 + C4): `EscritorPagamentoReserva.confirmarPago`/`confirmarNoLocal` com `comTransacaoDeOcupacao`,
  lendo os itens com `{ tenantId, reservaId }` e chamando o helper com `ignorar: { reservaId }` como 1º passo; erros do
  helper propagam. `FinalizarPagamentoService`: passo 6 e E3 sem `comTrava`, com o mapeamento da spec D5
  (indisponível ⇒ devolve; disputa ⇒ `"conflito"`). `PagarNoLocalService`: indisponível ⇒ `HOLD_EXPIRADO`, disputa ⇒
  `RESERVA_EM_ALTERACAO` (R2-1). `travas.gate.spec.ts:81-90` sem o Finalizar, com comentário (CR3). Specs do Escritor, do Finalizar, do
  PagarNoLocal e `pagamento.http.spec.ts` — aceite: CA4, CA5 (pago no prazo e no local), CA6 (pagamento);
  `pagamentoWriters.gate`, `cobranca.gate` e `travas.gate` verdes — invariante: entitlement (exceção do E3 inalterada).
- [x] T7 C4 restante: `ConfirmarReservaService` (`comTransacaoDeOcupacao { garantir(ignorar reserva); updateMany }`,
  `agora` relido na transação; indisponível ⇒ `HOLD_EXPIRADO`, disputa ⇒ `RESERVA_EM_ALTERACAO`) e `IniciarPagamentoService`
  passo 9 (prolongar dentro do invólucro; indisponível ⇒ `devolverTudo` + `HOLD_EXPIRADO`; disputa ⇒ `devolverTudo` +
  `RESERVA_EM_ALTERACAO`). Specs dos dois — aceite: CA5 (confirmar, prolongar), CA11.
- [x] T8 `ReservasOcupadasPrisma` e `VerificarAgendamentosAfetadosService` com `ocupacaoAtivaWhere(agora)`; testes
  existentes verdes sem mudar asserção de `where` — aceite: predicado único.
- [x] T9 `ocupacao.corrida.spec.ts` (serviços reais + `bancoOcupacaoFake` + `HoldStoreMemoria`; motor fake que diz
  "livre" para tudo, simulando a leitura antiga; corpos intercalados com promessas controladas pelo teste):
  - CA1 10:00/60 × 10:30/30 em `Promise.allSettled` ⇒ 1 cria, 1 `SLOT_INDISPONIVEL`, NX do perdedor soltas;
  - CA2 reserva em X gravada e NX soltas; `CriarHold` em X ⇒ `SLOT_INDISPONIVEL`;
  - CA3 reagendar × `CriarHold`; reagendar × reagendar de outra reserva do mesmo profissional;
  - CA4 E3 × `CriarHold` nos dois ordenamentos;
  - CA5 H vencido + H2 gravado, depois confirmar / pagar no prazo / no local / prolongar H com o `agora` antigo ⇒ recusa
    e H intacto;
  - CA6 disputa nas 3 tentativas ⇒ 409/`"conflito"`, nada gravado; disputa só na 1ª ⇒ grava;
  - CA7 carrinhos (A,B) × (B,A) ⇒ terminam, um cria; profissionais diferentes não se bloqueiam;
  - CA8 mesmo `profissionalId` em dois tenants não conflita
  — aceite: verdes; e vermelhos com `garantirOcupacaoLivre` trocado por no-op (conferido uma vez à mão, anotado).
- [x] T10 `ocupacao.gate.spec.ts` G1, G2 (por método no Escritor), G2b, G3, G4 (spec D8, molde do `pagamentoWriters.gate`
  e do corte por método do `routes.gate`) — aceite: verde; G4 prova o
  detector; vermelho ao plantar à mão um `reservaServico.update` fora da lista (conferido uma vez, anotado) — CA10.
- [x] T11 Docs: `apps/api/CLAUDE.md` (regra "Ocupação (agendamento/0034)": escritor de `Reserva`/`ReservaServico` que
  ocupa passa por `comTransacaoDeOcupacao` + `garantirOcupacaoLivre`; gate), `invariantes.md` §3 (contenção ⇒ 409 ou
  "conflito", nunca overbooking — **só** com o C4 coberto, A3), `glossario.md` ("trava da ocupação"), `roadmap.md`
  (#165 ▶; conferir branches abertas; seção **AQ** a partir do #169: relógio do banco nas transições de hold e
  constraint de exclusão; rate-limit e teto do hold sem agrupar IPv6 por /64 (A2); devolver o contador de IP quando o
  hold cai na releitura), `notas-implementacao.md` nesta pasta.

## painel
- (nada)

## agendar
- (nada)

## Validação final (Definition of Done)
- [x] `pnpm --filter @aurea/api typecheck` e `lint` sem novos erros
- [x] `pnpm --filter @aurea/api test` verde
- [x] Fluxo manual (Augusto, no browser): dois serviços de durações diferentes do mesmo profissional, horários
  sobrepostos, em duas abas — o segundo recebe "Horário indisponível"; reservar, confirmar, pagar (no prazo e no local)
  e reagendar seguem funcionando

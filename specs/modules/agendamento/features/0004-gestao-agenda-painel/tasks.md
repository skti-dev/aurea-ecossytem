# Tarefas — [0004] Gestão da agenda no painel

> Primeira tarefa de cada app: trabalhar na branch `feat/agendamento-0004-gestao-agenda-painel`
> criada a partir da sprint atual. Ver correções de API real em `critique.md`/`plan.md`.

## contracts (@aurea/contracts)
- [ ] `ItemReservaPainel` + `ReservaPainel` (`consumidor` **nullable**; totais; **sem** `tenantId`) —
  critério: tipos inferidos exportados; `pnpm --filter @aurea/contracts build` verde.
- [ ] `ListarReservasPainelQuery` (`de`/`ate` **instante** datetime; `profissionalId?`;
  `status ⊂ {confirmada,cancelada}`, **nunca `hold`**) e `ReagendarItemInput` (`novoInicio`
  datetime) — critério: validam offset/uuid. Horários de reagendamento **reusam**
  `ConsultarSlotsQuery`/`ConsultarSlotsResponse` (de/ate = **data civil**).
- [ ] Erro `RESERVA_NAO_EDITAVEL` (409); reuso de `RESERVA_NOT_FOUND` (404), `SLOT_INDISPONIVEL`,
  `SLOT_EM_HOLD` — critério: strings alinhadas ao precedente do código.

## api
- [ ] Exclusão do próprio item na ocupação em **4 pontos**: `ContextoOcupados`, interface
  `ReservasOcupadasProvider.ocupados`, `ReservasOcupadasPrisma` (`id: { not }` no `where`) e
  `ReservasOcupadasNoOp` (ignora), + propagação em `CalcularSlotsService.execute` — critério: **sem**
  o param, saída idêntica à atual (teste de regressão); **com** ele, o item some da ocupação —
  invariante: isolamento (mantém `{ tenantId, profissionalId }`).
- [ ] `montarReservaPainel` — `ReservaPainel` com consumidor (nullable), **sem** `tenantId`/segredo;
  nomes de serviço/profissional por consulta filtrada por tenant — critério: nunca inclui
  `tenantId`/`segredoHold` — invariante: isolamento/exposição mínima.
- [ ] `ListarReservasPainelService` — `findMany({ tenantId, status?, itens:{ some: janela(instantes)+prof } })`
  ordenado por `inicio`; default `status=confirmada` — critério: só reservas com item na janela;
  filtro por profissional traz reservas com item daquele profissional — invariante: isolamento.
- [ ] `CancelarReservaPainelService` — `findFirst({ id, tenantId })` → 404 `RESERVA_NOT_FOUND` se
  nulo; `cancelada`+`expiraEm:null`; idempotente se já cancelada; sem Redis/notificação — critério:
  horários liberados; cross-tenant → 404 — invariante: isolamento.
- [ ] `ReagendarItemService` — reserva `confirmada` `{ id, tenantId }` + item `{ id, reservaId }`;
  `novoInicioMs` inline; `diaCivil = hojeNoFuso(novoInicio, tz)`; revalida via motor com
  `de=ate=diaCivil` + `excluirReservaServicoId=itemId` e confere slot **por ms exato**; trava Redis
  `tentarSegurar(chave, gerarTokenOpaco(), TTL)` (**3 args**); `update` do item;
  `liberar(chave, segredo)` (**2 args**) no `finally` — critério: slot ocupado → 409
  `SLOT_INDISPONIVEL`; lock tomado → 409 `SLOT_EM_HOLD`; reserva não `confirmada` → 409
  `RESERVA_NAO_EDITAVEL` — invariante: isolamento + superfície (trava atômica).
- [ ] Rotas privadas em `routes.ts` (dentro do router já autenticado/entitled): `GET /reservas`
  (query instantes), `POST /reservas/:id/cancelar`, `POST /reservas/:id/itens/:itemId/reagendar`,
  `GET /reservas/:id/itens/:itemId/horarios` (query **data civil**) — critério: todas sob
  `ensureAuthenticated → withTenant → ensureEntitlement("agendamento")`; services `@injectable`
  resolvidos por `container.resolve` (**sem** tocar `container.ts`) — invariante: entitlement.
- [ ] Testes (Vitest) das regras e das invariantes:
  - HTTP de rota: 401 sem login; 402 sem entitlement; 200 com; **cross-tenant → 404** (tenant A não
    vê/edita/cancela reserva de B) em `GET`/cancelar/reagendar.
  - `ListarReservasPainelService`: janela/filtros/`status` default; não vaza `tenantId`.
  - `ReagendarItemService`: exclusão-do-próprio-item (mover pouco **não** dá falso `SLOT_INDISPONIVEL`);
    conversão instante→dia civil (mover **através da meia-noite**); corrida painel×hold público no
    mesmo instante → **só um ganha** (o outro 409 `SLOT_EM_HOLD`); `RESERVA_NAO_EDITAVEL` em
    reserva cancelada/hold; `liberar` com segredo realmente libera a trava.
  - Regressão do motor: `excluirReservaServicoId` ausente ⇒ resultado idêntico ao atual.

## painel
- [ ] `lib/api/agendamento.ts`: `listarReservas`, `cancelarReserva`, `reagendarItem`,
  `horariosReagendar` (prefixo `/modules/agendamento`, `withCredentials`, **query via `{ params }`**
  do axios — primeiras chamadas com query string do painel) — critério: tipadas por `@aurea/contracts`.
- [ ] `hooks/useReservas.ts`: `useReservas(q)` (`queryKey` com **primitivas estáveis**
  `[de,ate,profissionalId,status]`) + `useReservaMutations()` (invalida a chave) — critério: toasts
  `sucesso/erro` no `onSuccess`/`onError`.
- [ ] `AgendaCalendario` (**componente novo** emprestando a fórmula `emMinutos/pct` do
  `PreviaCalendario`): visão **por dia** navegável, **profissional selecionado obrigatório** (default
  o primeiro), eixo de horas = **união(expediente do profissional no dia via `useDisponibilidade`,
  min/max dos atendimentos do dia)** — atendimento fora do expediente **aparece** (sem clipping);
  blocos = card neutro com `border-l-4 border-primaria-500` + texto escuro (contraste garantido sob
  white-label; só shades 50/100/400/500/600), clicáveis — critério: mostra atendimentos reais
  posicionados; dia vazio → estado vazio explicativo; clique abre detalhe.
- [ ] `AgendaPage` + rota `agendamento/agenda` em `routes.tsx` + item "Agenda" no menu
  (`AppLayout.tsx`, `grid-cols-5`→`grid-cols-6`) — critério: navegável logado; guarda de rota aplicada.
- [ ] `ReservaDetalheSheet` (BottomSheet `{ aberto, onFechar, titulo }`): dados do consumidor +
  itens; **Reagendar/Adiantar** (picker consumindo `horariosReagendar` do dia, **destacando horários
  anteriores** ao atual) e **Cancelar** (`useConfirm({ titulo, mensagem, perigo:true })`) — critério:
  ações chamam as mutations; erros via `mensagemErro`; PT-BR.

## agendar
- Nenhuma tarefa (superfície pública inalterada).

## Validação final (Definition of Done)
- [ ] `pnpm typecheck` e `pnpm lint` sem novos erros nos apps afetados (contracts/api/painel).
- [ ] `pnpm --filter @aurea/api test` verde (incl. os testes novos e os do motor sem regressão).
- [ ] Fluxo manual no painel: ver agenda do dia (com profissional selecionado), adiantar um cliente
  para um horário livre anterior, reagendar para outro dia, cancelar — todos refletindo no
  calendário (Augusto valida no browser).

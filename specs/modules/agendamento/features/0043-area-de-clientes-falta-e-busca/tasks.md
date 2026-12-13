# Tarefas — [0043] Área de clientes — falta e busca

> Branch `feat/0043-area-de-clientes-falta-e-busca`, a partir de `staging` (não existe `sprint-NN`).
> Depois do checkout: rebuildar `@aurea/contracts` e `@aurea/ui`.
> Ajustes da crítica (A1–A12) e do guard (G1–G5) incorporados.

## contracts (@aurea/contracts)
- [x] **T-C1.** `ReservaPainel.falta`, `ClienteResumo.faltas`, `MarcarFaltaInput`, `BuscarClientesInput`,
  `MIN_BUSCA_CLIENTES`/`MAX_BUSCA_CLIENTES` (plano, "Mudanças no contrato"); comentário do `ClienteResumo` ("realizada"
  = começou e não é falta — A12).
- [x] **T-C2.** `clientes.spec.ts`: atualizar as fixtures existentes (`RESUMO` com `faltas` — A6); busca aparada; 1
  caractere e 101 recusados; campo a mais recusado; `pagina` default 1; `MarcarFaltaInput` recusa não-booleano e campo
  a mais; `ClienteResumo` sem `faltas` recusado.
- [x] **T-C3.** Build do pacote.

## api
- [x] **T-A1.** `faltaEm` no `schema.prisma` + migration `0043_falta_na_reserva` (D1).
- [x] **T-A2.** `MarcarFaltaService` (D3): 404 por `{ id, tenantId }`; 409 não confirmada / não começou; escrita
  condicional; desfazer sem condição de horário; releitura + `ReservaPainel.parse(montarReservaPainel(...))` (A10); sem
  import do cancelar — invariante: isolamento.
- [x] **T-A3.** `montarReservaPainel` com `falta` pela régua D2 (`faltaEm instanceof Date` e `>=` o primeiro início — A1,
  A6). Regressão (G5): `montarReservaPublica` e "Minhas reservas" com `faltaEm` preenchido devolvem a mesma lista fechada
  de chaves de hoje (C12).
- [x] **T-A4.** `ReagendarItemService` limpa a falta na mesma transação, por `{ id: reservaId, tenantId }`, só quando o
  item gravou (D4).
- [x] **T-A5.** `consultaClientes`: `comFalta` com `faltaEm >= MIN(i.inicio)` no CTE, `faltas`, `realizadas`/`ultimaVisita`
  sem as faltas (D2); `filtroDaBusca` por `HAVING bool_or(...)` com `padroesDaBusca` puro, `ESCAPE '!'` e telefone só em
  termo "de telefone" (D5, A9); `mapearCliente` com `faltas`; `ListarClientesService` repassa `busca` — invariante:
  isolamento.
- [x] **T-A6.** Rotas `PUT /reservas/:reservaId/falta` e `POST /clientes/buscar` (D6), `no-store` na busca —
  invariante: entitlement (herdado do router).
- [x] **T-A7.** `falta.spec.ts`: marcar/desfazer em reserva de outro tenant ⇒ 404 sem escrita (G3); cancelada ⇒ 409;
  não começou ⇒ 409 sem escrita; o `where` da escrita leva `tenantId`, `status`, `faltaEm: null` e o `itens.some` por
  tenant; marcar de novo é idempotente; desfazer grava `null` com `tenantId`; resposta com `falta: true`/`false`.
  `montarReservaPainel`: cancelada com `faltaEm` ⇒ `false`; marca anterior ao início atual (reagendada) ⇒ `false`
  (A1); sem `faltaEm` na fixture ⇒ `false`. `reagendarItem.spec.ts`: acrescentar `reserva.updateMany` ao fake (A2);
  limpa a falta com `tenantId`; não limpa quando o item não gravou. Fixtures existentes de reserva com `faltaEm: null`
  onde a régua importa (A6).
- [x] **T-A8.** `falta.http.spec.ts`: 401; 402; 404 com tenant suspenso (G4); 400 (`falta` ausente/texto/campo a mais;
  `tenantId` no corpo — G2); 403 sem header próprio; 200 com o serviço recebendo o `tenantId` da sessão.
- [x] **T-A9.** `clientes.spec.ts`/`clientes.http.spec.ts`: fixtures de `LinhaCliente` com `faltas` (A6);
  `padroesDaBusca` (acento, maiúscula, `%`/`_`/`!` escapados, telefone só com termo "de telefone" e 3+ dígitos); o SQL
  com busca leva o `tenantId` e o termo como parâmetros (nunca no texto do SQL); sem busca o SQL não tem `HAVING`;
  `faltas` mapeado; `ACENTUADAS` e `SEM_ACENTO` do mesmo tamanho; HTTP da busca: 400 (1 caractere, 101, campo a mais),
  403 sem header, 200 com `no-store`, `tenantId` do usuário.
- [x] **T-A10.** Gates: `ocupacao.gate` com a classe `ANOTA`, o G2d (sem `reservaServico`, `data` literal só com
  `faltaEm`, fail-closed) + plantados no G4 e o cabeçalho com três classes (A7, A12); `clientes.gate` com a busca só no
  `HAVING`. Conferir o SQL novo no Postgres de dev, só leitura, olhando dois tenants e os termos `%` e `_a` (G1).
- [x] **T-A11.** Aplicar a migration no banco de dev (`migrate dev --skip-generate`) e `prisma generate` (memória do
  ambiente: só o processo filho da api).

## painel
- [x] **T-P1.** `lib/api/agendamento.ts`: `marcarFalta`, `buscarClientes`.
- [x] **T-P2.** `useReservaMutations().falta` com `onError` que invalida nos 409/404 (A5); `useClientes(pagina, busca)` com
  o `placeholderData` só da mesma busca (A3).
- [x] **T-P3.** `lib/clientes.ts`: selo `falta`, `resumoCliente` com faltas, `buscaEfetiva`; `lib/cancelamentoReserva.ts`:
  `comecouNoPainel` (A4) e `cancelavelNoPainel` por ele; specs dos dois.
- [x] **T-P4.** `ReservaDetalheSheet`: "Marcar falta"/"Desfazer falta" no rodapé, desabilitado ao gravar, e selo
  "Faltou" (C1–C3). Agenda (C4): `AtendimentoBloco.falta` (`AgendaCalendario.tsx`), mapeamento em `AgendaPage.tsx`,
  cartão esmaecido com "Falta" no lugar do "Pago", `title` por partes (A11).
- [x] **T-P5.** `ClientesPage` com o campo de busca (`maxLength`, 300 ms, termo e página 1 no mesmo callback, vazios só
  sem placeholder — C8, C9, A3, A11) e `ClienteDetalheSheet` com o contador (`grid-cols-2 sm:grid-cols-4`) e o selo
  âmbar (C6, C7).
- [x] **T-P6.** Fixtures de `ReservaPainel`/`ClienteResumo` nos specs do painel (`mensagensWhatsApp.spec.ts`,
  `clientes.spec.ts`).

## docs
- [x] **T-D1.** `context-map.md`, `invariantes.md`, `glossario.md` (Falta), `deploy.md`, `apps/api/CLAUDE.md` (lista do
  `ocupacao.gate`), roadmap (#155 com a 2ª fatia).

## Validação final (Definition of Done)
- [x] `pnpm typecheck` e lint sem novos erros em contracts, api e painel
- [x] `pnpm --filter @aurea/api test` (inclui `ocupacao.gate`, `cobranca.gate`, `clientes.gate`), `@aurea/contracts` e
  `@aurea/painel` test verdes
- [x] Fluxo manual no painel (Augusto) — testado em 2026-11-10; os três ajustes pedidos (falta na área de clientes,
  telefone formatado, o mesmo botão de WhatsApp) estão no `plan.md`

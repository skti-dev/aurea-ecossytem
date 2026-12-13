# Tarefas — [0047] Área de clientes — ações no detalhe, cliente a partir da agenda, exportar a lista e notas na lista

> Ajustes da `critique.md` (G1, A1–A7, G4, P1–P6) entram nas tarefas abaixo.
>
> Primeira tarefa: criar a branch `feat/0047-area-de-clientes-acoes-e-exportacao` a partir de `staging` (não existe
> `sprint-NN`).

## contracts (@aurea/contracts)
- [x] C1. `ClienteResumo.anotacoes`, `ExportarClientesInput` (estrito), `MAX_CLIENTES_EXPORTACAO`,
  `MAX_CLIENTES_BUSCA_ANOTACOES`, `COLUNAS_CSV_CLIENTES` — critério: teste (estrito recusa campo; `anotacoes` negativo
  recusado); `pnpm --filter @aurea/contracts build`.

## api
- [x] A1. `services/anotacoes/anotacoesDosClientes.ts` (`contarAnotacoes`, `chavesComAnotacao`, `chaveDoMapa`) — critério:
  `where` com `tenantId` nos dois; `tenantId` vazio lança antes de consultar; lista vazia não consulta; `take` 200 e
  `distinct` — invariante: isolamento.
- [x] A2. `consultaClientes.ts`: `chavesDaBusca` no `HAVING` (D3) e `mapearCliente(linha, tz, anotacoes)` — critério: os
  `OR … = ANY(…::text[])` só com listas não vazias, sempre depois do `bool_or(`; CTE intacto — invariante: isolamento.
- [x] A3. `ListarClientesService` (busca chama `chavesComAnotacao`; página conta notas) e `ConsultarClienteService`
  (conta notas) — critério: testes com o mock conferindo `tenantId` e as chaves passadas ao SQL.
- [x] A4. `ClienteDaReservaService` + rota `GET /reservas/:reservaId/cliente` (uuid, `no-store`) — critério: 404 único
  para inexistente/outro tenant/hold/anonimizada; `findFirst` com `{ id, tenantId }`; um `$queryRaw` — invariante:
  isolamento.
- [x] A5. `csvClientes.ts` (puro) + `ExportarClientesService` + `http/rateLimitExportacao.ts` + rota `POST
  /clientes/exportar` (`ensurePapel("owner")`, rate-limit, `{}` estrito, headers) — critério: BOM, `;`, aspas, prefixo
  anti-fórmula, datas no fuso, cabeçalho das colunas do contrato; log sem dado de pessoa — invariante: superfície.
- [x] A6. Testes HTTP (`clientes.http.spec.ts`): 401/402 nas duas rotas novas; exportar 403 para não-dono sem consultar,
  400 com campo no corpo, 403 sem o header próprio, headers da resposta, 429 na 11ª; cliente da reserva 400 sem uuid,
  404, `tenantId` do usuário no `where`.
- [x] A7. Gates: `clientes.gate` (lista da pasta, `= ANY(` com `::text[]`, `csvClientes` sem Prisma, quem importa
  anotações) e `anotacoes.gate` ((a) arquivo novo, (b) importadores novos, só `anotacoesDosClientes` a partir de
  `clientes/`, exportação não alcança anotações) — critério: verdes, com fixtures que reprovam.
- [x] A8. `apps/api/CLAUDE.md`: a exceção de importação das anotações passa a incluir a lista/detalhe/cliente da reserva
  (só `anotacoesDosClientes`).

## painel
- [x] P1. `lib/api/agendamento.ts` (`clienteDaReserva`, `exportarClientes`); `lib/exportarArquivo.ts` (+ spec:
  `nomeArquivoExportacao`, `csvComBom`) — sem `responseType: "blob"` (P1); `lib/clientes.ts` `rotuloAnotacoes` (+ spec); fixtures com `anotacoes`.
- [x] P2. Hooks `useClienteDaReserva` e `useExportarClientes` em `useClientes.ts`; as mutações de anotação invalidam
  também a lista de clientes (P4).
- [x] P3. `ClientesPage`: "Exportar lista" só para o dono (C6) e `rotuloAnotacoes` na linha (C9).
- [x] P4. `ReservaDetalheSheet` (`onVerCliente`, `mostrarAnotacoes`) e `AgendaPage` (abre o `ClienteDetalheSheet` como
  irmão) — critério: C4, C5.
- [x] P5. `ClienteDetalheSheet`: "Abrir" em cada reserva + `ReservaDetalheSheet` irmão, sem quadro de notas nem "Ver
  cliente" — critério: C1–C3; guarda do sheet vazio, reset ao fechar e Esc (P2, P3).

## docs
- [x] D1. `context-map.md` (área de clientes: ações, agenda → cliente, exportar, notas na lista/busca), `invariantes.md`
  (cliente da reserva, exportação, busca nas notas), `glossario.md` ("Exportar a lista de clientes"), `roadmap.md` (5ª
  fatia do #155; 6ª = juntar clientes).

## Definition of Done
- `pnpm --filter @aurea/contracts build`; `typecheck` + `lint` sem erro novo em api e painel; `pnpm --filter @aurea/api
  test` e `pnpm --filter @aurea/painel test` verdes.
- Fluxo manual no browser pelo Augusto (C1–C10).

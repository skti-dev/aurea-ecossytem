# Plano — [0047] Área de clientes — ações no detalhe, cliente a partir da agenda, exportar a lista e notas na lista

## Design técnico

### D1. Contrato

`packages/contracts/src/modules/agendamento/index.ts`, junto da área de clientes:

- `ClienteResumo` ganha `anotacoes: z.number().int().nonnegative()` (strict continua).
- `MAX_CLIENTES_EXPORTACAO = MAX_PAGINA_CLIENTES * ITENS_POR_PAGINA_CLIENTES` (10.000).
- `ExportarClientesInput = z.object({}).strict()`.
- `COLUNAS_CSV_CLIENTES = ["Nome","E-mail","Telefone","Realizadas","Próximas","Canceladas","Faltas","Última visita",
  "Próxima reserva"] as const`.
- `MAX_CLIENTES_BUSCA_ANOTACOES = 200`.

### D2. Notas na lista e na busca (api, `services/anotacoes/anotacoesDosClientes.ts`)

```ts
contarAnotacoes(prisma, tenantId, chaves: ChaveCliente[]): Promise<Map<string, number>>
  // tenantId vazio ⇒ throw; chaves vazias ⇒ Map vazio sem consultar
  // prisma.anotacaoCliente.groupBy({ by: ["chaveTipo","chaveValor"], where: { tenantId, OR: chaves.map(chaveParaColunas) }, _count: { _all: true } })
chavesComAnotacao(prisma, tenantId, termo): Promise<{ emails: string[]; telefones: string[] }>
  // prisma.anotacaoCliente.findMany({ where: { tenantId, texto: { contains: termo, mode: "insensitive" } },
  //   distinct: ["chaveTipo","chaveValor"], select: { chaveTipo, chaveValor }, take: MAX_CLIENTES_BUSCA_ANOTACOES })
chaveDoMapa(chave): string   // "email:<v>" | "telefone:<v>" — puro
```

`chaveParaColunas` já está em `consultaClientes.ts` (importar de lá: `services/anotacoes` já importa de `clientes`? —
verificar; se não, a função passa a ser importada; não cria ciclo porque `consultaClientes.ts` não importa anotações).

Preenchimento (D8 da spec): `mapearCliente(linha, tz, anotacoes)` ganha o terceiro parâmetro. `ListarClientesService`
mapeia a página, chama `contarAnotacoes` com as chaves dela (≤ 20) e monta. `ConsultarClienteService` idem com uma.
Na busca, `ListarClientesService` chama antes `chavesComAnotacao(tenantId, busca)` e passa o resultado ao SQL.

### D3. O `HAVING` estendido (`consultaClientes.ts`)

`Parametros` ganha `chavesDaBusca?: { emails: string[]; telefones: string[] }`. `filtroDaBusca(busca, chavesDaBusca)`:

```sql
HAVING bool_or( <nome> OR <email> <telefone> )
  OR email = ANY(${emails}::text[])
  OR (CASE WHEN email IS NULL THEN telefone END) = ANY(${telefones}::text[])
```

Os dois `OR` só entram quando a lista correspondente não é vazia (`Prisma.empty`). O fragmento continua começando por
`` Prisma.sql`HAVING bool_or( `` (o `clientes.gate` exige), continua depois do `GROUP BY` e antes do `ORDER BY`, e o CTE
não ganha nada. As chaves vêm do banco, do mesmo tenant, e só restringem grupos que já saíram do CTE preso ao tenant.

### D4. Cliente da reserva (`services/clientes/ClienteDaReservaService.ts`)

```ts
execute({ tenantId, reservaId }): Promise<ClienteResumo>
  reserva = prisma.reserva.findFirst({ where: { id: reservaId, tenantId }, select: { consumidorEmail, consumidorTelefone } })
  chave = reserva ? chaveDaReserva(reserva) : null
  if (!chave) 404 CLIENTE_NAO_ENCONTRADO
  [linha] = $queryRaw(consultaClientes({ tenantId, agora, chave, limite: 1, deslocamento: 0 }))
  if (!linha) 404 CLIENTE_NAO_ENCONTRADO      // hold, sem nome/telefone, anonimizada (campos nulos ⇒ chave null antes)
  anotacoes = contarAnotacoes(prisma, tenantId, [chave])
  return ClienteResumo.parse(mapearCliente(linha, tz, anotacoes))
```

Um `$queryRaw` (o gate permite um por serviço). A mensagem do `404` é a mesma para todo caso (sem oráculo).

### D5. Exportar (`ExportarClientesService.ts` + `csvClientes.ts`)

- `ExportarClientesService.execute({ tenantId, autorId })`: um `$queryRaw(consultaClientes({ tenantId, agora, limite:
  MAX_CLIENTES_EXPORTACAO, deslocamento: 0 }))`, `tz` do `ObterConfigService`, devolve `{ csv, nomeArquivo, quantidade }`.
  Log `logger.info({ tenantId, autorId, quantidade }, "agendamento.clientes.exportados")` — sem chave nem nome.
- `csvClientes.ts` (puro, sem Prisma):
  - `celulaCsv(valor: string | number | null)`: `null` ⇒ `""`; texto que começa com `= + - @ \t \r` ⇒ prefixo `'`;
    aspas dobradas; sempre entre aspas.
  - `dataCurta(instanteISO | null)`: `"AAAA-MM-DDTHH…±hh:mm"` (já no fuso, do `instanteISO`) ⇒ `"DD/MM/AAAA"`.
  - `montarCsvClientes(linhas: LinhaCliente[], tz)`: BOM (`String.fromCharCode(0xfeff)`, nunca um escape literal no
    fonte), cabeçalho `COLUNAS_CSV_CLIENTES`, uma linha por cliente, `;`, `\r\n`.
  - `nomeArquivoExportacao(agora, tz)`: `clientes-AAAA-MM-DD.csv` (data local do `instanteISO`).
- Rota: `agendamentoRoutes.post("/clientes/exportar", ensurePapel("owner"), rateLimitExportacao, handler)`. Handler:
  `ExportarClientesInput.parse(req.body)`, serviço, `Content-Type: text/csv; charset=utf-8`, `Content-Disposition:
  attachment; filename="…"`, `Cache-Control: no-store`, `res.send(csv)`.
- `http/rateLimitExportacao.ts`: molde do `rateLimitNome` — 1 h, `max: 10`, `skipFailedRequests`, chave `req.tenant?.id`,
  mensagem "Você exportou muitas vezes. Tente de novo mais tarde.", `RATE_LIMITED`.

### D6. Painel

- `lib/api/agendamento.ts`: `clienteDaReserva(reservaId)` → `GET /reservas/:id/cliente` (`ClienteResumo.parse`);
  `exportarClientes()` → `api.post("/modules/agendamento/clientes/exportar", {}, { responseType: "blob" })` devolvendo
  o `Blob`.
- `lib/exportarArquivo.ts`: `nomeArquivoExportacao(agora: Date)` (puro, testado: `clientes-AAAA-MM-DD.csv` na data do
  aparelho) e `baixarBlob(blob, nome)` (o `<a download>` + `revokeObjectURL`, precedente `apps/admin/.../PassoCodigos.tsx`).
- Erro com `responseType: "blob"`: o corpo de erro chega como `Blob`; `lib/exportarArquivo.ts` tem `erroDoBlob(e)` que lê o
  JSON do blob para o `mensagemErro` (403/429 com a mensagem do servidor) — testado.
- `lib/clientes.ts`: `rotuloAnotacoes(n)` → `null` | "1 anotação" | "N anotações" (com `plural`).
- `ClientesPage`: botão "Exportar lista" (dono; `outline sm`, à direita do título; "Exportando…" desabilitado), toast
  "Lista exportada." / `mensagemErro`. `LinhaCliente` mostra `rotuloAnotacoes`.
- `ReservaDetalheSheet`: props novas opcionais `onVerCliente?: (c: ClienteResumo) => void` e `mostrarAnotacoes?:
  boolean` (padrão `true`). O botão "Ver cliente" (ghost sm, ao lado do nome) só com `onVerCliente`, `reserva.consumidor`
  e sem `clienteRemovido`; chama `clienteDaReserva` (hook `useClienteDaReserva` como `useMutation`) e, no sucesso,
  `onVerCliente(resumo)`.
- `AgendaPage`: estado `clienteAberto: ClienteResumo | null` + `aberto`; `onVerCliente` fecha a reserva e abre o
  `ClienteDetalheSheet` (irmão do `ReservaDetalheSheet`); `onEliminado` fecha.
- `ClienteDetalheSheet`: estado `reservaAbertaId`; `LinhaReserva` ganha "Abrir"; um `ReservaDetalheSheet` IRMÃO
  (fora do `BottomSheet`), com `reserva = reservas.find(id)` (relida pela invalidação) e `mostrarAnotacoes={false}`,
  sem `onVerCliente`. Fechar o detalhe do cliente fecha também o da reserva.

### D7. Gates

- `clientes.gate`: lista fechada da pasta passa a incluir `ClienteDaReservaService.ts`, `ExportarClientesService.ts`,
  `csvClientes.ts`; a regra "um `$queryRaw` por serviço" vale para os novos; novo teste: o `HAVING` estendido usa
  `= ANY(` com parâmetro e `::text[]`, e `csvClientes.ts` não importa Prisma nem anotações. Novo teste: nenhum arquivo
  de `services/clientes/` importa `services/anotacoes/` além de `anotacoesDosClientes` (lista exata dos importadores).
- `anotacoes.gate`: (a) lista ganha `anotacoesDosClientes.ts`; (b) importadores passam a ser `routes.ts`,
  `EliminarClienteService.ts`, `ClienteDaReservaService.ts`, `ConsultarClienteService.ts`, `ListarClientesService.ts`;
  novo teste: os três de `services/clientes/` só importam `anotacoesDosClientes` (não os serviços de escrita);
  (c) sem mudança (o grafo cobre os novos importadores). Novo: `ExportarClientesService.ts`/`csvClientes.ts` NÃO
  alcançam `services/anotacoes` (P4 da 0045).
- `eliminacao.gate`: sem mudança (o literal `"/clientes/eliminar"` não se repete; o `use` não muda).

## Mudanças no contrato (@aurea/contracts)

D1. Consumidores de `ClienteResumo`: api (`mapearCliente`), painel (`ClientesPage`, `ClienteDetalheSheet`,
`lib/clientes.ts` e specs com fixtures). Fixtures de teste do painel e da api ganham `anotacoes`.

## Verificação das invariantes (evidências)

| Invariante | Como é garantida nesta feature | Evidência (arquivo:linha / decisão) |
|-----------|-------------------------------|-------------------------------------|
| Isolamento por tenant | Rotas novas no roteador privado; tenant só de `req.tenant!.id`. Cliente da reserva: `findFirst({ id, tenantId })` + chave tirada no servidor + SQL da 0042 (tenant em `r` e `i`, também no `ON`, antes do `GROUP BY`). Exportar: o mesmo SQL. Notas: `where: { tenantId, … }` em `groupBy`/`findMany`; as chaves achadas só restringem grupos do `HAVING`. | `routes.ts:124-128` (`use`); `consultaClientes.ts:122-130`; `clientes.gate.spec.ts:71-97`; D2–D5 |
| Entitlement | Herdado do `router.use(ensureAuthenticated, withTenant, ensureEntitlement("agendamento"))`; não é Premium. Teste HTTP 401/402 nas duas rotas novas. | `routes.ts:124-128` |
| Superfície pública endurecida | Não há superfície pública. Privado endurecido: exportar só dono (`ensurePapel` antes do parse), `POST` (CSRF core/0034), corpo `{}` estrito, rate-limit por tenant, CSV com prefixo anti-fórmula, sem notas/ids; cliente da reserva com uuid validado, `no-store`, resposta pelo contrato. Gates (c) provam que público/notificações/admin não alcançam as notas. | `ensurePapel.ts:26-43`; `exigeCabecalhoProprio.ts`; `rateLimitNome.ts` (molde); `anotacoes.gate.spec.ts:216-232` |

## Verificação de premissas

| Premissa | Status | Evidência |
|---|---|---|
| `ReservaDetalheSheet` é reutilizável fora da agenda (só props `reserva/aberto/onFechar`) | ✅ | `ReservaDetalheSheet.tsx:36-44` |
| `ClienteDetalhe.reservas` é `ReservaPainel` (o mesmo tipo do sheet) | ✅ | contracts `index.ts:1199-1206` |
| Cancelar/reagendar invalidam `["agendamento","reservas"]`, prefixo das chaves de clientes | ✅ | `useReservas.ts:45`; `useClientes.ts:10` |
| `BottomSheet` sem portal ⇒ sheet irmão, não filho | ✅ | `packages/ui/src/bottom-sheet.tsx:65-79`; `EliminarClienteModal.tsx:12-14` |
| `chaveDaReserva` existe no servidor | ✅ | `consultaClientes.ts:164-171` |
| `ensurePapel("owner")` e papel do usuário no painel (`user.role`) | ✅ | `ensurePapel.ts`; `ClienteDetalheSheet.tsx:61-63` |
| O `anotacoes.gate` não proíbe `groupBy`/`findMany` com `distinct` | ✅ (relatório do leitor; reconferir na implementação) | `anotacoes.gate.spec.ts:75-80` |
| `instanteISO(ms, tz)` devolve a data local nos 10 primeiros caracteres | ✅ | usado por `mapearCliente` (`consultaClientes.ts:198`) |
| Axios do painel manda o header próprio no `POST` com `responseType: "blob"` | ✅ (interceptor global) | `lib/api.ts:40-43` |
| `Content-Disposition` legível pelo painel em outra origem | ❌ o CORS (`shared/http/cors.ts`) não expõe headers. **Decisão:** o painel não lê o header; nomeia o arquivo ele mesmo (`clientes-<data do aparelho>.csv`, `nomeArquivoExportacao` puro no painel). A api manda o `Content-Disposition` mesmo assim (abrir a rota direto). Sem mexer no CORS. | `cors.ts:79` |

## Arquivos por app (criar/alterar)

### contracts
- `packages/contracts/src/modules/agendamento/index.ts` (D1).

### api
- `src/modules/agendamento/services/clientes/consultaClientes.ts` (D3, `mapearCliente` com `anotacoes`).
- `.../services/clientes/ListarClientesService.ts`, `ConsultarClienteService.ts` (D2).
- `.../services/clientes/ClienteDaReservaService.ts` (novo, D4).
- `.../services/clientes/ExportarClientesService.ts`, `csvClientes.ts` (novos, D5).
- `.../services/anotacoes/anotacoesDosClientes.ts` (novo, D2).
- `.../http/rateLimitExportacao.ts` (novo).
- `.../routes.ts` (duas rotas).
- Testes: `clientes.spec.ts`, `clientes.http.spec.ts`, `clientesAcoes.spec.ts` (novo: CSV puro, cliente da reserva,
  notas), `clientes.gate.spec.ts`, `anotacoes.gate.spec.ts`.

### painel
- `src/lib/api/agendamento.ts`, `src/lib/exportarArquivo.ts` (+ spec), `src/lib/clientes.ts` (+ spec).
- `src/hooks/useClientes.ts` (`useClienteDaReserva`, `useExportarClientes`).
- `src/pages/agendamento/ClientesPage.tsx`, `src/pages/agendamento/AgendaPage.tsx`.
- `src/components/ClienteDetalheSheet.tsx`, `src/components/ReservaDetalheSheet.tsx`.

### agendar
- nada.

### docs
- `specs/system/context-map.md`, `invariantes.md`, `glossario.md` ("Exportar a lista de clientes"), `roadmap.md`.

## Ordem de execução

contracts → api (anotacoesDosClientes → consultaClientes/serviços → cliente da reserva → exportação → rotas → testes e
gates) → painel (lib/hooks → ClientesPage → ReservaDetalheSheet/AgendaPage → ClienteDetalheSheet) → docs.

## Riscos / rollback

- Rollback simples: sem migration. O campo novo do `ClienteResumo` exige painel e api da mesma versão (deploy junto,
  como sempre).
- Riscos aceitos: R1–R7 da spec.

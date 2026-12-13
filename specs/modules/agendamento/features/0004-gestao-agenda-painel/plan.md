# Plano — [0004] Gestão da agenda no painel

> **Revisado após spec-critique + invariantes-guard.** Correções de API real incorporadas
> (nomes/assinaturas de `ocupados`/`HoldStore`, data civil no motor, fonte do expediente no
> painel, contraste dos blocos). Ver `critique.md` e `invariantes-guard.md`.

## Design técnico

Três capacidades sobre a entidade `Reserva`/`ReservaServico` (0003/0009), na **superfície
privada** já existente do módulo, reusando o motor (0002) e a trava Redis (0003).

### 1. Ver a agenda (leitura)
- **Service** `ListarReservasPainelService.execute({ tenantId, de, ate, profissionalId?, status? })`:
  `prisma.reserva.findMany` filtrando por `tenantId`, `status` (**default `confirmada`; a query só
  aceita `confirmada`/`cancelada`, nunca `hold`** — hold é transitório e teria consumidor nulo) e
  por **itens que intersectam** a janela:
  `itens: { some: { tenantId, inicio: { lt: ate }, fim: { gt: de }, ...(profissionalId ? { profissionalId } : {}) } }`,
  incluindo `itens` ordenados por `inicio`. **Aqui `de`/`ate` são instantes (`DateTime`)** —
  comparação de `Date` no banco. Serializa com `montarReservaPainel`.
- **`montarReservaPainel(reserva)`** (novo, ao lado de `montarReservaPublica`): devolve
  `ReservaPainel` com `id`, `status`, `consumidor` (nome/telefone/email) — **nullable** no contrato
  por segurança (colunas `consumidorNome/Telefone` são `String?`, `schema.prisma:236-237`), `itens[]`
  (`id`, `servico:{ id, nome, duracaoMin, valorCentavos }` snapshot + nome ao vivo,
  `profissional:{ id, nome }`, `inicio`, `fim`, `ordem`), totais. **Omite** `tenantId` e
  `segredoHold`/`expiraEm`. Nome de serviço/profissional resolvido por consulta filtrada por
  `tenantId` (itens não têm FK — mesmo padrão de `montarReservaPublica`).
- **Rota** `GET /reservas` → 200 `ReservaPainel[]`.

### 2. Cancelar (por id, tenant-scoped)
- **Service** `CancelarReservaPainelService.execute({ tenantId, reservaId })`:
  `findFirst({ where: { id: reservaId, tenantId } })` → 404 **`RESERVA_NOT_FOUND`** se nulo (alinhado
  ao precedente `CancelarReservaPorTokenService.ts:33`, que já usa esse código); se já `cancelada` →
  devolve a reserva (idempotente); senão `update` para `cancelada` + `expiraEm: null`. Libera os
  horários por consequência (a ocupação só conta `confirmada`/hold ativo —
  `ReservasOcupadasProvider.ts:62-66`). **Sem efeito colateral no Redis** (a trava do hold, se
  houvesse, expira por TTL) e **sem notificação** (0006). Espelha a mutação de
  `CancelarReservaPorTokenService.ts:36-43`, trocando `{ tenantId, token }` por `{ id, tenantId }`.
- **Rota** `POST /reservas/:reservaId/cancelar` → 200 `ReservaPainel`.

### 3. Reagendar / adiantar (por item, atômico)

**Correção do motor (data civil):** `CalcularSlotsService.execute` recebe `de`/`ate` como **data
civil `YYYY-MM-DD`** (`ConsultarSlotsQuery.DataISO` regex `^\d{4}-\d{2}-\d{2}$`, `contracts:188-209`;
o motor faz comparação lexical e `de.slice(0,4)` para feriados, `CalcularSlotsService.ts:99-108,168`).
**Nunca** passar o datetime `novoInicio` como `de`. Fluxo correto:

- **Exclusão do próprio item no motor (aditivo):** adicionar `excluirReservaServicoId?: string`
  em **quatro pontos** (o plano anterior citava só a impl):
  1. tipo `ContextoOcupados` (`ReservasOcupadasProvider.ts:6-11`);
  2. interface `ReservasOcupadasProvider.ocupados` (`:17-19`) — método real chama-se **`ocupados`**,
     não `reservasOcupadas`;
  3. impl `ReservasOcupadasPrisma.ocupados` — adiciona `id: { not: excluirReservaServicoId }` ao
     `where` quando presente (`:56-68`; o `select` não muda);
  4. `ReservasOcupadasNoOp.ocupados` — ignora o campo (`:26-30`);
  e propagar de `CalcularSlotsService.execute` (`:46-52`) → o `ctx` passado em `:133`. Default
  ausente ⇒ comportamento **idêntico** ao atual (garante 0002/0003/0009 sem regressão; coberto por
  teste).
- **Horários para reagendar:** `GET /reservas/:reservaId/itens/:itemId/horarios?de&ate` (**`de`/`ate`
  = data civil `YYYY-MM-DD`**) → carrega o item (`findFirst({ id: itemId, reservaId, tenantId })`,
  404 se nulo) e chama `CalcularSlotsService.execute({ tenantId, profissionalId: item.profissionalId,
  servicoId: item.servicoId, de, ate, excluirReservaServicoId: itemId })` → `ConsultarSlotsResponse`.
- **`ReagendarItemService.execute({ tenantId, reservaId, itemId, novoInicio })`:**
  1. `reserva = findFirst({ id: reservaId, tenantId, include: { itens: true } })`; 404
     `RESERVA_NOT_FOUND` se nulo. Se `status !== "confirmada"` → 409 `RESERVA_NAO_EDITAVEL`.
  2. `item` = o `ReservaServico` de `itemId` dentro da reserva; 404 se não pertence.
  3. `novoInicioMs = DateTime.fromISO(novoInicio).toMillis()` (canonização **inline**, como o hold em
     `CriarHoldService.ts:97-101`); `fim = novoInicio + item.duracaoMin` (snapshot preservado;
     serviço/profissional inalterados).
  4. **Revalida:** `tz` = fuso do tenant (`AgendamentoConfig.timezone`); `diaCivil =
     hojeNoFuso(new Date(novoInicioMs), tz)` (`motor/tempo.ts`); chama
     `CalcularSlotsService.execute({ tenantId, profissionalId: item.profissionalId,
     servicoId: item.servicoId, de: diaCivil, ate: diaCivil, excluirReservaServicoId: itemId })` e
     confere que **existe slot com `DateTime.fromISO(s.inicio).toMillis() === novoInicioMs`** no
     `dias.find(d => d.dia === diaCivil).slots` (padrão de `CriarHoldService.ts:154-157`). Não achou
     → 409 `SLOT_INDISPONIVEL`. (Se `fim` cruzar meia-noite, o slot vive no dia do **início**.)
  5. **Trava atômica:** `segredo = gerarTokenOpaco()` (`tokens.ts:7`);
     `chave = hold:${tenantId}:${item.profissionalId}:${novoInicioMs}`;
     `HoldStore.tentarSegurar(chave, segredo, TTL_CURTO_MS)` (**3 args** — `HoldStore.ts:10`,
     `SET ... PX NX`) → se falso, 409 `SLOT_EM_HOLD`.
  6. `try { update do item (inicio: novoInicio, fim) } finally { HoldStore.liberar(chave, segredo) }`
     (**2 args, compare-and-delete** — `HoldStore.ts:14`, só libera com o segredo dono).
  7. Devolve a reserva atualizada via `montarReservaPainel`.
- **Rota** `POST /reservas/:reservaId/itens/:itemId/reagendar` (`ReagendarItemInput`) → 200
  `ReservaPainel`.

### Painel

**Fonte das horas do eixo (achado crítico do painel):** `ReservaPainel[]` **não** carrega
expediente; o eixo de horas do calendário precisa das horas de abertura/fechamento do dia. Decisões:

- **Visão primária por profissional (obrigatória):** a tela exige um profissional selecionado
  (default: o primeiro). Assim o eixo de horas é **inequívoco** = expediente **efetivo daquele
  profissional** no dia. A visão "todos os profissionais em lanes" fica **fora da v1** (futuro).
- **Buscar o expediente:** reusar `useDisponibilidade(profissionalId)` (expediente efetivo, já
  resolve seguir-geral/específico — `useDisponibilidade.ts:21-67`; `agendamento.ts:56-84`) para
  desenhar a régua de horas do dia.
- **Régua = união(expediente do dia, min/max dos atendimentos do dia):** garante que um atendimento
  **fora do expediente** (ex.: reserva antiga após o tenant encolher o horário) **apareça** e não
  seja recortado (o `pct()` do `PreviaCalendario.tsx:71` não é clampado). Dia sem expediente e sem
  reserva → estado vazio explicativo (não calendário em branco quebrado).
- **`AgendaCalendario` é componente NOVO** que **empresta apenas a fórmula de geometria**
  (`emMinutos`/`rotuloHora`/`pct`, `PreviaCalendario.tsx:9-13,71`) — não é uma "derivação" barata: o
  `PreviaCalendario` é visão de **semana** e desenha **faixas de expediente**, não eventos clicáveis.
  Blocos de atendimento são clicáveis e abrem o detalhe.
- **Estilo do bloco (contraste sob white-label):** o bloco de reserva é um **card neutro** (fundo
  claro fixo, ex.: branco/`bg-white`, texto escuro) com **acento colorido** `border-l-4
  border-primaria-500` — legível sob **qualquer** cor de tenant e **distinto** da faixa de expediente
  (que usa `bg-primaria-100`). **Não** usar preenchimento `primaria-500` com texto por cima
  (a rampa é derivada de cor arbitrária, sem garantia WCAG). Usar só os shades existentes
  (**50/100/400/500/600**; não há 200/300/700/800/900 — `preset.js:23-29`).

- **Rota/menu:** `AppLayout.tsx:11-17` ganha `{ to: "/agendamento/agenda", label: "Agenda",
  icone: CalendarDays }`; `AppLayout.tsx:80` `grid-cols-5` → `grid-cols-6` (5 abas hoje; desktop é
  `flex`, absorve sem mudança); `routes.tsx` ganha `<Route path="agendamento/agenda"
  element={<AgendaPage />} />`.
- **Dados:** `lib/api/agendamento.ts` ganha `listarReservas(q)`, `cancelarReserva(id)`,
  `reagendarItem(reservaId, itemId, body)`, `horariosReagendar(reservaId, itemId, q)`. **Nota:** são
  as **primeiras** chamadas com **query string** do painel (nenhuma função atual usa `?query`); usar
  `api.get(url, { params: q })` do axios (cliente já pronto, `lib/api.ts:7-10`). Hook `useReservas(q)`
  (`queryKey: ["agendamento","reservas", de, ate, profissionalId, status]` — chaves **primitivas
  estáveis**, não objeto derivado a cada render) + `useReservaMutations()` (invalida a chave no
  `onSuccess`), no espírito de `useServicos.ts:10-33` (ciente de que `useServicos` não é
  parametrizado — o padrão de queryKey parametrizada vem de `useDisponibilidade.ts`).
- **Detalhe/ações:** `BottomSheet` (`{ aberto, onFechar, titulo, children, rodape? }`) com dados do
  consumidor + itens; botão **Reagendar/Adiantar** abre picker de horários (consome
  `horariosReagendar` do dia; lista os livres, **destaca os anteriores ao atual** para "adiantar");
  **Cancelar** via `useConfirm({ titulo, mensagem, perigo: true })` (**`titulo` obrigatório** —
  `ConfirmContext.tsx:12-21`). Feedback por `useToast` (`sucesso/erro/info`, PT-BR —
  `ToastContext.tsx:19-23`), erros por `mensagemErro`. PT-BR.

## Mudanças no contrato (@aurea/contracts)
Em `packages/contracts/src/modules/agendamento/index.ts` (após os DTOs públicos existentes):

```ts
// Visão do assinante (painel) — inclui consumidor; nunca expõe tenantId.
export const ItemReservaPainel = z.object({
  id: z.string().uuid(),
  servico: z.object({ id: z.string().uuid(), nome: z.string(), duracaoMin: z.number().int(), valorCentavos: z.number().int() }),
  profissional: z.object({ id: z.string().uuid(), nome: z.string() }),
  inicio: z.string().datetime({ offset: true }),
  fim: z.string().datetime({ offset: true }),
  ordem: z.number().int(),
});
export const ReservaPainel = z.object({
  id: z.string().uuid(),
  status: StatusReserva,
  // nullable: colunas consumidor* são String? no banco (hold sem consumidor).
  consumidor: z.object({ nome: z.string(), telefone: z.string(), email: z.string().nullable() }).nullable(),
  itens: z.array(ItemReservaPainel),
  duracaoTotalMin: z.number().int(),
  valorTotalCentavos: z.number().int(),
});
// Listagem: de/ate são INSTANTES (comparação de Date no banco).
export const ListarReservasPainelQuery = z.object({
  de: z.string().datetime({ offset: true }),
  ate: z.string().datetime({ offset: true }),
  profissionalId: z.string().uuid().optional(),
  status: z.enum(["confirmada", "cancelada"]).optional(), // nunca "hold"
});
export const ReagendarItemInput = z.object({
  novoInicio: z.string().datetime({ offset: true }),
});
// Horários de reagendamento reusam ConsultarSlotsQuery (de/ate = DATA CIVIL YYYY-MM-DD) +
// ConsultarSlotsResponse (0002). NÃO confundir com a listagem acima.
```
Erros: novo `RESERVA_NAO_EDITAVEL` (409). Reuso de `RESERVA_NOT_FOUND` (404, precedente),
`SLOT_INDISPONIVEL`/`SLOT_EM_HOLD` (409).

## Verificação das invariantes (evidências)
| Invariante | Como é garantida nesta feature | Evidência (arquivo:linha / decisão) |
|-----------|-------------------------------|-------------------------------------|
| Isolamento por tenant | Rotas privadas; tenant de `req.tenant!.id` (auth via `withTenant` com `req.user`). Todo `findMany`/`findFirst`/`update` de reserva/item filtra `{ tenantId }`; ações por `findFirst({ id, tenantId })` e item por `{ id, reservaId, tenantId }`. `excluirReservaServicoId` atua **dentro** do `where` já preso a `{ tenantId, profissionalId }` → sem efeito cross-tenant. Nunca `token`. Cross-tenant → 404. | `withTenant.ts:18-20`; `routes.ts:73-77`; `ReservasOcupadasProvider.ts:56-68`; `CalcularSlotsService.ts:53-68` |
| Entitlement | Todas as rotas novas montadas **dentro** do router privado já sob `ensureEntitlement("agendamento")`. Nenhuma rota fora da cadeia. | `routes.ts:73-77`; `ensureEntitlement.ts:10-25` |
| Superfície pública endurecida | N/A direto (nenhuma rota `public/*` nova; todas exigem login). Ainda: zod forte em toda entrada; exposição só do próprio tenant (`montarReservaPainel` sem `tenantId`); reagendamento usa a **mesma trava Redis** `SET NX` (com `segredo`) do público → corrida painel×público fail-closed. | `HoldStore.ts:8-20`; `CriarHoldService.ts:120,154-178` |

## Verificação de premissas
| Premissa | Precisa existir | Status | Evidência |
|---------|-----------------|--------|-----------|
| Router privado já autentica + entitla | cadeia `ensureAuthenticated → withTenant → ensureEntitlement` | ✅ | `routes.ts:73-77` |
| Motor reusável (data civil!) | `CalcularSlotsService.execute({tenantId,profissionalId,servicoId,de,ate})` com `de/ate=YYYY-MM-DD` | ✅ (converter novoInicio→dia civil) | `CalcularSlotsService.ts:46-52,99-108`; `contracts:188-209` |
| Ocupação filtrável e excluível | `ReservasOcupadasProvider.ocupados` por `{tenantId,profissionalId,janela}` | ✅ (add exclusão em 4 pontos) | `ReservasOcupadasProvider.ts:6-19,49-68` |
| Trava atômica (3 args + segredo) | `tentarSegurar(chave,segredo,ttlMs)`/`liberar(chave,segredo)`; `gerarTokenOpaco()` | ✅ | `HoldStore.ts:8-20`; `tokens.ts:7`; `CriarHoldService.ts:120` |
| Reserva multi-item com snapshot | `ReservaServico` tem `inicio/fim/duracaoMin/profissionalId` | ✅ | `schema.prisma:255-273` |
| Índice p/ agenda por prof/dia | `@@index([tenantId, profissionalId, inicio])` | ✅ | `schema.prisma:270` |
| Cancelar mutação de referência | `CancelarReservaPorTokenService` (por token → adaptar p/ id) | ✅ | `CancelarReservaPorTokenService.ts:33,36-43` |
| Services auto-resolvidos (sem registro) | classes `@injectable` resolvidas por `container.resolve` direto | ✅ (sem tocar `container.ts`) | `routes.ts:81-83,189-191`; `container.ts` (só string-tokens) |
| Serialização privada distinta | `montarReservaPublica` esconde consumidor → precisa `montarReservaPainel` | ✅ (novo) | `montarReservaPublica.ts:17-72` |
| **Fonte do expediente p/ o eixo de horas** | expediente efetivo do profissional no dia | ✅ (via `useDisponibilidade`) | `useDisponibilidade.ts:21-67`; `agendamento.ts:56-84` |
| Geometria do calendário | fórmula `emMinutos/rotuloHora/pct` (semana, não dia) | ✅ (emprestar fórmula; componente novo) | `PreviaCalendario.tsx:9-13,71` |
| UI: Toast/Confirm/BottomSheet | `useToast(sucesso/erro/info)`, `useConfirm({titulo,perigo})`, `BottomSheet` | ✅ | `ToastContext.tsx:19-23`; `ConfirmContext.tsx:12-21,82-88`; `BottomSheet.tsx:9-25` |

Nenhuma premissa ❌. Todas as mudanças em código existente são **aditivas com default no-op**
(`excluirReservaServicoId`) — não quebram 0002/0003/0009.

## Arquivos por app (criar/alterar)
### contracts
- `packages/contracts/src/modules/agendamento/index.ts` — `ItemReservaPainel`, `ReservaPainel`
  (consumidor nullable), `ListarReservasPainelQuery` (status ⊂ {confirmada,cancelada}),
  `ReagendarItemInput`, tipos inferidos, erro `RESERVA_NAO_EDITAVEL`.

### api
- `.../services/reservas/ListarReservasPainelService.ts` (novo)
- `.../services/reservas/CancelarReservaPainelService.ts` (novo)
- `.../services/reservas/ReagendarItemService.ts` (novo)
- `.../services/reservas/montarReservaPainel.ts` (novo)
- `.../services/slots/ReservasOcupadasProvider.ts` (alterar: `ContextoOcupados` + interface +
  `ReservasOcupadasPrisma` + `ReservasOcupadasNoOp` — campo opcional `excluirReservaServicoId`)
- `.../services/slots/CalcularSlotsService.ts` (alterar: aceitar e propagar `excluirReservaServicoId`)
- `apps/api/src/modules/agendamento/routes.ts` (alterar: 4 rotas privadas novas)
- **Sem** `container.ts` (services `@injectable` são auto-resolvidos; o arquivo é `src/container.ts`
  e só registra string-tokens).
- Testes: `.../__tests__/reservasPainel.http.spec.ts`, `reagendarItem.spec.ts`,
  `listarReservasPainel.spec.ts` (+ teste de regressão do motor com/sem exclusão).

### painel
- `apps/painel/src/pages/agendamento/AgendaPage.tsx` (novo)
- `apps/painel/src/components/AgendaCalendario.tsx` (novo — empresta a fórmula do `PreviaCalendario`)
- `apps/painel/src/components/ReservaDetalheSheet.tsx` (novo) + picker de horários
- `apps/painel/src/lib/api/agendamento.ts` (alterar: funções de reservas, com `{ params }`)
- `apps/painel/src/hooks/useReservas.ts` (novo)
- `apps/painel/src/routes.tsx` (alterar: rota Agenda)
- `apps/painel/src/components/AppLayout.tsx` (alterar: menu + `grid-cols-6`)
- (reuso) `apps/painel/src/hooks/useDisponibilidade.ts` — expediente do profissional p/ o eixo.

### agendar
- Nenhum.

## Ordem de execução
contracts → api (contrato consumido: exclusão no motor + services + rotas + testes) →
painel (dados + expediente + calendário + ações). Sem migration.

## Riscos / rollback
- **Regressão no motor pela exclusão:** parâmetro opcional default no-op; teste prova que **sem** o
  parâmetro o resultado é idêntico e **com** ele o item se libera. Rollback = remover o parâmetro
  dos 4 pontos.
- **Data civil vs instante:** revalidação e horários convertem `novoInicio`→dia civil no fuso antes
  de chamar o motor; a listagem usa instantes. Confusão dos dois quebra o motor (achado do crítico) —
  coberto por teste de reagendamento que move dentro e através da meia-noite.
- **Corrida no reagendamento:** trava Redis com `segredo` (3 args), `liberar` compare-and-delete no
  `finally`; teste de concorrência painel×hold público garante "só um ganha".
- **Eixo de horas sem expediente:** régua = união(expediente, atendimentos do dia); dia vazio →
  estado vazio. Sem isso, calendário em branco / "adiantar" impossível (achado do crítico).
- **Adição pura:** sem migration, sem alterar contrato público, sem tocar `agendar`. Rollback =
  reverter arquivos novos + o parâmetro opcional.

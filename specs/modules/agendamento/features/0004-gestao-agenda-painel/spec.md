# [0004] Gestão da agenda no painel — ver, reagendar/adiantar e cancelar reservas

- Status: concluída
- Tipo: feature
- Eixo: module:agendamento
- Apps afetados: [x] api  [x] painel  [ ] agendar  [x] contracts  [ ] ui

## Problema / motivação

O ciclo do agendamento já fecha do lado do **consumidor-final**: a 0003 entregou o fluxo
público (hold Redis → confirmar → token self-service) e a 0009 transformou a reserva em
**carrinho** (`Reserva` pai + N `ReservaServico`, cada item com profissional/`inicio`/`fim`
próprios). Mas o **assinante** — dono do estabelecimento — **ainda não enxerga nada disso no
painel**. Confirmado no mapa do código:

- Não existe **nenhuma rota privada** que liste reservas: `routes.ts` (privado) não importa
  nenhum service de `services/reservas/`; a entidade só é tocada pela superfície pública
  (`publicRoutes.ts`).
- A única "agenda" do painel hoje é o `GET /slots` (horários **livres**, prévia da 0001) e o
  `PreviaCalendario` que desenha **faixas de expediente**, não atendimentos marcados.
- Cancelar só existe **por token** (`CancelarReservaPorTokenService`, público). Não há cancelar
  por `id` na visão do tenant, nem reagendar em lugar nenhum (nem público nem privado).

Ou seja: o estabelecimento recebe reservas e **não tem como ver quem vem hoje, remarcar um
cliente para outro horário, adiantá-lo para um buraco livre mais cedo, ou cancelar** — tudo
que um recepcionista faz no balcão. Esta feature entrega a **gestão da agenda na superfície
privada**: um **calendário de atendimentos** navegável, e as ações **reagendar/adiantar** e
**cancelar**, respeitando as 3 invariantes e **sem abrir brecha de overbooking** contra o
fluxo público concorrente.

Notificar o consumidor sobre cancelamento/remarcação (WhatsApp/e-mail) é a **0006** — aqui só o
**estado** muda. Criar reserva manual (walk-in/telefone) fica **fora** (ver Escopo/Riscos).

## Resultado esperado (critérios de aceite)

Dado um assinante **autenticado** cujo tenant tem assinatura `ativa`/`trial` de `agendamento`:

### Ver a agenda (leitura privada — greenfield)
- **Listagem por período:** `GET /modules/agendamento/reservas?de&ate&profissionalId?&status?`
  devolve as reservas do **próprio tenant** (`req.tenant!.id`, nunca de param/header) que têm
  **ao menos um item** no intervalo `[de, ate)`, cada uma com seus **itens**
  (`servico`, `profissional`, `inicio`, `fim`, `ordem`, snapshot de duração/valor) e os **dados
  do consumidor** (nome, telefone, e-mail) — porque a superfície é privada e é dado do próprio
  estabelecimento. Filtro opcional por `profissionalId` (traz reservas com item daquele
  profissional) e por `status` (**default: só `confirmada`; a query aceita apenas
  `confirmada`/`cancelada`, nunca `hold`** — hold é transitório e teria consumidor nulo).
- **Exposição correta ao papel:** a serialização do painel (`montarReservaPainel`) **inclui o
  consumidor sempre** e **nunca** vaza `tenantId` nem `segredoHold`. É **distinta** da
  `montarReservaPublica` (que esconde o consumidor até confirmar).
- **Calendário no painel:** tela **Agenda** com visão **por dia navegável** (hoje destacado),
  **profissional selecionado** (a visão é por profissional — o eixo de horas do dia vem do
  **expediente efetivo daquele profissional**, buscado à parte; "todos em lanes" fica fora da v1),
  atendimentos posicionados numa timeline cujo eixo é a **união(expediente do dia, min/max dos
  atendimentos)** — para que reserva **fora do expediente** apareça sem ser recortada. Cada bloco é
  clicável e abre o **detalhe** da reserva (cliente, serviço(s), horário, valor) com as ações. O
  bloco é legível sob **qualquer** cor de tenant (card neutro + acento `primaria-*`, não texto sobre
  preenchimento colorido).

### Cancelar (por `id`, escopado ao tenant)
- **Cancelar reserva:** `POST /modules/agendamento/reservas/:reservaId/cancelar` busca
  `findFirst({ id, tenantId })`, vira status **`cancelada`** (+ `expiraEm = null`), **libera
  todos os horários** dos itens (a ocupação deixa de contá-los). **Idempotente-ish**: cancelar
  já cancelada não erra de forma destrutiva. Reserva de **outro tenant** → 404 (nunca vaza).
- **v1 = cancelar a reserva inteira** (todos os itens do carrinho), espelhando a semântica do
  cancelamento público. Cancelar **um item** só de um carrinho fica como decisão do gate
  (proposta: fora da v1 — ver Riscos).

### Reagendar / adiantar (por item, sem overbooking)
- **Reagendar um atendimento:** `POST /modules/agendamento/reservas/:reservaId/itens/:itemId/reagendar
  { novoInicio }` move **um** `ReservaServico` para outro instante do **mesmo profissional e
  mesmo serviço** (duração snapshot preservada; `fim = novoInicio + duracaoMin`). "**Adiantar**"
  é o mesmo endpoint — a UI só oferece horários livres **anteriores** ao atual no mesmo dia.
- **Só para slot válido e livre (reusa o motor):** o servidor **revalida** que `novoInicio` é um
  slot **livre agora** via `CalcularSlotsService` (respeita expediente, bloqueios, antecedência e
  ocupação) — **excluindo o próprio item** da ocupação (senão o item colidiria consigo mesmo ao
  mover-se pouco). Slot inválido/ocupado → **409 `SLOT_INDISPONIVEL`**.
- **Atômico contra o público (anti-overbooking):** antes de gravar, o serviço **trava o novo
  slot no Redis** (`HoldStore`, mesma chave `hold:{tenantId}:{profissionalId}:{instanteMs}` do
  fluxo público), reconfere, muta `inicio/fim` do item e **libera** a trava. Um `hold` público
  simultâneo no mesmo instante → **409 `SLOT_EM_HOLD`** (nunca dois donos do mesmo horário).
- **Horários para escolher:** `GET /modules/agendamento/reservas/:reservaId/itens/:itemId/horarios?de&ate`
  devolve os slots livres para reagendar aquele item (reusa `CalcularSlotsService` **excluindo o
  próprio item**), para a UI mostrar as opções (incl. as anteriores, para "adiantar").
- **Só reserva ativa:** reagendar/adiantar exige status `confirmada`; reserva `cancelada`/`hold`
  → 409 `RESERVA_NAO_EDITAVEL`. Trocar de **profissional** ou de **serviço** no reagendamento
  fica **fora da v1** (ver Riscos).

### Invariantes (todas — ver §Invariantes)
- **Isolamento:** superfície **privada**; tenant vem do **usuário autenticado**
  (`req.tenant!.id` via `withTenant` após `ensureAuthenticated`), nunca de param/header. **Toda**
  query de reserva/item/ocupação filtra por `tenantId`; ações por `findFirst({ id, tenantId })`.
  Cross-tenant → 404. **Nunca** usa `token` no painel.
- **Entitlement:** as rotas entram no **router privado existente**, já sob
  `ensureAuthenticated → withTenant → ensureEntitlement("agendamento")` (`routes.ts:73-77`). Sem
  assinatura ativa/trial → 402 antes do handler.
- **Superfície:** **privada** (não é `public/*`) — sem exposição anônima. Ainda assim: validação
  forte com zod em toda entrada, exposição só de dados **do próprio tenant**, e a mesma trava
  atômica Redis do público protege o reagendamento contra corrida.

## Escopo

- **Dentro:**
  - **contracts:** visão-assinante `ReservaPainel` + `ItemReservaPainel` (inclui consumidor,
    sem `tenantId`/segredo); `ListarReservasPainelQuery` (`de`, `ate`, `profissionalId?`,
    `status?`); `ReagendarItemInput` (`novoInicio`); reuso de `Slot`/`ConsultarSlotsResponse`
    (0002) para os horários de reagendamento; códigos de erro tipados
    (`RESERVA_NAO_EDITAVEL`, reuso de `SLOT_INDISPONIVEL`/`SLOT_EM_HOLD`).
  - **api:**
    - `ListarReservasPainelService` (findMany por janela + filtros, `{ tenantId }`),
      `CancelarReservaPainelService` (cancelar por `id`+tenant), `ReagendarItemService` (revalida
      via motor **excluindo o item** + trava Redis + muta item), e o helper de horários para
      reagendar.
    - **Exclusão do próprio item na ocupação:** parâmetro opcional `excluirReservaServicoId` em
      `CalcularSlotsService`/`ReservasOcupadasProvider` (default: comportamento atual). Usado só
      internamente pelo reagendamento; **não** altera o contrato público.
    - `montarReservaPainel` (serialização privada, com consumidor, sem `tenantId`).
    - Rotas privadas novas no `routes.ts` (dentro do router já autenticado/entitled).
    - Testes Vitest rigorosos (unit + HTTP de rota + isolamento cross-tenant + corrida no
      reagendamento + exclusão-do-próprio-item).
  - **painel:** tela **Agenda** (rota + item no menu), camada de dados (`lib/api/agendamento.ts`
    + hook React Query `useReservas`/mutations), calendário por dia navegável com filtro por
    profissional (derivado do `PreviaCalendario`), detalhe da reserva com **reagendar/adiantar**
    (picker de horários livres) e **cancelar** (via `useConfirm` destrutivo), toasts, PT-BR.
- **Fora:**
  - **Notificações** de cancelamento/remarcação (WhatsApp/e-mail) — **0006**.
  - **Criar reserva manual** no painel (walk-in/telefone, sem token) — futuro (expande escopo:
    coleta de consumidor, sem hold público). Documentado nos Riscos.
  - **Trocar profissional/serviço** no reagendamento; **reagendar/cancelar item isolado** de um
    carrinho (v1 cancela a reserva inteira); **arrastar-e-soltar** no calendário — futuros.
  - **Override** (forçar horário fora do expediente/bloqueio/antecedência) — futuro; v1 só slot
    válido pelo motor.
  - **Visão semana/mês** — v1 é por **dia**; semana fica como evolução.

## Invariantes (obrigatório — ver system/invariantes.md)

- **Isolamento por tenant:** superfície **privada**. O tenant vem **exclusivamente** do usuário
  autenticado (`ensureAuthenticated → withTenant` → `req.tenant!.id`), nunca de param/header.
  **Toda** leitura (`ListarReservasPainelService`), mutação (`Cancelar`/`Reagendar`) e o
  helper de horários filtram por `{ tenantId }`; as ações localizam a reserva/item por
  `findFirst({ id, tenantId })` (e o item por `{ id, reservaId, tenantId }`). O motor já valida
  posse de `profissionalId`/`servicoId` com `findFirst({ id, tenantId })`. **Nunca** usa `token`
  aqui (token é self-service público). Reserva/itens de outro tenant → **404**, nunca vaza.
- **Entitlement:** todas as rotas novas entram **dentro do router privado existente**, já sob
  `ensureAuthenticated → withTenant → ensureEntitlement("agendamento")` (`routes.ts:73-77`).
  Nenhuma rota nova fora dessa cadeia. Tenant sem assinatura ativa/trial → **402
  `ENTITLEMENT_REQUIRED`** antes do handler.
- **Superfície pública endurecida:** **não se aplica diretamente** — nenhuma rota nova é
  `public/*` (todas exigem login). Mesmo assim: (a) **validação forte** com zod de toda entrada
  (`de`/`ate` datetime, uuids, `novoInicio` datetime com offset); (b) **exposição escopada** —
  só dados do próprio tenant, `montarReservaPainel` sem `tenantId`/`segredoHold`; (c) o
  **reagendamento reusa a trava atômica Redis** do público, então uma corrida painel×público no
  mesmo slot é arbitrada por `SET NX` (fail-closed) — nunca overbooking.

## Impacto por app

- **contracts (@aurea/contracts):** em `src/modules/agendamento/index.ts` — `ReservaPainel`,
  `ItemReservaPainel`, `ListarReservasPainelQuery`, `ReagendarItemInput`, erro
  `RESERVA_NAO_EDITAVEL`; reuso de `ConsultarSlotsResponse`/`Slot` para os horários de
  reagendamento.
- **api:** 3 services novos (`ListarReservasPainelService`, `CancelarReservaPainelService`,
  `ReagendarItemService`) + `montarReservaPainel`; parâmetro opcional `excluirReservaServicoId`
  em `CalcularSlotsService` e `ReservasOcupadasProvider`; rotas privadas novas em `routes.ts`;
  registro no `container.ts` se necessário; testes. **Sem migration** (nenhum campo/modelo novo).
- **painel:** tela Agenda + entrada no menu (`AppLayout.tsx` — ajustar `grid-cols-5` da barra
  mobile para 6); `lib/api/agendamento.ts` (funções de reservas) e hook `useReservas`
  (+ mutations reagendar/cancelar); calendário por dia derivado do `PreviaCalendario`; detalhe +
  picker de horários; toasts; `useConfirm` para cancelar; PT-BR.
- **agendar:** **nenhum** (superfície pública inalterada).

## Contratos de API envolvidos

Rotas **privadas** (todas sob `ensureAuthenticated → withTenant → ensureEntitlement("agendamento")`):

- `GET  /modules/agendamento/reservas?de&ate&profissionalId?&status?` → `ReservaPainel[]`.
- `POST /modules/agendamento/reservas/:reservaId/cancelar` → `ReservaPainel`.
- `POST /modules/agendamento/reservas/:reservaId/itens/:itemId/reagendar` (`ReagendarItemInput`)
  → `ReservaPainel`.
- `GET  /modules/agendamento/reservas/:reservaId/itens/:itemId/horarios?de&ate`
  → `ConsultarSlotsResponse` (reuso 0002, **excluindo o próprio item** da ocupação).

Erros tipados: `RESERVA_NAO_EDITAVEL` (409), `SLOT_INDISPONIVEL` (409, reuso), `SLOT_EM_HOLD`
(409, reuso), `RESERVA_NAO_ENCONTRADA`/404, `VALIDATION_ERROR` (400), `ENTITLEMENT_REQUIRED`
(402), `UNAUTHORIZED` (401).

## Notificações (WhatsApp / e-mail)

**Nenhuma nesta feature.** Cancelamento/remarcação **deveriam** avisar o consumidor, mas o
adapter de notificação é a **0006** — quando ela chegar, passa a disparar nesses eventos
(cancelado pelo assinante, reagendado). Aqui só o **estado** da reserva muda. Registrado como
dependência da 0006.

## Riscos / questões em aberto

- **Reagendar exclui o próprio item da ocupação (correção fina):** ao revalidar o novo slot, o
  motor **precisa ignorar** o item que está sendo movido — senão mover 15 min à frente colide com
  o próprio horário atual (falso `SLOT_INDISPONIVEL`). Solução: `excluirReservaServicoId` opcional
  em `CalcularSlotsService`/`ReservasOcupadasProvider`, default no-op. **Decisão do gate:** aceitar
  esse parâmetro interno (não vaza para o contrato público). Coberto por teste dedicado.
- **Corrida painel × público no mesmo slot:** o reagendamento **precisa** travar o novo slot no
  Redis (`HoldStore.tentarSegurar`) igual ao hold público — senão um `hold` público simultâneo e
  a gravação do reagendamento poderiam ambos "ganhar" o instante. Fail-closed: lock falhou → 409
  `SLOT_EM_HOLD`, não grava. Teste de corrida "só um ganha o instante".
- **Antecedência mínima pode atrapalhar "adiantar":** o motor aplica antecedência mín/máx do
  tenant; adiantar um cliente para "daqui a 10 min" pode ser barrado se a antecedência mínima for
  maior. v1 **reusa o motor como está** (assinante fica sujeito à mesma regra do público). Override
  do assinante fica **fora** (futuro). **Decisão do gate:** aceitar essa limitação v1 ou já prever
  um bypass de antecedência para o painel.
- **Cancelar/reagendar carrinho inteiro vs item isolado:** a reserva pode ter N itens (0009).
  Reagendar é **por item** (natural: cada item é um atendimento). Cancelar, na v1, é da **reserva
  inteira** (espelha o público). Cancelar **um item** só (deixando os outros) é possível mas
  expande escopo/estado (reserva parcialmente cancelada). **Proposta:** fora da v1. **Decisão do
  gate.**
- **Criar reserva manual no painel (walk-in) fora da v1:** recepcionista muitas vezes agenda por
  telefone. Não está na memória do 0004 ("ver/editar/cancelar") e expande escopo (coleta de
  consumidor, reserva sem token/hold público, anti-double-book). **Proposta:** feature própria
  depois. **Decisão do gate** se deve entrar já.
- **Sem migration, sem breaking:** a feature só **lê/muta** `Reserva`/`ReservaServico`
  existentes e **adiciona** rotas/serviços — adição pura. Rollback = remover rotas/serviços novos
  e o parâmetro opcional do motor. Nenhum dado alterado de forma irreversível.
- **Menu mobile `grid-cols-5`:** a barra inferior do painel é grade fixa de 5; a 6ª aba (Agenda)
  exige ajustar para 6 (`AppLayout.tsx:80`). Risco cosmético, não funcional.
- **Reaproveitar `PreviaCalendario`:** a geometria (posição por minuto, semana/dia, hoje
  destacado) é reutilizável, mas ele hoje só desenha faixas de expediente. Derivar um componente
  que aceite **eventos/reservas** (blocos clicáveis) em vez de reimplementar do zero — risco de
  divergência de layout se copiado.

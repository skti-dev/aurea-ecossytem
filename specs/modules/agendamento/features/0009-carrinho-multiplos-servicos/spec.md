# [0009] Carrinho — múltiplos serviços numa única reserva

- Status: concluída
- Tipo: feature
- Eixo: module:agendamento
- Apps afetados: [x] api  [ ] painel  [x] agendar  [x] contracts  [ ] ui

## Problema / motivação

Hoje o consumidor-final agenda **um serviço por vez**: `CriarHoldInput` carrega um único
`{ profissionalId, servicoId, inicio }`, a `Reserva` referencia **um** `servicoId`/`inicio`/
`fim`, e todo o fluxo público da 0003 (hold → confirmar → token) é de uma reserva de serviço
único. Quem quer "corte + barba" precisa fazer **dois agendamentos separados** — dois holds,
dois tokens, duas confirmações, sem noção de total.

Esta feature entrega o **carrinho**: o consumidor escolhe **vários serviços** num mesmo
agendamento, cada um com **seu profissional e seu horário**, e confirma **tudo de uma vez**,
gerando **uma única reserva** (um token, uma confirmação) com **duração e preço somados** para
exibição. É uma evolução do fluxo público da 0003 que **reusa** o motor de slots (0002) e o
catálogo/slots já existentes — a mudança concentra-se no **hold/reserva** (que passa a ser de
N itens) e nos ganchos que leem reservas (ocupação e guard).

### Decisão de desenho (gate) — por que N itens independentes, e não "bloco único"

O pedido inicial cogitou "mesmo profissional, sequencial, num bloco só". No gate ficou decidido
o fluxo **item a item**: `serviço → profissional → agenda (escolhe horário) → adicionar outro
serviço ou confirmar`. Consequências:

- **Cada item tem profissional e horário próprios** — profissionais podem ser **diferentes**
  entre itens. Não há encaixe automático em sequência (o consumidor escolhe cada horário); os
  itens podem ficar contíguos ou não. Isso **reusa** o slot de 1 serviço (0002/0003) por item,
  sem transformar o motor num escalonador multi-recurso.
- **"Único bloco de horário"** do pedido vira **"uma única reserva com N itens"**: o vínculo é
  a reserva (um token, uma confirmação), não um intervalo contíguo. Duração/preço **somados**
  são um total **de exibição**, não um bloco físico único.
- **Encaixe automático em sequência** entre profissionais fica **fora** (evolução futura), assim
  como **pagamento**.

## Resultado esperado (critérios de aceite)

Dado um estabelecimento (tenant) com assinatura `ativa`/`trial` de `agendamento` e um slug de
link público:

### Montagem do carrinho (leitura — reusa 0002/0003)
- O consumidor lista **serviços** e, por serviço, os **profissionais que o executam**
  (`GET /profissionais?servicoId=` — já existe) e a **agenda** daquele par
  (`GET /slots?profissionalId&servicoId&de&ate` — já existe, **sem alteração**). O carrinho é
  montado **no cliente**: cada item acumulado é `{ servicoId, profissionalId, inicio }`.
- **Total de exibição:** o `agendar` mostra a **soma** das durações e dos valores dos itens do
  carrinho. (Cálculo no cliente a partir do catálogo; a fonte de verdade do total confirmado é
  o snapshot no servidor — ver abaixo.)

### Hold do carrinho (Redis) — anti-overbooking em corrida, tudo-ou-nada
- **Segurar (hold):** `POST .../reservas/hold { itens: [{ profissionalId, servicoId, inicio }],
  website(honeypot) }` com **1 a 5 itens**. Para **cada** item o servidor **revalida** que
  `inicio` é um slot **livre agora** (via `CalcularSlotsService` — nunca confia no cliente),
  deriva `fim = inicio + servico.duracaoMin`, e **snapshota** `duracaoMin` + `valorCentavos`
  do serviço naquele instante.
- **Trava atômica de N locks:** cada item trava sua chave
  `hold:{tenantId}:{profissionalId}:{instanteCanonicoMs}` (`SET NX`). A operação é
  **tudo-ou-nada**: se **qualquer** lock falhar, **libera todos** os já obtidos e responde
  **409 `SLOT_EM_HOLD`** (o carrinho inteiro falha; nada fica meio-reservado). Para evitar
  deadlock, os locks são adquiridos em **ordem determinística** (ordenados pela chave).
- **Conflito dentro do próprio carrinho:** dois itens que ocupem o **mesmo profissional** em
  instantes que **se sobrepõem** (`[inicio, fim)` semiaberto) — inclusive o **mesmo (prof,
  instante)** — são **rejeitados** (409 `CARRINHO_CONFLITANTE`) **antes** de tocar o Redis; o
  consumidor não pode agendar o mesmo profissional em dois horários que colidem.
- **Regras de composição:** carrinho **vazio** → 400; **> 5 itens** → 400
  (`CARRINHO_CHEIO`); **serviço repetido** (mesmo `servicoId` em mais de um item) → 400
  (`SERVICO_REPETIDO`) **a menos que** o estabelecimento habilite
  `permiteServicosRepetidos` (default `false`) na config do módulo.
- **Uma reserva, N itens:** cria **uma** `Reserva` status `hold` (`expiraEm = agora + TTL`,
  `token` gerado já aqui) com **N** itens (`ReservaServico`), cada um com seu `profissionalId`,
  `inicio`, `fim`, `duracaoMin`/`valorCentavos` **snapshotados** e `ordem`. Devolve
  `{ reservaId, expiraEm, segredoHold }` (um segredo para o carrinho inteiro).

### Confirmar / token / cancelar (self-service, sem conta)
- **Confirmar:** `POST .../reservas/:reservaId/confirmar { nome, telefone, email?, segredoHold }`
  valida que o hold **ainda é válido** (todos os N locks pertencem ao `segredoHold` **e**
  `expiraEm > agora` **e** status `hold`), grava os dados do consumidor **uma vez** para a
  reserva, vira status `confirmada`, revela o **token** e libera os N locks efêmeros. Devolve
  `{ token, reserva: ReservaPublica }`.
- **Consultar/Cancelar por token:** `GET`/`POST .../reservas/token/:token[/cancelar]` operam
  sobre a **reserva inteira** (todos os itens), sempre por `findFirst({ tenantId, token })`.
  Cancelar libera **todos** os horários dos itens. Idempotente-ish (cancelar já cancelada não
  erra de forma destrutiva).
- **Visão pública (`ReservaPublica`):** passa a expor **`itens: [{ servico:{ nome, duracaoMin,
  valorCentavos }, profissional:{ nome }, inicio, fim }]`** + **totais** (`duracaoTotalMin`,
  `valorTotalCentavos`) a partir do **snapshot** — nunca `tenantId`/`segredoHold`. `consumidor`
  só aparece após o confirmar.

### Snapshot (registro histórico)
- Duração e valor de **cada item** são **congelados no hold**. Editar o serviço no cadastro
  **depois** não altera reservas já feitas (a `ReservaPublica` e os totais vêm do snapshot).
  Nome do serviço/profissional pode continuar via join ao vivo (decisão fina no plano), mas
  **duração e valor** são snapshot.

### Ganchos que leem reservas (0002/0003/0007) passam a operar sobre itens
- **`ReservasOcupadasProvider` real:** a ocupação de um profissional passa a vir dos **itens**
  de reserva (`ReservaServico`) cujo **pai** está `confirmada` **ou** (`hold` **e**
  `expiraEm > agora`), **sempre** filtrando por `tenantId` (+ `profissionalId` + janela). Um
  item de reserva do profissional A **não** ocupa a agenda do B. O motor não muda.
- **Guard `AGENDAMENTO_AFETADO` (0007/0003):** ao alterar expediente/bloqueio, a checagem de
  "invalida reserva marcada?" itera sobre os **itens** (cada item tem seu profissional +
  `inicio`/`fim`); o escopo afetado casa item a item pelo `profissionalId` do item. Alterar o
  expediente/bloqueio de A que invalide **qualquer** item de A → 409, mesmo que o outro item do
  carrinho seja do B.

### Invariantes (todas — ver §Invariantes)
- **Isolamento:** tenant pelo slug; `Reserva` **e** `ReservaServico` carregam `tenantId` +
  índice; toda query de reserva/item/ocupação/guard filtra por `tenantId`; token por
  `{ tenantId, token }`. `profissionalId`/`servicoId` de cada item validados como do tenant (o
  motor já faz `findFirst({ id, tenantId })` na revalidação).
- **Entitlement:** cadeia pública `rateLimit → withTenant(slug) → ensureEntitlement("agendamento")`
  inalterada; hold/confirmar sob o limiter apertado de criação.
- **Endurecimento:** validação forte da **lista** de itens (tamanho 1–5, uuids, honeypot),
  teto de **slots ativos por IP** (contador incrementado **por item**, não por operação de hold —
  senão 5 holds × 5 itens congelariam 25 slots, 5× a garantia da 0003; correção do gate de
  invariantes), revalidação server-side de **cada** item, exposição mínima (DTOs sem campo interno).

## Escopo

- **Dentro:**
  - **contracts:** `CriarHoldInput` passa a `{ itens: ItemHoldInput[1..5], website }` com
    `ItemHoldInput = { profissionalId, servicoId, inicio }`; `ReservaPublica` ganha `itens[]` +
    totais; novos códigos de erro tipados; flag `permiteServicosRepetidos` em
    `AgendamentoConfig`/`AgendamentoConfigInput`.
  - **api:**
    - **Schema:** novo `model ReservaServico` (junção, **sempre** `tenantId` + índices) com
      snapshot (`duracaoMin`, `valorCentavos`) + `ordem`; `Reserva` deixa de carregar o serviço/
      instante singular (vira portador do vínculo: status, token, expiraEm, consumidor). Coluna
      `permiteServicosRepetidos` na config. **Migration** (ver Riscos — migração dos dados dev).
    - **`CriarHoldService`** reescrito para N itens: validação de composição (tamanho, repetição,
      conflito intra-carrinho), revalidação por item, N locks atômicos (rollback), uma reserva
      com N itens snapshotados.
    - **`ConfirmarReservaService`**: valida os N locks do carrinho; libera todos.
    - **`ReservasOcupadasProvider` (impl Prisma)**: passa a ler `ReservaServico`.
    - **Guard `VerificarAgendamentosAfetadosService`** + call-sites: itera sobre itens.
    - **`montarReservaPublica`**: monta `itens[]` + totais a partir do snapshot.
    - Testes Vitest rigorosos (unit + HTTP de rota + isolamento + corrida + composição).
  - **agendar:** fluxo de carrinho (`serviço → profissional → agenda → adicionar/confirmar`),
    resumo com total (soma), envio da lista no hold, tratamento de erros novos (PT-BR).
- **Fora:**
  - **Encaixe automático em sequência** entre profissionais / otimização de agenda — futuro.
  - **Pagamento** (o total é exibição; sem cobrança) — futuro.
  - **Reagendar/editar** itens de uma reserva confirmada — futuro (self-service só consulta/
    cancela a reserva inteira, como na 0003).
  - **Gestão da agenda no painel** (ver/editar reservas de N itens) — 0004.
  - **Notificações** (confirmação/lembrete) — 0006.
  - Carrinho **por estabelecimentos diferentes** (cross-tenant) — não faz sentido; fora.

## Invariantes (obrigatório — ver system/invariantes.md)

- **Isolamento por tenant:** o tenant da superfície pública vem **exclusivamente do slug**
  (`withTenant`, ramo anônimo), nunca de param/header do consumidor. **Ambas** as tabelas
  (`Reserva` e a nova `ReservaServico`) carregam `tenantId` + `@@index`. **Toda** leitura/
  escrita — criação do hold, revalidação por item, `ReservasOcupadasProvider`, materialização
  do guard, consulta/cancelamento por token — usa `{ tenantId, ... }` no `where`. Cada
  `profissionalId`/`servicoId` recebido é validado como do tenant (o `CalcularSlotsService` já
  faz `findFirst({ id, tenantId })` → 404). Token por `findFirst({ tenantId, token })`, nunca
  `findUnique({ token })`. **Armadilha específica:** ao ler os itens para ocupação/guard,
  filtrar `ReservaServico` por `tenantId` **e** pela `Reserva` pai do mesmo tenant — nunca só
  por `profissionalId`/`reservaId`.
- **Entitlement:** cadeia pública `rateLimit → withTenant → ensureEntitlement("agendamento")`
  em **todas** as rotas (inalterada da 0003); hold/confirmar sob o limiter de criação. Sem
  assinatura ativa/trial → 402 antes do handler.
- **Superfície pública endurecida:** o hold agora recebe uma **lista** — endurecimento
  reforçado: (a) **validação forte** com zod da lista (`min(1).max(5)`, cada item com uuids e
  `inicio` datetime com offset; honeypot `website`); (b) **revalidação server-side de cada
  item** por instante canônico (nunca confia no cliente); (c) **anti-abuso** — teto de holds
  ativos por IP contado **uma vez por hold** (não por item, senão um carrinho de 5 estouraria o
  teto sozinho) **e** o teto de 5 itens limita o custo por requisição (5 revalidações + 5
  locks); (d) **exposição mínima** — `ReservaPublica.itens` sem `bufferMin`/`tenantId`/
  `midiaKey`; totais derivados do snapshot. **Tudo-ou-nada** no hold evita estado parcial
  observável.

## Impacto por app

- **contracts (@aurea/contracts):** em `src/modules/agendamento/index.ts` — `ItemHoldInput`,
  `CriarHoldInput` (lista + honeypot), `ReservaPublica` (itens + totais), novos erros
  documentados, `permiteServicosRepetidos` na config.
- **api:** `model ReservaServico` + migration + `permiteServicosRepetidos`; reescrita de
  `CriarHoldService` (N itens, composição, N locks atômicos, snapshot); ajuste de
  `ConfirmarReservaService` (N locks); `ReservasOcupadasPrisma` sobre itens; guard sobre itens +
  call-sites; `montarReservaPublica` (itens + totais); registro/ajustes no `container.ts` se
  necessário; testes.
- **painel:** **nenhum** (gestão da agenda é 0004; a config `permiteServicosRepetidos` no painel
  pode ser adição fina posterior — proposta: **fora** desta feature, default no servidor).
- **agendar:** fluxo de carrinho (acumular itens, resumo com total, confirmar), envio da lista
  no hold, telas/hooks e tratamento dos erros novos; PT-BR.

## Contratos de API envolvidos

Rotas públicas (todas sob `rateLimit → withTenant(slug) → ensureEntitlement("agendamento")`) —
**mesmas URLs da 0003**; muda o **corpo** do hold e da `ReservaPublica`:

- `GET  .../public/:tenantSlug/servicos` → `ServicoPublico[]` (inalterado).
- `GET  .../public/:tenantSlug/profissionais?servicoId=` → `ProfissionalPublico[]` (inalterado).
- `GET  .../public/:tenantSlug/slots?profissionalId&servicoId&de&ate` → `ConsultarSlotsResponse`
  (inalterado — reuso 0002, por item).
- `POST .../public/:tenantSlug/reservas/hold` (`CriarHoldInput` = **lista de itens**) → `HoldCriado`.
- `POST .../public/:tenantSlug/reservas/:reservaId/confirmar` (`ConfirmarReservaInput`)
  → `ConfirmarReservaResponse` (com `ReservaPublica` de itens).
- `GET  .../public/:tenantSlug/reservas/token/:token` → `ReservaPublica` (com itens + totais).
- `POST .../public/:tenantSlug/reservas/token/:token/cancelar` → `ReservaPublica`.

Erros tipados novos/relevantes: `CARRINHO_VAZIO`/`CARRINHO_CHEIO` (400), `SERVICO_REPETIDO`
(400), `CARRINHO_CONFLITANTE` (409, colisão intra-carrinho), além dos já existentes
`SLOT_INDISPONIVEL`/`SLOT_EM_HOLD` (409), `HOLD_EXPIRADO` (409), `RATE_LIMITED`/`MUITOS_HOLDS`
(429), `AGENDAMENTO_AFETADO` (409), `ENTITLEMENT_REQUIRED` (402), `VALIDATION_ERROR` (400).

## Notificações (WhatsApp / e-mail)

**Nenhuma nesta feature.** Confirmação/lembrete continuam na 0006 (que passará a considerar a
reserva de N itens quando chegar).

## Riscos / questões em aberto

- **Migração de dados (schema muda a `Reserva`):** mover o serviço/instante singular da
  `Reserva` para `ReservaServico` altera uma tabela **já existente** (0003, já em `staging`). Em
  dev não há dado de produção; a migração pode recriar limpa. **Decisão do gate:** (a) migração
  que **copia** as reservas 0003 existentes para 1 item cada (retrocompatível) ou (b) migração
  destrutiva assumindo dev sem dado relevante. Recomendação: (a) se trivial, senão (b) com
  aviso. Detalhar no plano.
- **Contrato do hold é breaking (0003 → 0009):** `CriarHoldInput` deixa de ser um objeto único
  e vira `{ itens[] }`. Como `agendar` e a api sobem juntos e o consumidor é anônimo (sem app
  instalado), não há versionamento a manter — mas os **testes** da 0003 (`reservas.http.spec.ts`,
  `hold.spec.ts`) precisam ser atualizados. Registrar no plano.
- **Corrida com N locks (deadlock/rollback):** adquirir locks em ordem determinística (por
  chave) evita deadlock entre dois carrinhos que compartilham itens; falha parcial libera os já
  obtidos. **Semântica de fronteira** reusa `intervalosSobrepoem` `[inicio,fim)` da 0002 tanto
  no conflito intra-carrinho quanto na ocupação. Coberto por teste de corrida.
- **Conflito intra-carrinho vs revalidação:** a revalidação por item lê a **ocupação do banco**
  (não vê os outros itens do mesmo carrinho, ainda não persistidos). Por isso o **conflito
  intra-carrinho** é checado **explicitamente** (overlap pairwise por profissional) **antes**
  dos locks — não confiar só na revalidação individual. Ponto de correção da superfície pública.
- **Guard sobre itens = mais superfície de teste:** tornar o guard consciente de itens toca os
  4 call-sites da 0003 e seus testes (`guard.spec.ts`). Refactor real; cobrir "invalida item de
  A mas não de B".
- **Teto/abuso:** 5 itens × (1 revalidação de motor + 1 lock) por hold; o limiter de criação e
  o teto de holds por IP (por operação) limitam o custo. Sem `SCAN`; ocupação lida do Postgres.
- **`permiteServicosRepetidos` sem UI no painel (v1):** default `false` no servidor; sem tela de
  edição nesta feature (proposta). Se o estabelecimento precisar habilitar, entra em ajuste fino
  posterior (ou via a tela de config existente, se barato — decidir no plano). Documentar.
- **Snapshot parcial (duração/valor sim; nome não):** congelar duração+valor mas exibir nome ao
  vivo pode gerar "nome mudou, preço não". Aceitável v1 (nome é rótulo); alternativa (snapshot do
  nome também) fica registrada para o plano.
- **Totais no cliente vs servidor:** o `agendar` soma para exibir durante a montagem; a fonte de
  verdade do total confirmado é o snapshot no servidor (`ReservaPublica`). Divergência só se o
  catálogo mudar entre montar e confirmar — o servidor manda.

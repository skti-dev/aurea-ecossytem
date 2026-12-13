# Plano — [0009] Carrinho — múltiplos serviços numa única reserva

> Investigação: dois leitores independentes (api + agendar) mapearam o código real na mesma
> sessão (schema, `container.ts`, `shared/http/routes.ts`, `publicRoutes.ts`, `CriarHoldService`,
> `ConfirmarReservaService`, `ReservasOcupadasProvider`, guard + 4 call-sites, `montarReservaPublica`,
> `HoldStore`/`HoldStoreMemoria`, `tokens.ts`, `selects.ts`, migrations, e todo o fluxo do
> `agendar`). As citações abaixo são reais. Apps tocados: **contracts → api → agendar**; painel
> intocado.

## Design técnico

A feature **não reimplementa** catálogo, motor de slots nem a cadeia de middlewares. Reusa
tudo da 0002/0003 e concentra a mudança em **quatro pontos**:

1. **Cardinalidade da reserva** — a `Reserva` deixa de ser 1 serviço/instante e passa a ser o
   **portador** (status, token, consumidor, TTL) de **N itens** numa nova tabela de junção
   `ReservaServico` (cada item = serviço + profissional + instante + snapshot).
2. **Hold do carrinho** — `CriarHoldService` recebe **lista de 1–5 itens**, valida composição,
   revalida cada item pelo motor, trava **N locks Redis tudo-ou-nada**, cria **1** reserva + N itens.
3. **Ganchos que leem reserva** — `ReservasOcupadasPrisma`, o guard `AGENDAMENTO_AFETADO` e
   `montarReservaPublica` passam a operar sobre **itens** (`ReservaServico`), não sobre a `Reserva`.
4. **Carrinho no `agendar`** — o estado local vira **lista**; um passo "adicionar outro serviço |
   finalizar" antes do hold; a tela de token pluraliza os itens.

### O fluxo (item a item, hold no fim)

```
[agendar, client-side]  serviço → profissional → agenda(escolhe horário) → adiciona item à lista
                        (repete até 5)  →  [Adicionar outro | Finalizar]
[Finalizar]  POST /reservas/hold { itens:[{profissionalId,servicoId,inicio}], website }
                → CriarHoldService: valida composição + revalida cada item + N locks (tudo-ou-nada)
                → cria 1 Reserva(hold) + N ReservaServico(snapshot)  → { reservaId, expiraEm, segredoHold }
[dados]  POST /reservas/:reservaId/confirmar { nome, telefone, email?, segredoHold }
                → ConfirmarReservaService: valida os N locks do carrinho → confirmada + token → libera locks
[token]  GET/POST /reservas/token/:token[/cancelar]  → ReservaPublica { itens[], totais }
```

O hold só nasce **no Finalizar** (o carrinho é client-side até lá) — assim navegar não trava
slots prematuramente. Cada item é revalidado **no servidor** no instante do hold (a janela entre
"ver" e "segurar" fecha para todos os itens de uma vez).

### Modelo de dados — `Reserva` (portador) + `ReservaServico` (itens)

Espelha `ProfissionalServico` (junção do módulo com `tenantId` + `@@index`, `schema.prisma:135-147`)
e as convenções da `Reserva` atual (`schema.prisma:229-249`). Diferença: como o guard e a ocupação
precisam de um **filtro aninhado por status da reserva pai**, o item tem **relação** com `Reserva`
(como `ProfissionalServico` tem com `Profissional`/`Servico`, `onDelete: Cascade`).

```prisma
model Reserva {
  id                 String        @id @default(uuid())
  tenantId           String
  status             StatusReserva @default(hold)
  consumidorNome     String?
  consumidorTelefone String?
  consumidorEmail    String?
  token              String        @unique   // self-service (gerado no hold, revelado no confirmar)
  expiraEm           DateTime?               // TTL do hold; null após confirmar
  createdAt          DateTime      @default(now())
  updatedAt          DateTime      @updatedAt
  itens              ReservaServico[]
  @@index([tenantId])
  @@index([tenantId, status])
  @@map("agendamento_reservas")
}

model ReservaServico {
  id             String   @id @default(uuid())
  tenantId       String
  reservaId      String
  reserva        Reserva  @relation(fields: [reservaId], references: [id], onDelete: Cascade)
  servicoId      String
  profissionalId String
  inicio         DateTime          // instante real (UTC no banco)
  fim            DateTime
  duracaoMin     Int               // SNAPSHOT no hold (registro histórico)
  valorCentavos  Int               // SNAPSHOT no hold
  ordem          Int               // ordem de montagem no carrinho (exibição)
  @@index([tenantId])
  @@index([tenantId, profissionalId, inicio])   // ocupação por janela (o índice-chave)
  @@index([tenantId, reservaId])
  @@map("agendamento_reserva_servicos")
}
```

- **`Reserva` perde** `profissionalId`/`servicoId`/`inicio`/`fim` (viram itens) e o índice
  `[tenantId, profissionalId, inicio]` (migra para o item).
- **Snapshot** `duracaoMin`/`valorCentavos` no item → editar o serviço depois não altera a reserva.
- **Config:** `AgendamentoConfig` ganha `permiteServicosRepetidos Boolean @default(false)`.

### Hold do carrinho — `CriarHoldService` (reescrita)

`execute({ tenantId, itens: [{profissionalId, servicoId, inicio}], ipHash })`:

1. **Composição (validação forte, antes de qualquer IO):**
   - `itens.length` fora de `[1,5]` → já barrado no zod do contrato (defesa em profundidade:
     revalidar no service → `CARRINHO_VAZIO`/`CARRINHO_CHEIO` 400).
   - **Serviço repetido** (mesmo `servicoId` em 2 itens) → `SERVICO_REPETIDO` 400, **exceto** se
     `config.permiteServicosRepetidos` (lido de `ObterConfigService`).
2. **Canoniza cada `inicio`** para epoch ms (luxon `DateTime.fromISO`, como hoje em
   `CriarHoldService.ts:58-62`); deriva o dia civil no fuso (`hojeNoFuso`, `tempo.ts`).
3. **Conflito intra-carrinho:** para itens do **mesmo `profissionalId`**, checa overlap pairwise
   `[inicioMs, fimMs)` (reusa `intervalosSobrepoem` de `motor/tempo.ts`) — inclui o mesmo
   `(prof, instante)`. Sobrepôs → `CARRINHO_CONFLITANTE` 409. (A revalidação por item lê o banco e
   **não** enxerga os outros itens do mesmo carrinho ainda não persistidos — por isso este check
   é explícito e vem **antes** dos locks.)
4. **Revalida cada item** pelo motor (`CalcularSlotsService.execute`, como `CriarHoldService.ts:67-80`)
   para o dia civil do item; o instante canônico tem de estar entre os slots livres (respeita
   expediente, antecedência, bloqueios **e** ocupação real). Não está → `SLOT_INDISPONIVEL` 409.
   Deriva `fim = inicio + servico.duracaoMin` e captura o **snapshot** (`duracaoMin`, `valorCentavos`)
   via `findFirst({ id: servicoId, tenantId })` (posse por tenant — invariante 1).
5. **N locks tudo-ou-nada:** ordena os itens pela **chave** `hold:{tenantId}:{profissionalId}:{inicioMs}`
   (ordem determinística/higiênica — os locks são `SET NX` **não-bloqueantes**, então não há espera
   nem deadlock a rigor; a ordem só torna o comportamento estável) e `tentarSegurar`
   cada uma com **o mesmo `segredoHold`** e o mesmo TTL. Se **alguma** falhar → `liberar` todas as
   já obtidas → `SLOT_EM_HOLD` 409. (`HoldStore.tentarSegurar/liberar`, `HoldStore.ts:10-14`.)
6. **Anti-abuso por IP (teto de SLOTS, não de operações):** incrementa o contador do IP por
   **`itens.length`** — o teto passa a limitar **slots ativos por IP**, preservando a garantia da
   0003. Contar 1×/hold (como hoje, `CriarHoldService.ts:101-110`) permitiria a 1 IP congelar até
   **25 slots** (5 holds × 5 itens = 5× a garantia — achado do guard). O teto vira uma constante em
   **slots** (recomendo ~15, para caber um carrinho de 5 + retentativas, mantendo o pior caso bem
   abaixo de 25 — número afinável no gate). Estende `incrementarPorIp` com um **incremento opcional**
   (default 1). Acima do teto → libera todas as travas → `MUITOS_HOLDS` 429.
7. **Persiste 1 reserva + N itens** numa transação (`prisma.reserva.create({ data: { ...,
   itens: { create: [...] } } })`), `status: hold`, `expiraEm = agora + TTL`, `token` gerado
   (`gerarTokenOpaco`, `tokens.ts:7`). Devolve `{ reservaId, expiraEm, segredoHold }` (contrato
   `HoldCriado` **inalterado** — um segredo para o carrinho inteiro).

### Confirmar — `ConfirmarReservaService` (ajuste)

`findFirst({ id: reservaId, tenantId, status: "hold" }, include: { itens: true })`. Valida
`expiraEm > agora`. **Para cada item**, reconstrói a chave
`hold:{tenantId}:{item.profissionalId}:{item.inicio.getTime()}` e exige `dono(chave) === segredoHold`
(hoje é 1 chave, `ConfirmarReservaService.ts:56-60`); **qualquer** divergência → `HOLD_EXPIRADO` 409.
`update` → `confirmada` + dados do consumidor + `expiraEm: null`, **com `include:{itens}`** (o
`update` atual, `ConfirmarReservaService.ts:62`, não inclui itens — `montarReservaPublica` passa a
precisar deles); **libera as N travas**. Monta a `ReservaPublica` (itens + totais). Contrato
`ConfirmarReservaInput`/`ConfirmarReservaResponse` inalterado (exceto a forma da `ReservaPublica`).

### Ganchos sobre itens

- **`ReservasOcupadasPrisma`** (`ReservasOcupadasProvider.ts:47-68`): troca `prisma.reserva.findMany`
  por `prisma.reservaServico.findMany({ where: { tenantId, profissionalId, inicio:{lt:ate},
  fim:{gt:de}, reserva: { OR:[{status:"confirmada"},{status:"hold",expiraEm:{gt:agora}}] } },
  select:{inicio,fim} })`. **Isolamento:** `tenantId` no item **e** o filtro de status via a relação
  `reserva`. O motor não muda (mesmo tipo `IntervaloOcupado`).
- **Guard `VerificarAgendamentosAfetadosService`** (`...guard/...:55-102`): mantém `profissionaisAfetados`
  (`:105-119`), mas materializa **itens**: `prisma.reservaServico.findMany({ where: { tenantId,
  ...(profIds?{profissionalId:{in:profIds}}:{}), inicio:{gte:agora}, reserva:{ OR:[confirmada |
  hold&expiraEm>agora] } }, select:{inicio,fim} })`. A comparação (cobertura por faixa / overlap com
  bloqueio) é idêntica, agora por item. **Um item de A invalidado dispara 409 mesmo que o outro
  item do carrinho seja de B.** Os 4 call-sites (`DefinirExpedienteGeralService.ts:29-32`,
  `DefinirDisponibilidadeService.ts:43-46`, `AlternarModoExpedienteService.ts:47-50`,
  `CriarBloqueioService.ts:42-45`) **não mudam** (a assinatura `MudancaExpediente` continua igual).
- **`montarReservaPublica`** (`montarReservaPublica.ts:11-48`): passa a receber a reserva com
  `itens`; para cada item junta nome do serviço/profissional ao vivo (`findFirst {id, tenantId}`)
  e usa `duracaoMin`/`valorCentavos` do **snapshot** do item; monta `itens[]` + `duracaoTotalMin`/
  `valorTotalCentavos` (soma). Nunca expõe `tenantId`/`segredoHold`.

### `agendar` — carrinho no estado local

O fluxo é `useState` local em `AgendarPage.tsx:38-44` (não há store). Mudanças:
- Substituir os single-object `servico`/`profissional`/`slot` por uma **lista**
  `itens: { servico, profissional, inicio }[]` + o "rascunho" do item em montagem.
- Após escolher o horário (`AgendarPage.tsx:52-67`), **em vez de** criar o hold na hora, **empurra o
  item para a lista** e mostra "Adicionar outro serviço" (volta ao passo serviço) | "Finalizar".
- O **hold** (`useCriarHold`, `useAgendamento.ts:54`) passa a mandar `{ itens: [...] }`; o resto do
  fluxo (dados → confirmar → navigate `/reserva/:token`, `AgendarPage.tsx:89`) é igual.
- **Resumo/total:** soma `duracaoMin`/`valorCentavos` do catálogo no cliente (`reais`, `format.ts:24`).
- **`ReservaTokenPage.tsx:62-71`**: renderiza a **lista** `reserva.itens` + totais, no lugar dos
  campos singulares.
- **Erros novos** no mapa `format.ts:31-41`: `CARRINHO_CONFLITANTE`, `SERVICO_REPETIDO`,
  `CARRINHO_CHEIO`/`CARRINHO_VAZIO` (PT-BR).
- **Rótulos/tema (0008):** reusar `usePersonalizacaoTenant()` + `rotulos.servico(Plural)`/
  `profissional` + `artigoDefinido` nos textos novos ("Adicionar outro", "Seus serviços"), como
  `AgendarPage.tsx:139,177`. Cor via classes `primaria-*` já resolvidas por `TemaTenant`.

### Decisões travadas

- **Uma reserva por carrinho, um token, um `segredoHold`.** Simplifica confirmar/token/cancelar
  (operam na reserva inteira) e mantém `HoldCriado`/`ConfirmarReservaInput` intactos.
- **Hold só no Finalizar** (carrinho client-side até lá) — navegar não trava slots.
- **Snapshot de duração+valor** no item; **nome ao vivo** (join) — nome é rótulo, baixo risco
  (alternativa "snapshot do nome" registrada nos Riscos).
- **N locks com o mesmo segredo, ordenados por chave, tudo-ou-nada.**
- **Conflito intra-carrinho checado explicitamente** (não confiar só na revalidação por item).
- **Teto de SLOTS ativos por IP** — incrementa por `itens.length` (mantém a garantia da 0003;
  contar por operação de hold amplificaria 5×). Teto afinável em slots (recomendo ~15).
- **`permiteServicosRepetidos`** default `false`, na config do módulo; **sem UI no painel** nesta
  feature (ajuste fino posterior — decisão do gate).

## Mudanças no contrato (@aurea/contracts)

Em `packages/contracts/src/modules/agendamento/index.ts`:

- **`AgendamentoConfigInput`** (`:166-173`): + `permiteServicosRepetidos: z.boolean().default(false)`.
  (`AgendamentoConfig` deriva de `Input`, `:176` — já propaga.)
- **Novo `ItemHoldInput`** = `z.object({ profissionalId: uuid, servicoId: uuid, inicio:
  z.string().datetime({ offset: true }) })`.
- **`CriarHoldInput`** (`:262-268`) **muda** para
  `z.object({ itens: z.array(ItemHoldInput).min(1).max(5), website: z.string().max(0).optional() })`.
- **Novo `ItemReservaPublica`** = `z.object({ servico: z.object({ nome, duracaoMin: int.positive(),
  valorCentavos: int.nonnegative() }), profissional: z.object({ nome }), inicio: datetime{offset},
  fim: datetime{offset} })`.
- **`ReservaPublica`** (`:304-320`) **muda**: remove `inicio`/`fim`/`servico`/`profissional`
  singulares; adiciona `itens: z.array(ItemReservaPublica).min(1)`, `duracaoTotalMin: int`,
  `valorTotalCentavos: int`. Mantém `id`, `status`, `token`, `consumidor` (nullable).
- `HoldCriado` (`:271-276`), `ConfirmarReservaInput` (`:292-298`), `ConfirmarReservaResponse`
  (`:323-327`): **inalterados** (a `ReservaPublica` embutida muda de forma). Reuso de
  `ConsultarSlotsQuery`/`Slot`/`SlotsDoDia`/`ConsultarSlotsResponse` (0002) — inalterado.

Buildar `@aurea/contracts` antes de api e agendar.

## Verificação das invariantes (evidências)

| Invariante | Como é garantida nesta feature | Evidência (arquivo:linha / decisão) |
|-----------|-------------------------------|-------------------------------------|
| Isolamento por tenant | `Reserva` **e** `ReservaServico` têm `tenantId` + `@@index`. **Toda** query filtra por `tenantId`: composição/revalidação (o motor valida posse de prof/serviço), `ReservasOcupadasPrisma` (`{tenantId, profissionalId, ...}` + status via relação `reserva`), guard (itens e seguidores por `{tenantId}`), `montarReservaPublica` (join `{id, tenantId}`), token por `findFirst({tenantId, token})`. Item lido **sempre** por `tenantId` + reserva pai do mesmo tenant, nunca só por `profissionalId`/`reservaId`. | posse prof/serviço `CalcularSlotsService.ts:54-68`; where com tenantId no provider `ReservasOcupadasProvider.ts:54-66`; enumeração de seguidores com tenantId `guard/...:114-118`; junção-modelo `ProfissionalServico` `schema.prisma:135-147`; token por `{tenantId,token}` (0003 `ConsultarReservaPorTokenService`) |
| Entitlement | Cadeia pública **inalterada**: `rateLimitPublicoLeitura → withTenant(slug) → ensureEntitlement("agendamento")` em todas as rotas; hold/confirmar sob `rateLimitPublicoCriacao`. Sem assinatura ativa/trial → 402. Público montado **antes** do privado (não engole `/public/*`). | cadeia `publicRoutes.ts:41-45`; limiter de criação `publicRoutes.ts:91,103`; ordem de mount `shared/http/routes.ts:24-25` |
| Superfície pública endurecida | **Validação forte da lista**: `itens.min(1).max(5)`, uuids, `inicio` datetime{offset}, honeypot `website` (max 0), revalidada no service (defesa em profundidade). **Revalidação server-side de cada item** por instante canônico (nunca confia no cliente). **Anti-abuso**: `incrementarPorIp` **por item** (`+= itens.length`) → teto em **slots ativos por IP** (não amplifica 5× — achado do guard); teto de 5 itens limita custo (5 revalidações + 5 locks). **Tudo-ou-nada** evita estado parcial. **Exposição mínima**: `ReservaPublica.itens` sem `bufferMin`/`tenantId`/`midiaKey`; totais do snapshot. | canonização `CriarHoldService.ts:56-77`; honeypot `publicRoutes.ts:92`; teto por IP (a mudar p/ por-item) `CriarHoldService.ts:101-110`; exposição `montarReservaPublica.ts:11-48` |

Ordem de middlewares (pública, herdada): `rateLimit → withTenant(slug) → ensureEntitlement("agendamento")`.

## Verificação de premissas

| Premissa | Status | Evidência / ação |
|----------|--------|------------------|
| `HoldStore` suporta N chaves arbitrárias (1 lock por item) | ✅ | interface por `chave` livre (`HoldStore.ts:10-16`); fake em memória idem (`HoldStoreMemoria.ts:18-43`) |
| Um `segredoHold` pode ser dono de N travas | ✅ | `tentarSegurar(chave, segredo, ttl)` grava o segredo por chave; `dono(chave)` compara (`HoldStore.ts:10-12`) |
| Prisma permite filtro aninhado por status da reserva pai a partir do item | ❌ **AÇÃO** | Exige **relação** `ReservaServico.reserva` (hoje `Reserva` não tem itens). Ação: modelar a relação `@relation(onDelete: Cascade)` (padrão `ProfissionalServico`, `schema.prisma:140-141`). |
| Motor reusável por item, sem `req` | ✅ | `CalcularSlotsService.execute({tenantId,...})` (`CalcularSlotsService.ts:46-52`) — já usado no hold single |
| Guard não muda de assinatura (call-sites intactos) | ✅ | `MudancaExpediente` continua expediente/bloqueio; só a materialização vira por-item (`guard/...:63-74`) |
| `container.ts` não precisa de registro novo | ✅ | services resolvidos on-demand (`publicRoutes.ts:93,109`); só tokens string registrados (`container.ts:21-24`) |
| `agendar` acumula lista no estado local | ✅ (ação de refactor) | estado `useState` em `AgendarPage.tsx:38-44`; mapa de erros único `format.ts:31-41` |
| Migração da `Reserva` existente (0003 já em staging) | ❌ **DECISÃO (gate)** | tabela `agendamento_reservas` existe (`migrations/20260710145010_reservas`). Ver Riscos: copiar 0003→1 item (retrocompatível) **ou** destrutiva (dev sem dado). |
| Padrão de teste HTTP com Prisma mockado + `HoldStore` fake | ✅ | `reservas.http.spec.ts` (`vi.hoisted`+`vi.mock` do client, `registerInstance("HoldStore", new HoldStoreMemoria())` antes do `createApp`) |

> Premissas ❌ são **tratadas**: a relação `ReservaServico↔Reserva` vira tarefa de schema; a
> migração da `Reserva` vira decisão explícita do gate (recomendação abaixo).

## Arquivos por app (criar/alterar)

### contracts (@aurea/contracts)
- **alterar** `packages/contracts/src/modules/agendamento/index.ts` — `permiteServicosRepetidos`
  em `AgendamentoConfigInput`; `ItemHoldInput`; `CriarHoldInput` (lista); `ItemReservaPublica`;
  `ReservaPublica` (itens + totais). Build antes de api/agendar.

### api (apps/api)
- **schema** `prisma/schema.prisma` — `model ReservaServico` (+ relação em `Reserva.itens`); remover
  `profissionalId`/`servicoId`/`inicio`/`fim` e o índice `[tenantId,profissionalId,inicio]` de
  `Reserva`; `permiteServicosRepetidos` em `AgendamentoConfig`.
- **migration** `prisma/migrations/<ts>_carrinho_reserva_itens/migration.sql` — create table
  `agendamento_reserva_servicos` (+ 3 índices + FK cascade), alter `agendamento_reservas` (drop
  colunas/índice), alter config (add coluna default false). **Passo de dados** conforme decisão do
  gate (copiar reservas 0003 → 1 item cada, ou destrutiva). **Parar o dev server antes** de
  `prisma migrate`/`generate` (Windows trava a engine — memória `seabratech-dev-env-migrations`).
- **reescrever** `services/reservas/CriarHoldService.ts` — N itens (composição, conflito
  intra-carrinho, revalidação por item, N locks tudo-ou-nada, snapshot, 1 reserva + N itens).
- **alterar** `services/reservas/ConfirmarReservaService.ts` — valida/libera N travas; `include:
  {itens}` **tanto no `findFirst` quanto no `update`** (ou re-fetch) antes de `montarReservaPublica`.
- **alterar** `services/reservas/montarReservaPublica.ts` — recebe a reserva **com `itens`**; monta
  `itens[]` + totais (snapshot). Passa a exigir `include:{itens}` de quem chama.
- **alterar** `services/reservas/ConsultarReservaPorTokenService.ts` e
  `CancelarReservaPorTokenService.ts` — `findFirst({tenantId, token}, include:{itens})` e usam o novo
  `montarReservaPublica` (achado do crítico: hoje chamam sem `itens` → quebrariam compile+runtime).
- **alterar** `publicRoutes.ts` — handler `POST /reservas/hold` passa `{ itens }` ao `CriarHoldService`
  (hoje destrutura `input.profissionalId/servicoId/inicio` singulares, `publicRoutes.ts:92-99`).
- **alterar** `services/slots/ReservasOcupadasProvider.ts` (impl Prisma) — lê `reservaServico`.
- **alterar** `services/guard/VerificarAgendamentosAfetadosService.ts` — materializa itens
  (`reservaServico.findMany` com filtro aninhado `reserva`). Call-sites **não mudam**.
- **alterar** `services/config/*` (Atualizar/Obter) e `configSelect` (`selects.ts:72-78`) —
  propagar `permiteServicosRepetidos`.
- **testes**: reescrever `reservas.http.spec.ts` (carrinho: 1 item retrocompat + N itens + erros de
  composição), `hold.spec.ts` (N locks tudo-ou-nada, conflito intra-carrinho, corrida), `ocupadas.spec.ts`
  (where por item + status via relação), `guard.spec.ts` (item de A dispara, B não), `publico.exposicao.spec.ts`
  (itens sem campo interno), `isolamento.spec.ts` (item/token cross-tenant → vazio/404). Padrão de
  setup atual mantido (`vi.hoisted`+`vi.mock`+`HoldStoreMemoria`).

### agendar (apps/agendar)
- **alterar** `src/lib/api/agendamento.ts` — `criarHold` manda `{ itens }` (tipo já de contracts).
- **alterar** `src/hooks/useAgendamento.ts` — `useCriarHold` com `CriarHoldInput` novo.
- **alterar** `src/pages/AgendarPage.tsx` — estado vira lista; passo "adicionar outro | finalizar";
  hold no finalizar; resumo com total; rótulos/tema 0008.
- **alterar** `src/pages/ReservaTokenPage.tsx` — renderiza `itens[]` + totais.
- **alterar** `src/lib/format.ts` — novos códigos de erro no mapa `MENSAGENS` (PT-BR).

### painel
- **Nenhum.** (`permiteServicosRepetidos` sem UI nesta feature; gestão da agenda é 0004.)

## Ordem de execução

1. **contracts** — DTOs (config flag, `ItemHoldInput`, `CriarHoldInput` lista, `ReservaPublica`
   itens/totais); `pnpm --filter @aurea/contracts build`.
2. **api** — (a) schema `ReservaServico` + relação + config flag; (b) migration (parar dev server) +
   `prisma:generate`; (c) `CriarHoldService` (composição/locks/snapshot) + `hold.spec.ts`;
   (d) `ConfirmarReservaService` (N locks); (e) `ReservasOcupadasPrisma` + `ocupadas.spec.ts`;
   (f) guard por-item + `guard.spec.ts`; (g) `montarReservaPublica` + `publico.exposicao.spec.ts`;
   (h) config flag (services + select); (i) `reservas.http.spec.ts` + `isolamento.spec.ts`;
   typecheck/lint/test.
3. **agendar** — api client + hook + `AgendarPage` (carrinho) + `ReservaTokenPage` (itens) +
   erros; build/typecheck.

Migration necessária. Buildar `@aurea/contracts` antes de api/agendar.

## Riscos / rollback

- **Migração da `Reserva` (decisão do gate):** a tabela existe (0003 em `staging`). **Recomendação:**
  migração **retrocompatível** — cria `agendamento_reserva_servicos`, `INSERT ... SELECT` das
  reservas existentes como 1 item cada (copiando `servicoId/profissionalId/inicio/fim`, e
  `duracaoMin/valorCentavos` via join no serviço), depois dropa as colunas antigas. Se o gate
  preferir simplicidade em dev, alternativa **destrutiva** (recriar limpa) — dev não tem dado de
  produção. Rollback = down migration recriando as colunas (perda dos itens > 1). **Decisão aberta.**
- **Contrato do hold é breaking (0003→0009):** `CriarHoldInput` vira `{itens[]}`. api + agendar
  sobem juntos e o consumidor é anônimo (sem app instalado) → sem versionamento. Custo real: reescrever
  os testes 0003 do hold. Registrado nas tarefas.
- **Corrida com N locks:** ordem determinística por chave evita deadlock; falha parcial libera as
  obtidas. Fronteira semiaberta `[inicio,fim)` reusa `intervalosSobrepoem` (0002) no conflito
  intra-carrinho e na ocupação. Teste de corrida fixa "carrinhos que compartilham item: só um segura".
- **Guard por-item = mais teste:** cobrir "invalida item de A, não de B" e "hold ativo conta,
  expirado não". Reusa 100% a projeção de fuso (`motor/tempo.ts`) — sem duplicar.
- **Snapshot parcial (nome ao vivo):** "nome mudou, preço não". Aceitável v1; alternativa (snapshot do
  nome no item) fica registrada — trivial de ligar depois (coluna a mais no item).
- **`permiteServicosRepetidos` sem UI:** default `false` no servidor; habilitar exige tela no painel
  (fora desta feature). Documentado.
- **Exposição pública:** teste de exposição mínima trava regressão (itens sem `tenantId`/`bufferMin`/
  `segredoHold`). Token só por `{tenantId, token}`.
- **Perf/abuso:** teto 5 itens × (1 motor + 1 lock); limiter de criação + teto por IP. Sem `SCAN`;
  ocupação lida do Postgres pelo índice `[tenantId, profissionalId, inicio]` do item.

# Tarefas — [0009] Carrinho — múltiplos serviços numa única reserva

> Branch `feat/agendamento-0009-carrinho-multiplos-servicos` **já criada** a partir da `staging`
> (0008 integrada). Ordem: **contracts → api → agendar** (painel intocado). Cada tarefa tem
> critério de aceite; as de módulo apontam a invariante que respeitam.

## contracts (@aurea/contracts)

- [x] **C1. `permiteServicosRepetidos` na config** — adicionar `permiteServicosRepetidos:
  z.boolean().default(false)` em `AgendamentoConfigInput` (`index.ts:166-173`). **Aceite:**
  `AgendamentoConfig` (derivado) expõe o campo; tipos compilam.
- [x] **C2. `ItemHoldInput` + `CriarHoldInput` (lista)** — novo `ItemHoldInput = { profissionalId:
  uuid, servicoId: uuid, inicio: datetime{offset} }`; `CriarHoldInput` vira `{ itens:
  z.array(ItemHoldInput).min(1).max(5), website: z.string().max(0).optional() }`. **Aceite:** hold
  vazio e com 6 itens falham no parse; honeypot preservado.
- [x] **C3. `ReservaPublica` com itens + totais** — novo `ItemReservaPublica = { servico: { nome,
  duracaoMin: int.positive(), valorCentavos: int.nonnegative() }, profissional: { nome }, inicio:
  datetime{offset}, fim: datetime{offset} }`; `ReservaPublica` remove `inicio`/`fim`/`servico`/
  `profissional` singulares e adiciona `itens: array(ItemReservaPublica).min(1)`, `duracaoTotalMin:
  int`, `valorTotalCentavos: int` (mantém `id`, `status`, `token`, `consumidor` nullable). **Aceite:**
  nenhum campo interno (`tenantId`/`segredoHold`/`bufferMin`); `ConfirmarReservaResponse` recompila.
- [x] **C4. Build** — `pnpm --filter @aurea/contracts build` sem erro; api e agendar enxergam os tipos novos.

## api

- [x] **A1. Schema — `ReservaServico` + `Reserva` portadora + config flag** — em `schema.prisma`:
  criar `model ReservaServico` (`id`, `tenantId`, `reservaId` + relação `reserva
  @relation(onDelete: Cascade)`, `servicoId`, `profissionalId`, `inicio`, `fim`, `duracaoMin`,
  `valorCentavos`, `ordem`; `@@index([tenantId])`, `@@index([tenantId, profissionalId, inicio])`,
  `@@index([tenantId, reservaId])`, `@@map("agendamento_reserva_servicos")`); remover de `Reserva`
  os campos `profissionalId`/`servicoId`/`inicio`/`fim` e o índice `[tenantId, profissionalId,
  inicio]`, adicionar `itens ReservaServico[]`; adicionar `permiteServicosRepetidos Boolean
  @default(false)` em `AgendamentoConfig`. **Aceite:** `prisma format`/`validate` ok. **Invariante:
  isolamento** (item carrega `tenantId` + índice, como `ProfissionalServico`).
- [x] **A2. Migration** — parar o dev server (Windows trava a engine); gerar
  `<ts>_carrinho_reserva_itens/migration.sql`: create table dos itens (+3 índices + FK cascade),
  add coluna na config (default false), e **migração destrutiva** (decisão do gate: ignora reservas
  0003 existentes — dev pode zerar; sem `INSERT ... SELECT`): drop das colunas antigas de
  `agendamento_reservas`. `prisma migrate dev` + `prisma:generate`. **Aceite:** migração aplica limpa em dev;
  client regenerado; `pnpm --filter @aurea/api build` compila com o schema novo.
- [x] **A3. `CriarHoldService` (reescrita p/ carrinho)** — recebe `itens[]`; valida composição
  (`CARRINHO_VAZIO`/`CARRINHO_CHEIO` 400; `SERVICO_REPETIDO` 400 salvo `config.permiteServicosRepetidos`);
  checa **conflito intra-carrinho** por profissional (`intervalosSobrepoem`, `CARRINHO_CONFLITANTE`
  409) antes dos locks; revalida **cada** item pelo motor (`SLOT_INDISPONIVEL` 409) e captura
  snapshot `duracaoMin`/`valorCentavos` via `findFirst({id, tenantId})`; adquire N locks **na ordem
  da chave**, mesmo `segredoHold`, tudo-ou-nada (`SLOT_EM_HOLD` 409 + libera obtidas);
  `incrementarPorIp` **por item** (`+= itens.length`; teto em **slots ativos por IP**, ~15 afinável —
  contar por hold amplificaria 5×) (`MUITOS_HOLDS` 429); cria 1 `Reserva(hold)` + N `ReservaServico`
  numa transação; devolve `{reservaId, expiraEm, segredoHold}`. **Aceite:** retorna `HoldCriado`
  íntegro. **Invariante: superfície** (revalidação server-side por instante canônico, tudo-ou-nada)
  **+ isolamento** (posse por `tenantId`).
- [x] **A4. `ConfirmarReservaService` (N travas)** — `findFirst({id, tenantId, status:hold},
  include:{itens})`; valida `expiraEm > agora`; exige `dono(chave)===segredoHold` para **todas** as
  chaves reconstruídas dos itens (`HOLD_EXPIRADO` 409); `update → confirmada` + dados do consumidor +
  `expiraEm:null` **com `include:{itens}`** (ou re-fetch) antes de `montarReservaPublica`; libera as N
  travas. **Aceite:** confirmar carrinho com 1 lock furado → 409 e nada vira `confirmada`; a
  `ReservaPublica` devolvida traz os itens. **Invariante: isolamento** (`{id, tenantId}`).
- [x] **A5. `ReservasOcupadasPrisma` sobre itens** — `prisma.reservaServico.findMany({ where:
  { tenantId, profissionalId, inicio:{lt:ate}, fim:{gt:de}, reserva:{ OR:[{status:confirmada},
  {status:hold, expiraEm:{gt:agora}}] } }, select:{inicio,fim} })`. **Aceite:** item de A não ocupa
  agenda de B; hold expirado não conta. **Invariante: isolamento** (`tenantId` no item + status via relação).
- [x] **A6. Guard `AGENDAMENTO_AFETADO` por item** — materializa `reservaServico.findMany` com
  filtro aninhado `reserva:{OR:[confirmada|hold&expiraEm>agora]}`, `inicio:{gte:agora}`, escopo por
  `profissionalId` (mantém `profissionaisAfetados`). Call-sites **inalterados**. **Aceite:** alterar
  expediente/bloqueio de A que invalide um item de A → 409, mesmo com outro item do carrinho em B.
  **Invariante: isolamento** (itens e seguidores por `{tenantId}`).
- [x] **A7. `montarReservaPublica` (itens + totais)** — recebe reserva com `itens`; por item junta
  nome de serviço/profissional ao vivo (`findFirst {id, tenantId}`) e usa snapshot para
  duração/valor; monta `itens[]` + `duracaoTotalMin`/`valorTotalCentavos`. **Aceite:** nunca expõe
  `tenantId`/`segredoHold`. **Invariante: superfície** (exposição mínima).
- [x] **A7b. Token-services + handler do hold (achado do crítico)** — `ConsultarReservaPorTokenService`
  e `CancelarReservaPorTokenService`: `findFirst({tenantId, token}, include:{itens})` antes de
  `montarReservaPublica` (hoje chamam sem itens → quebram). `publicRoutes.ts` handler
  `POST /reservas/hold`: passar `{ itens }` ao `CriarHoldService` (hoje destrutura campos
  singulares, `:92-99`). **Aceite:** `GET/POST /reservas/token/:token[/cancelar]` devolvem
  `ReservaPublica` com itens; hold aceita a lista. **Invariante: isolamento** (`{tenantId, token}`).
- [x] **A8. Config flag propagada** — `Atualizar/ObterConfigService` + `configSelect`
  (`selects.ts:72-78`) passam `permiteServicosRepetidos`. **Aceite:** default `false` quando ausente;
  round-trip do valor. **Invariante: isolamento** (config por `tenantId`).
- [x] **A9. Testes (Vitest)** — reescrever/estender:
  - `hold.spec.ts`: composição (vazio/6/repetido±flag), conflito intra-carrinho, revalidação por
    item, N locks tudo-ou-nada + corrida ("carrinhos que compartilham item: só um segura"), teto por IP 1×.
  - `reservas.http.spec.ts`: hold 1 item (retrocompat) + N itens (201); confirmar → `ReservaPublica`
    com itens/totais; erros de composição via HTTP; padrão `vi.hoisted`+`vi.mock`+`registerInstance("HoldStore", HoldStoreMemoria)`.
  - `ocupadas.spec.ts`: where por item + status via relação; A não ocupa B; expirado não conta.
  - `guard.spec.ts`: item de A dispara 409, item de B não; hold ativo conta, expirado não.
  - `publico.exposicao.spec.ts`: `itens[]` sem campo interno; totais do snapshot.
  - `isolamento.spec.ts`: item/token cross-tenant → vazio/404.
  **Aceite:** `pnpm --filter @aurea/api test` verde.

## painel
- Nenhuma tarefa (config `permiteServicosRepetidos` sem UI nesta feature; gestão da agenda é 0004).

## agendar
- [x] **G1. Cliente + hook** — `criarHold` (`lib/api/agendamento.ts`) manda `{ itens }`;
  `useCriarHold` (`hooks/useAgendamento.ts`) tipado com o `CriarHoldInput` novo. **Aceite:** compila
  com os tipos de contracts. **Endurecimento:** honeypot `website` continua enviado.
- [x] **G2. Carrinho em `AgendarPage`** — estado vira lista `itens[]` (cada item guarda o
  `ServicoPublico` + `ProfissionalPublico` + `inicio`); novo membro no union `Passo` (ex.:
  `"carrinho"`) com `onVoltar` próprio; após escolher horário, empurra o item e oferece "Adicionar
  outro ${rotulos.servico}" (volta ao passo serviço, **resetando só o rascunho** — serviço/
  profissional/slot em montagem — **sem** limpar a lista; cuidado com o reset atual de profissional
  ao trocar serviço, `AgendarPage.tsx:158-160`) | "Finalizar"; **hold só no finalizar** com
  `{ itens }` (honeypot `website` 1× aqui); atualizar/neutralizar o breadcrumb `Passos`
  (`:290-302`, hoje lê campos singulares e passaria a mentir); resumo "Seus ${rotulos.servicoPlural}"
  com total (soma via `reais`); ao exibir horário de cada item, usar o **offset embutido no ISO**
  (como `ReservaTokenPage.tsx:42`), não `slots.data.timezone`. **Aceite:** monta corte+barba (profs
  iguais e diferentes) num hold só, confirma e navega para `/reserva/:token`. **Endurecimento:** máx
  5 itens no cliente + trata erros novos.
- [x] **G3. `ReservaTokenPage` com itens** — renderiza `reserva.itens` (lista) + totais no lugar dos
  campos singulares (`:62-71`); pluraliza com os rótulos 0008; **incluir o subcomponente
  `Compartilhar`** (`:73-78,111-147`), que monta título/texto a partir de `r.servico.nome`/
  `r.profissional.nome`/`r.inicio` — redefinir para N itens; tratar itens em **dias diferentes** nas
  linhas Dia/Horário. **Aceite:** reserva de 2 itens (inclusive em dias distintos) exibe os 2 +
  total e compartilha texto coerente; cancelar libera a reserva inteira.
- [x] **G4. Mensagens de erro (PT-BR)** — mapa `MENSAGENS` (`lib/format.ts:31-41`) ganha
  `CARRINHO_CONFLITANTE`, `SERVICO_REPETIDO`, `CARRINHO_CHEIO`, `CARRINHO_VAZIO`. **Aceite:** cada
  erro mostra mensagem clara no banner `role="alert"`. **Endurecimento:** trata 409/400/429 do carrinho.

## Validação final (Definition of Done)
- [x] `pnpm typecheck` e `pnpm lint` sem novos erros em contracts/api/agendar.
- [x] `pnpm --filter @aurea/api test` verde (incl. os specs reescritos do carrinho) — 122 testes.
- [x] `pnpm --filter @aurea/contracts build` e `pnpm --filter @aurea/agendar build` ok.
- [x] Fluxo manual no `agendar` (Augusto): montar carrinho (2+ serviços, profissionais iguais e
  diferentes), finalizar, confirmar, consultar/cancelar por token; ver total e erros de composição.

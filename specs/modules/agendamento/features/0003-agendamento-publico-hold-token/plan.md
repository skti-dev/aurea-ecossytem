# Plano — [0003] Agendamento público — hold (Redis) + token self-service

> Investigação: mapeei o código real do módulo na mesma sessão (schema, `routes.ts`,
> `withTenant.ts`, `ensureEntitlement.ts`, `CalcularSlotsService.ts`, `motor/tempo.ts`,
> `ReservasOcupadasProvider.ts`, `VerificarAgendamentosAfetadosService.ts`, `container.ts`,
> `authRateLimiter.ts`, `slots.http.spec.ts`, `apps/agendar`). As citações abaixo são reais.
> Três apps tocados (**contracts → api → agendar**); painel intocado.

## Design técnico

Quatro peças que se encaixam nos pontos de extensão já preparados pela 0002/0007:

1. **Superfície pública** = novo `Router` com cadeia **sem** `ensureAuthenticated`.
2. **Entidade `Reserva`** = fonte de verdade da ocupação (confirmadas + holds ativos).
3. **Hold** = trava atômica no **Redis** (`SET NX`+TTL) na seção crítica; banco guarda o estado.
4. **Ligar os ganchos** = `ReservasOcupadasProvider` real + guard real (reuso de `motor/tempo.ts`).

### A superfície pública reaproveita o que já existe (não reimplementa)

`withTenant.ts:18-40` **já** ramifica: com `req.user` (privado) resolve o tenant do usuário;
**sem** `req.user` resolve por **slug** (`req.params.tenantSlug ?? x-tenant-slug`) e rejeita
tenant não-`ativo` com 404. `ensureEntitlement.ts:22` é **agnóstico de superfície** (só exige
`req.tenant`). Logo **não** há `withTenantPublic` a criar: basta um router público que **não**
aplica `ensureAuthenticated`. Como `app.ts:13-28` **não** tem parser global de JWT, em rota
pública `req.user` é **sempre `undefined`** (mesmo com cookie de sessão) → o ramo do slug é o
único alcançado. Duas condições de montagem, **travadas** (achados dos validadores):

- **(C1/IG2) Ordem de mount:** o `agendamentoRoutes` privado aplica `ensureAuthenticated` a
  **todo** o prefixo `/modules/agendamento` (`routes.ts:45-49`). O Express casa por prefixo +
  ordem de registro; se `publicRoutes` for montado **depois**, `/public/*` entra no privado e
  devolve **401** (falha fechada). **Obrigatório:** montar `publicRoutes` **antes** do
  `agendamentoRoutes` em `shared/http/routes.ts` (idealmente exportando ambos do módulo — N4),
  e **nenhuma** rota pública fora do `publicRoutes` (senão perde `ensureEntitlement`).
- **(C3) `mergeParams`:** o `publicRoutes` é montado em `.../public/:tenantSlug`; um sub-router
  Express **não** herda `:tenantSlug` sem `Router({ mergeParams: true })`. Sem isso, um GET
  direto pelo navegador (sem header `x-tenant-slug`) cairia em `TENANT_REQUIRED`. **Decisão:**
  `mergeParams: true` (path autoritativo, defesa em profundidade; o header segue funcionando).

```
routerPublico (mount /modules/agendamento/public/:tenantSlug)
  use( rateLimitPublico )                         [endurecimento — 1º, protege até o lookup]
  use( withTenant )                               [tenant do SLUG; 404 se inexistente/suspenso]
  use( ensureEntitlement("agendamento") )         [402 se sem assinatura ativa/trial]
  GET  /servicos            → ListarServicosPublicoService     (exposição mínima)
  GET  /profissionais       → ListarProfissionaisPublicoService(exposição mínima)
  GET  /slots               → CalcularSlotsService  (REUSO 0002; tenantId = req.tenant.id)
  POST /reservas/hold       → CriarHoldService       (revalida slot + SET NX + Reserva:hold)
  POST /reservas/:id/confirmar → ConfirmarReservaService (valida hold → confirmada + token)
  GET  /reservas/token/:token  → ConsultarReservaPorTokenService  ({tenantId, token})
  POST /reservas/token/:token/cancelar → CancelarReservaPorTokenService
```

O `GET /slots` público **instancia `CalcularSlotsService` e passa `tenantId: req.tenant!.id`**
(resolvido do slug) — idêntico ao uso privado em `routes.ts:159-165`, sem reimplementar cálculo.
A exposição mínima é garantida porque o motor **já** só devolve `{ inicio, fim }`.

### Entidade `Reserva` — fonte de verdade da ocupação

Segue as convenções do schema (sempre `tenantId` + `@@index`, sem FK a Tenant, `@@map`
snake_case, instantes como `DateTime` — como `Bloqueio.inicio/fim`):

```prisma
enum StatusReserva { hold  confirmada  cancelada }

model Reserva {
  id             String   @id @default(uuid())
  tenantId       String
  profissionalId String
  servicoId      String
  status         StatusReserva @default(hold)
  inicio         DateTime      // instante real (UTC no banco)
  fim            DateTime
  consumidorNome    String?    // preenchido no confirmar
  consumidorContato String?
  token          String   @unique       // self-service (opaco, crypto)
  expiraEm       DateTime?               // TTL do hold; null após confirmar
  createdAt      DateTime @default(now())
  updatedAt      DateTime @updatedAt
  @@index([tenantId])
  @@index([tenantId, profissionalId, inicio])   // consulta de ocupação por janela
  @@index([tenantId, status])
  @@map("agendamento_reservas")
}
```

`token @unique` é global por praticidade de índice, **mas toda leitura por token filtra por
`{ tenantId, token }`** (o slug do link fixa o tenant) — o token nunca é chave de acesso
cross-tenant. Ativa = `status = confirmada` **ou** (`status = hold` **e** `expiraEm > agora`).

### Hold — trava atômica no Redis, estado no banco

`CriarHoldService.execute({ tenantId, profissionalId, servicoId, inicio })`:
0. **(C2) Canoniza o instante:** parseia `inicio` (string ISO do cliente) para **instante
   numérico** (epoch ms) e deriva o **dia civil no fuso do tenant** (config `timezone`, via
   `hojeNoFuso`/luxon). Tudo abaixo usa o instante **canônico**, nunca a string crua — assim
   `2026-07-11T09:00:00Z` e `...-03:00` para o mesmo instante batem na **mesma** chave.
1. **Revalida o slot no servidor** (não confia no cliente): chama `CalcularSlotsService` para
   o **dia civil** de `inicio` (no fuso do tenant) e confere que o instante canônico está
   entre os slots livres — **comparação por instante numérico, nunca por igualdade de string**
   (respeita expediente, antecedência, bloqueios **e** ocupação real via o provider já ligado).
   Não está → 409 `SLOT_INDISPONIVEL`. Deriva `fim = inicio + servico.duracaoMin`.
2. **Trava atômica:** `HoldStore.tentarSegurar(chave, segredo, ttl)` onde
   `chave = hold:{tenantId}:{profissionalId}:{instanteCanonicoMs}` → `SET chave segredo NX PX
   ttl`. Falhou (`NX`) → 409 `SLOT_EM_HOLD`. (Chave por ms canônico fecha o buraco de formatos
   ISO distintos apontarem para o mesmo instante.)
3. **Anti-abuso:** `HoldStore.incrementarPorIp(ipHash, ttl)` (contador com TTL); acima do teto
   → 429 `MUITOS_HOLDS` (e libera a trava do passo 2).
4. Cria `Reserva { status: hold, inicio, fim, expiraEm: agora+ttl, token: cryptoToken() }`
   com `tenantId`. Devolve `{ reservaId, expiraEm }` + o `segredoHold` (para confirmar).

`ConfirmarReservaService.execute({ tenantId, reservaId, nome, contato, segredoHold })`:
- `findFirst({ id: reservaId, tenantId, status: hold })` (isolamento). Ausente → 404/410.
- Valida no Redis que a chave do slot **ainda pertence** ao `segredoHold` e `expiraEm > agora`;
  senão → 409 `HOLD_EXPIRADO`.
- `update` → `status: confirmada`, grava `consumidorNome/Contato`, `expiraEm: null`.
- Libera a trava efêmera (o slot passa a ser protegido pela reserva confirmada no banco).
- Devolve `{ token, reserva: ReservaPublica }`.

**Expiração natural:** sem job. A trava Redis some no TTL; a `Reserva` status=`hold` com
`expiraEm` no passado não é contada como ocupada (filtro do provider). (Limpeza física de
linhas expiradas é evolução futura — não afeta correção.)

**Modo de falha do Redis: fail-closed** no hold (Redis fora → 503/erro; não segurar significa
não deixar agendar às cegas). Diferente do fail-open dos feriados (0002): aqui a corrida é o ponto.

### Ligar o gancho #1 — `ReservasOcupadasProvider` real

Troca `ReservasOcupadasNoOp` por `ReservasOcupadasPrisma` (mesmo token `"ReservasOcupadasProvider"`
em `container.ts:19`). Implementa `ocupados(ctx)` (`CalcularSlotsService.ts:133-138` já chama):

```ts
prisma.reserva.findMany({ where: {
  tenantId: ctx.tenantId,
  profissionalId: ctx.profissionalId,
  inicio: { lt: ctx.ate }, fim: { gt: ctx.de },
  OR: [ { status: "confirmada" },
        { status: "hold", expiraEm: { gt: this.relogio.agora() } } ],
}})  // → mapeia cada { inicio, fim } para IntervaloOcupado (mesma conversão dos bloqueios)
```

Isolamento: **sempre** `tenantId` no `where`. Retorna o mesmo tipo `IntervaloOcupado` que
`gerarSlots` já consome (`motor/gerarSlots.ts`), então o motor desconta sem mudança.

### Ligar o gancho #2 — guard `AGENDAMENTO_AFETADO` real

`VerificarAgendamentosAfetadosService.execute(ctx)` deixa de ser no-op. **Decisão travada:**
checagem **antes da escrita**, recebendo o **estado proposto** (as faixas que o mutador está
prestes a gravar / o bloqueio proposto). Materializa as reservas **ativas e futuras** do escopo
afetado e as compara com o proposto **reusando `motor/tempo.ts`** — sem duplicar projeção:

- **Escopo afetado:**
  - específico / trocar modo (`profissionalId != null`) → reservas daquele profissional;
  - geral (`profissionalId == null`) → reservas dos profissionais com `segueExpedienteGeral = true`;
  - bloqueio (`profissionalId` id|null) → reservas do profissional | de todos.
- **(IG1) Enumeração de seguidores com `tenantId`:** no caso geral, a query que lista os
  seguidores (`prisma.profissional.findMany({ where: { tenantId, segueExpedienteGeral: true } })`)
  **carrega `tenantId`** — mesma armadilha da 0007 (`ResolverExpedienteEfetivoService.ts:15-16`:
  ler o geral só por `profissionalId: null` traria todos os tenants). **Ambas** as queries — a
  de seguidores **e** a de reservas — filtram por `{ tenantId }`. Travado por `guard.spec.ts`.
- **Reservas ativas futuras:** `{ tenantId, profissionalId ∈ escopo, inicio ≥ agora,
  status: confirmada | (hold & expiraEm>agora) }`.
- **Comparação (reuso):** para cada reserva, projeta as **faixas propostas** do dia via
  `projetarLocalNoFuso(dataDaReserva, "HH:mm", tz)` e verifica que `[inicio, fim)` está
  **coberto** por alguma faixa; e que **não** sobrepõe o **bloqueio proposto**
  (`intervalosSobrepoem`). Alguma reserva não cabe → `AppError("...", 409, "AGENDAMENTO_AFETADO")`.
  (Só a checagem de **cobertura** é comparação numérica nova, trivial; a lógica de fuso é 100%
  reuso — o "não duplicar" se sustenta.)

**Call-sites:** os 3 atuais + **novo** em `CriarBloqueioService` (hoje não chama o guard) para
"bloqueio sobre reserva marcada = 409". O **estado proposto** que cada um passa:
- `DefinirExpedienteGeralService.ts:27` e `DefinirDisponibilidadeService.ts:29` — já têm as
  `faixas` do payload em mãos.
- `CriarBloqueioService.ts:20-21` — já tem `input` com `inicio/fim/profissionalId`.
- **(C5) `AlternarModoExpedienteService`** — **cuidado:** hoje o geral só é lido no ramo `else`
  (`:53`), **depois** da chamada atual do guard (`:38`). Ao voltar ao geral (`segueGeral=true`)
  o expediente efetivo do profissional **passa a ser o geral** → o service deve **ler o geral
  antes** de chamar o guard e passá-lo como estado proposto (nos dois sentidos do toggle).
Atualizar os testes no-op da 0007 para o comportamento real.

> **Por que não checar dentro da transação (pós-escrita)?** Exigiria threading do client de
> `$transaction` por `ResolverExpedienteEfetivoService` (que usa o Prisma injetado e leria o
> estado **pré**-mudança), refatorando o resolver. Checar antes com o payload proposto é menos
> invasivo e igualmente correto (o mutador já tem as faixas em mãos). Alternativa registrada.

### Redis atrás de abstração (padrão do `FeriadosProvider`)

- `interface HoldStore { tentarSegurar(chave, segredo, ttlMs): Promise<boolean>;
  liberar(chave, segredo): Promise<void>; incrementarPorIp(ipHash, ttlMs): Promise<number>; }`
- `RedisHoldStore` (impl `ioredis`, `SET NX PX`, `INCR`+`EXPIRE`; `liberar` com checagem de
  dono via Lua/`GETDEL` compare). Singleton no container, lê `REDIS_URL`. **(C4/FA5)** usa
  `ioredis` com **`lazyConnect: true`** — a api sobe sem Redis; o socket só abre no 1º hold
  (fail-closed morde só ali). O default local de `REDIS_URL` mantém `env.parse` verde.
- `HoldStoreMemoria` (fake determinístico) para os testes — **sem subir Redis** (espelha o
  `FeriadosProvider` fake). Token DI `"HoldStore"`. **(C4) Fiação de teste obrigatória:** todo
  spec HTTP que toca hold **sobrescreve** o registro `"HoldStore"` com `HoldStoreMemoria`
  **antes** do `createApp()` (padrão `slots.http.spec.ts:13-29`) — senão o `resolve` lazy do
  `CriarHoldService` construiria o `RedisHoldStore` e abriria socket real, travando o teste.

## Mudanças no contrato (@aurea/contracts)

Em `packages/contracts/src/modules/agendamento/index.ts` (seção nova "Agendamento público"):

- `ServicoPublico = z.object({ id: uuid, nome, descricao: z.string().nullish(), duracaoMin:
  z.number().int().positive(), valorCentavos: z.number().int().nonnegative() })` — **sem**
  `bufferMin`/`midiaKey`/`ativo`/`tenantId`.
- `ProfissionalPublico = z.object({ id: uuid, nome: z.string() })`.
- `StatusReserva = z.enum(["hold","confirmada","cancelada"])`.
- `ContatoConsumidor` embutido: `nome: z.string().min(2).max(120)`, `contato:
  z.string().min(5).max(160)` (e-mail **ou** telefone; validação forte no servidor).
- `CriarHoldInput = z.object({ profissionalId: uuid, servicoId: uuid, inicio:
  z.string().datetime({ offset: true }), website: z.string().max(0).optional() })` —
  `website` é **honeypot** (deve vir vazio; preenchido = bot → 400).
- `HoldCriado = z.object({ reservaId: uuid, expiraEm: z.string().datetime({ offset: true }),
  segredoHold: z.string() })`.
- `ConfirmarReservaInput = z.object({ nome, contato, segredoHold: z.string() })`.
- `ReservaPublica = z.object({ id: uuid, status: StatusReserva, inicio, fim, servico:
  z.object({ nome, duracaoMin }), profissional: z.object({ nome }), consumidor:
  z.object({ nome, contato }).nullish(), token: z.string() })` — **nunca** `tenantId`/`segredoHold`.
- **Reuso 0002:** `ConsultarSlotsQuery`, `Slot`, `SlotsDoDia`, `ConsultarSlotsResponse`.

Buildar `@aurea/contracts` antes de api e agendar.

## Verificação das invariantes (evidências)

| Invariante | Como é garantida nesta feature | Evidência (arquivo:linha / decisão) |
|-----------|-------------------------------|-------------------------------------|
| Isolamento por tenant | Público resolve o tenant **só pelo slug** (`withTenant` ramo anônimo). `Reserva` tem `tenantId` + `@@index`. **Toda** query de reserva, o `ReservasOcupadasPrisma` e o guard usam `{ tenantId, ... }`; token por `findFirst({ tenantId, token })`, nunca `findUnique({ token })`. `profissionalId`/`servicoId` validados por `findFirst({ id, tenantId })` (já no motor). Cross-tenant → 404/vazio. | `withTenant.ts:18-40` (ramo slug); `CalcularSlotsService.ts:54-68` (posse → 404); convenção de schema `schema.prisma:80-83`; armadilha do geral sem `tenantId` (0007 `plan.md:129`) |
| Entitlement | Router público aplica `withTenant → ensureEntitlement("agendamento")` a **todas** as rotas públicas (leitura e escrita), **nenhuma** rota pública fora dele. Sem assinatura ativa/trial → 402. **(C1)** `publicRoutes` montado **antes** do privado (senão o prefixo privado engole `/public/*` em 401 — falha fechada). | `ensureEntitlement.ts:22` (`assertAtiva`); cadeia herdada de `routes.ts:45-49` porém **sem** `ensureAuthenticated`; mount em `shared/http/routes.ts:15` |
| Superfície pública endurecida | 1ª `public/*` do projeto: `rateLimitPublico` (por IP, apertado em hold/confirmar) modelado em `authRateLimiter.ts`; zod forte em toda entrada **incl. params de path** (`reservaId` uuid — IG3); **anti-abuso** = honeypot (`website`) + teto de holds ativos por IP (contador Redis TTL); **exposição mínima** (DTOs públicos sem campos internos; motor só devolve `{inicio,fim}`); hold **revalida o slot no servidor** por instante canônico (C2). Dois oráculos residuais aceitos (ver Riscos). | `authRateLimiter.ts` (template, `RATE_LIMITED`/429); `invariantes.md:26-33`; DTOs `ServicoPublico`/`ReservaPublica` (sem `tenantId`) |

Ordem de middlewares (pública): `rateLimit → withTenant(slug) → ensureEntitlement("agendamento")`
— coerente com `invariantes.md:37` (rate-limit é endurecimento, aplicado antes do lookup).

## Verificação de premissas

| Premissa | Status | Evidência / ação |
|----------|--------|------------------|
| `withTenant` resolve tenant por slug sem auth | ✅ | `withTenant.ts:18-40` (ramo anônimo `resolvePorSlug`) |
| `ensureEntitlement` funciona sem `req.user` (só exige `req.tenant`) | ✅ | `ensureEntitlement.ts` (usa `req.tenant.id`) |
| `Tenant.slug` existe e é único | ✅ | `schema.prisma:37` (`slug String @unique`) |
| `CalcularSlotsService` é reusável com `tenantId` string (sem `req`) | ✅ | `CalcularSlotsService.ts:46-52` (arg `tenantId: string`) |
| Ponto de extensão de ocupação existe e é chamado | ✅ | `ReservasOcupadasProvider.ts` (interface+no-op); chamada em `CalcularSlotsService.ts:133-138` |
| `motor/tempo.ts` exporta projeção + overlap reutilizáveis | ✅ | `projetarLocalNoFuso`, `instanteISO`, `intervalosSobrepoem` (`tempo.ts`) |
| Guard existe com erro 409 reservado e 3 chamadores | ✅ | `VerificarAgendamentosAfetadosService.ts`; chamado em Definir(Geral/Disp)/AlternarModo |
| `express-rate-limit` + template disponíveis | ✅ | `apps/api/package.json`; `authRateLimiter.ts` |
| supertest + padrão de teste HTTP c/ Prisma mockado | ✅ | `slots.http.spec.ts:1-56` (`vi.hoisted`+`vi.mock`, `createApp`) |
| `apps/agendar` tem cliente com `x-tenant-slug` | ✅ | `apps/agendar/src/lib/api.ts` (`apiDoTenant`) |
| **Redis / client** disponível na api | ❌ **AÇÃO** | Nada de Redis no repo. Ação: `pnpm --filter @aurea/api add ioredis`; serviço no `docker-compose`; `REDIS_URL` em `env.ts`; `HoldStore` + fake para testes. |
| Entidade `Reserva` para ligar os ganchos | ❌ **AÇÃO (é o núcleo desta feature)** | Não existe. Ação: modelo Prisma + migration; ganchos passam a lê-la. |
| `react-router` montado em `apps/agendar` | ❌ **AÇÃO** | Dep presente, mas `App.tsx` é scaffold sem rotas. Ação: montar router por slug + telas. |

> As premissas ❌ são **tratadas** como tarefas explícitas (Redis, `Reserva`+migration, router
> do agendar), não ignoradas.

## Arquivos por app (criar/alterar)

### contracts (@aurea/contracts)
- **alterar** `packages/contracts/src/modules/agendamento/index.ts` — `ServicoPublico`,
  `ProfissionalPublico`, `StatusReserva`, `CriarHoldInput` (+honeypot), `HoldCriado`,
  `ConfirmarReservaInput`, `ReservaPublica`.

### api (apps/api)
- **dep** — `ioredis`.
- **infra** — `docker-compose.yml`: serviço `redis` (`redis:7-alpine`, porta host dedicada);
  `src/env.ts`: `REDIS_URL: z.string().url()` (com default local).
- **schema** — `prisma/schema.prisma`: `enum StatusReserva` + `model Reserva`;
  `prisma/migrations/<ts>_reservas/migration.sql` (create type + create table + índices).
- **criar** `src/modules/agendamento/services/reservas/HoldStore.ts` — interface + token DI.
- **criar** `src/modules/agendamento/services/reservas/RedisHoldStore.ts` — impl `ioredis`
  (`SET NX PX`, `INCR`/`EXPIRE`, `liberar` com checagem de dono). Fail-closed.
- **criar** `src/modules/agendamento/services/reservas/HoldStoreMemoria.ts` — fake p/ testes.
- **criar** `src/modules/agendamento/services/reservas/CriarHoldService.ts` — revalida slot
  (reusa `CalcularSlotsService`), `SET NX`, teto por IP, cria `Reserva:hold`. Isolamento por `tenantId`.
- **criar** `src/modules/agendamento/services/reservas/ConfirmarReservaService.ts` — valida
  hold (dono+validade), `→ confirmada` + token, libera trava. `{ id, tenantId, status: hold }`.
- **criar** `src/modules/agendamento/services/reservas/ConsultarReservaPorTokenService.ts` —
  `findFirst({ tenantId, token })` → `ReservaPublica`.
- **criar** `src/modules/agendamento/services/reservas/CancelarReservaPorTokenService.ts` —
  `{ tenantId, token }` → `status: cancelada`.
- **criar** `src/modules/agendamento/services/publico/ListarServicosPublicoService.ts` e
  `ListarProfissionaisPublicoService.ts` — exposição mínima (mapeiam p/ DTOs públicos, sem `tenantId`).
- **substituir** `src/modules/agendamento/services/slots/ReservasOcupadasProvider.ts` — nova
  impl `ReservasOcupadasPrisma` (mantém a interface; lê `Reserva` confirmadas + holds ativos,
  **sempre** `tenantId`). Remover/depreciar o `NoOp`.
- **alterar** `src/modules/agendamento/services/guard/VerificarAgendamentosAfetadosService.ts`
  — checagem real (materializa reservas via `motor/tempo.ts`; 409 `AGENDAMENTO_AFETADO`).
- **alterar** os 3 chamadores do guard (passar estado proposto) + **novo** call-site em
  `services/disponibilidade/CriarBloqueioService.ts`.
- **criar** `src/modules/agendamento/http/rateLimitPublico.ts` — limiter por IP (modelo
  `authRateLimiter.ts`), mais apertado para hold/confirmar.
- **criar** `src/modules/agendamento/publicRoutes.ts` — `Router({ mergeParams: true })` público
  com a cadeia `rateLimit → withTenant → ensureEntitlement("agendamento")` e as rotas listadas.
  **Parse zod de toda entrada, inclusive os params de path** (`reservaId`/`token` como `uuid`/
  string não-vazia — IG3).
- **alterar** `src/shared/http/routes.ts` — montar `publicRoutes` em
  `/modules/agendamento/public/:tenantSlug` **antes** do `agendamentoRoutes` privado (C1).
- **alterar** `src/container.ts` — registrar `"HoldStore"` (RedisHoldStore singleton) e trocar
  `"ReservasOcupadasProvider"` para `ReservasOcupadasPrisma`.
- **alterar** `src/modules/agendamento/services/selects.ts` (**já existe** — exporta
  `faixaSelect`/`profissionalSelect`/`bloqueioSelect`/`mapProfissional`; **adicionar**, não
  recriar) — `reservaPublicaSelect` + mapeadores (nunca expõem `tenantId`/`segredoHold`).
- **criar/alterar** testes (ver tasks): `reservas.http.spec.ts` (rotas públicas),
  `hold.spec.ts` (corrida), `ocupadas.spec.ts` (provider real + where-clause), `guard.spec.ts`
  (409 real + no-op→real), `publico.exposicao.spec.ts` (exposição mínima), `isolamento.spec.ts`
  (cross-tenant/token de outro tenant).

### agendar (apps/agendar)
- **alterar** `src/App.tsx` + **criar** `src/routes.tsx` — router por slug (`/:tenantSlug`,
  `/:tenantSlug/reserva/:token`).
- **criar** `src/lib/api/agendamento.ts` — chamadas públicas via `apiDoTenant(slug)`.
- **criar** `src/hooks/` — `useServicosPublico`, `useProfissionaisPublico`, `useSlotsPublico`,
  `useHold`, `useConfirmarReserva`, `useReservaPorToken`, `useCancelarReserva`.
- **criar** `src/pages/` — `AgendarPage` (serviço→profissional→dia/horário→dados→confirmar),
  `ReservaConfirmadaPage` (mostra token), `ReservaTokenPage` (consultar/cancelar).
- Tratamento de **429/4xx** com mensagens PT-BR; honeypot invisível no form.

### painel
- Nenhum (gestão da agenda é 0004).

## Ordem de execução

1. **contracts** — DTOs públicos + reuso 0002; `pnpm --filter @aurea/contracts build`.
2. **api** — (a) dep `ioredis` + `docker-compose` redis + `REDIS_URL`; (b) schema `Reserva`
   + migration + `prisma:generate`; (c) `HoldStore` (interface + Redis + fake); (d)
   `ReservasOcupadasPrisma` (troca no-op) + testes de where-clause; (e) serviços de reserva
   (hold, confirmar, token) + serviços públicos de catálogo; (f) guard real + refactor dos
   4 call-sites + testes; (g) `rateLimitPublico` + `publicRoutes` + mount + `container.ts`;
   (h) testes HTTP públicos (incl. rate-limit, entitlement 402, isolamento, corrida).
3. **agendar** — router por slug + hooks + telas + tratamento de erro.

Migration necessária (`Reserva` + enum). Buildar `@aurea/contracts` antes de api/agendar.

## Riscos / rollback

- **Redis (dep+infra novas):** confinado atrás de `HoldStore`; testes com fake sem rede.
  Rollback = remover dep, serviço do compose, env, e os arquivos de reserva. **Fail-closed**
  no hold (decisão do gate). Deploy manual precisa provisionar Redis.
- **Guard real muda assinatura + ganha call-site:** refatorar 3 chamadores + `CriarBloqueio`
  e atualizar os testes no-op da 0007. Rollback isolado (voltar o guard a no-op reabre a
  dívida — não recomendado). Coberto por testes dedicados.
- **Entitlement fecha self-service quando assinatura caduca:** decisão do gate (estrito vs
  exceção p/ cancelar). Default do plano: **estrito** (superfície pública inteira fecha).
- **Overbooking:** mitigado por `SET NX` (corrida) + revalidação no confirmar + provider real
  descontando holds/confirmadas. Teste de corrida fixa "só um confirma".
- **Fronteira semiaberta:** reusa `intervalosSobrepoem` `[inicio,fim)` da 0002 (sem duplicar).
- **Exposição pública:** DTOs públicos auditados (sem `tenantId`/`segredoHold`/`bufferMin`);
  teste de exposição mínima trava regressão. Token só por `{ tenantId, token }`.
- **`apps/agendar` do zero:** primeira tela real; manter mobile-first e reusar `@aurea/ui`.
- **Residuais aceitos (não são vazamento cross-tenant; registrados para o gate):**
  - **Oráculo 402-vs-404:** slug inexistente/suspenso → 404 `TENANT_NOT_FOUND`; slug existente
    sem assinatura → 402. Distingue "existe" de "não existe", mas o **slug é público por
    design** (é o link) — vaza só o status de assinatura de um slug já conhecido. Mitigado pelo
    rate-limit. Baixa sensibilidade.
  - **Oráculo de ocupação:** com o provider real ligado, `GET /slots` reflete ocupação; poluir
    a rota revela **quais instantes somem** (que *alguém* reservou), **sem** identidade/nome/
    dado de outro tenant — intrínseco a qualquer agenda (mostrar o livre revela o ocupado). A
    resposta segue só `{ inicio, fim }` livres. Residual aceitável.
- **Guard fora da config (limitação v1):** `AtualizarConfigService` não chama o guard —
  mudar `timezone`/`atendeFeriadosNacionais`/`antecedenciaMaxDias` pode invalidar reserva sem
  disparar 409. Correto per escopo (0003 lista só os 4 pontos de expediente/bloqueio);
  documentado como evolução futura.

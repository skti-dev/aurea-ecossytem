# Tarefas — [0003] Agendamento público — hold (Redis) + token self-service

> Primeira tarefa de cada app: estar na branch `feat/0003-agendamento-publico-hold-token` a
> partir da `sprint-NN` de maior número (⚠️ **decidir a branch-base no gate**; ver plano).
> Ordem global: **contracts → api → agendar**. `painel` não é tocado.
> Cada tarefa: **[ ] descrição — aceite: … — invariante: …**

## contracts (@aurea/contracts)
- [ ] Adicionar em `src/modules/agendamento/index.ts` (seção "Agendamento público"):
      `ServicoPublico` (sem `bufferMin`/`midiaKey`/`ativo`/`tenantId`), `ProfissionalPublico`
      (`id`, `nome`), `StatusReserva` (`hold|confirmada|cancelada`), `CriarHoldInput`
      (`profissionalId`, `servicoId`, `inicio` datetime+offset, `website` honeypot `max(0)`),
      `HoldCriado` (`reservaId`, `expiraEm`, `segredoHold`), `ConfirmarReservaInput`
      (`nome`, `contato`, `segredoHold`), `ReservaPublica` (sem `tenantId`/`segredoHold`).
      Reuso de `ConsultarSlotsQuery`/`Slot`/`SlotsDoDia`/`ConsultarSlotsResponse` (0002). —
      **aceite:** exportados e `pnpm --filter @aurea/contracts build` verde. — invariante:
      **endurecimento (exposição mínima)**

## api — infra & schema
- [ ] Adicionar dep `ioredis` a `apps/api`. — **aceite:** compila; nada fora de
      `services/reservas/` importa `ioredis`. — invariante: —
- [ ] `docker-compose.yml`: serviço `redis` (`redis:7-alpine`, porta host dedicada, ex.
      `6380:6379`); `src/env.ts`: `REDIS_URL` (zod, default local). — **aceite:**
      `docker compose up -d redis` sobe; `env` valida. — invariante: —
- [ ] `prisma/schema.prisma`: `enum StatusReserva` + `model Reserva` (`tenantId`,
      `profissionalId`, `servicoId`, `status`, `inicio/fim DateTime`, `consumidorNome/Contato?`,
      `token @unique`, `expiraEm?`, timestamps, `@@index([tenantId])`,
      `@@index([tenantId, profissionalId, inicio])`, `@@index([tenantId, status])`,
      `@@map("agendamento_reservas")`) + migration `<ts>_reservas`. — **aceite:** `migrate:dev`
      aplica; `prisma:generate` ok; sem alterar tabelas existentes. — invariante: **isolamento**

## api — hold store (Redis atrás de abstração)
- [ ] `services/reservas/HoldStore.ts` — interface `{ tentarSegurar(chave,segredo,ttlMs),
      liberar(chave,segredo), incrementarPorIp(ipHash,ttlMs) }` + token DI `"HoldStore"`. —
      **aceite:** interface pura, sem `ioredis`. — invariante: —
- [ ] `services/reservas/RedisHoldStore.ts` — impl `ioredis` com **`lazyConnect: true`**
      (`SET NX PX`; `INCR`+`EXPIRE`; `liberar` checando dono via `GETDEL`/Lua). **Fail-closed**
      (Redis fora → erro no hold; api sobe sem Redis). — **aceite:** `tentarSegurar` retorna
      `false` em chave já tomada; api boota sem Redis. — invariante: **endurecimento (anti-corrida)**
- [ ] `services/reservas/HoldStoreMemoria.ts` — fake determinístico p/ testes (sem rede). —
      **aceite:** usado nos specs de corrida. — invariante: —

## api — ligar o gancho #1 (ocupação real)
- [ ] Substituir `services/slots/ReservasOcupadasProvider.ts` no-op por `ReservasOcupadasPrisma`
      (mesma interface `ocupados(ctx)`): lê `Reserva` `where { tenantId, profissionalId,
      inicio<ate, fim>de, OR:[{status:confirmada},{status:hold, expiraEm>agora}] }`; mapeia p/
      `IntervaloOcupado`. Trocar o registro em `container.ts:19`. — **aceite:** where **sempre**
      com `tenantId`; teste prova que hold ativo/confirmada some dos slots e hold expirado não.
      — invariante: **isolamento**

## api — serviços de reserva (superfície pública)
- [ ] `services/reservas/CriarHoldService.ts` — **(C2)** canoniza `inicio` para **instante
      numérico (ms)** e deriva o **dia civil no fuso do tenant**; revalida como slot livre via
      `CalcularSlotsService` por **igualdade de instante, nunca de string** (senão 409
      `SLOT_INDISPONIVEL`); `fim = inicio + duracaoMin`; `HoldStore.tentarSegurar` com **chave
      por ms canônico** (falha → 409 `SLOT_EM_HOLD`); `incrementarPorIp` (acima do teto → 429
      `MUITOS_HOLDS` + libera); cria `Reserva:hold` com `tenantId`, `token` (não-nulo),
      `expiraEm`. Honeypot preenchido → 400. — **aceite:** dois holds no mesmo `(prof,instante)`
      **mesmo com ISO em formatos diferentes** → só um cria; where com `tenantId`. — invariante:
      **isolamento + endurecimento**
- [ ] `services/reservas/ConfirmarReservaService.ts` — `findFirst({ id, tenantId, status:hold })`
      (senão 404/410); valida no Redis dono (`segredoHold`) + `expiraEm>agora` (senão 409
      `HOLD_EXPIRADO`); `→ confirmada`, grava consumidor, `expiraEm:null`, libera trava; devolve
      `{ token, reserva }`. — **aceite:** confirmar hold expirado/de outro tenant falha. —
      invariante: **isolamento**
- [ ] `services/reservas/ConsultarReservaPorTokenService.ts` — `findFirst({ tenantId, token })`
      → `ReservaPublica` (via `reservaPublicaSelect`, sem `tenantId`/`segredoHold`). —
      **aceite:** token de outro tenant (slug de A) → 404. — invariante: **isolamento**
- [ ] `services/reservas/CancelarReservaPorTokenService.ts` — `{ tenantId, token }` → `cancelada`
      (libera horário). Cancelar já cancelada não erra destrutivamente. — **aceite:** slot volta
      a ser oferecido após cancelar; cross-tenant → 404. — invariante: **isolamento**
- [ ] `services/publico/ListarServicosPublicoService.ts` + `ListarProfissionaisPublicoService.ts`
      — `where { tenantId, ativo:true }`; mapeiam p/ DTOs públicos (exposição mínima). —
      **aceite:** resposta **sem** `bufferMin`/`tenantId`/campos internos. — invariante:
      **isolamento + endurecimento (exposição mínima)**
- [ ] `services/selects.ts` (**alterar** — já existe; **adicionar** sem recriar) —
      `reservaPublicaSelect` + mapeadores que **nunca** expõem `tenantId`/`segredoHold`. —
      **aceite:** teste de exposição trava os campos; selects existentes intocados. —
      invariante: **endurecimento**

## api — ligar o gancho #2 (guard real)
- [ ] `services/guard/VerificarAgendamentosAfetadosService.ts` — checagem real: materializa
      reservas ativas futuras do escopo (`{ tenantId, profissionalId∈escopo, inicio≥agora,
      status: confirmada|(hold&expiraEm>agora) }`) e compara com o **estado proposto** via
      `projetarLocalNoFuso` + `intervalosSobrepoem` (**reuso de `motor/tempo.ts`, sem
      duplicar**); reserva que não cabe → `AppError(409,"AGENDAMENTO_AFETADO")`. Caso geral
      (`profissionalId:null`): **(IG1)** enumera seguidores com
      `findMany({ where: { tenantId, segueExpedienteGeral: true } })` — `tenantId` **na query
      de seguidores E na de reservas**. — **aceite:** **as duas** queries com `tenantId`;
      projeção reaproveitada (sem nova função de fuso). — invariante: **isolamento**
- [ ] Refatorar os 3 chamadores (`DefinirExpedienteGeralService`, `DefinirDisponibilidadeService`,
      `AlternarModoExpedienteService`) p/ passar o **estado proposto**; adicionar **novo**
      call-site em `CriarBloqueioService` (bloqueio sobre reserva marcada → 409). **(C5)** o
      `AlternarModo` deve **ler o geral antes** de chamar o guard (hoje só lê no ramo `else`,
      pós-guard) e passá-lo como proposto nos dois sentidos do toggle. Atualizar os testes
      no-op da 0007. — **aceite:** mutação de expediente/bloqueio que invalida reserva marcada
      → 409; sem reserva afetada → passa; toggle de modo cobre os dois sentidos. — invariante: —

## api — superfície pública (router + endurecimento)
- [ ] `http/rateLimitPublico.ts` — limiter por IP (modelo `authRateLimiter.ts`,
      `RATE_LIMITED`/429), mais apertado em hold/confirmar. — **aceite:** dispara 429 no limite.
      — invariante: **endurecimento**
- [ ] `publicRoutes.ts` — **`Router({ mergeParams: true })`** (C3, p/ `:tenantSlug` chegar ao
      `withTenant`) com `rateLimitPublico → withTenant → ensureEntitlement("agendamento")`
      (**sem** `ensureAuthenticated`) e as rotas: `GET /servicos`, `GET /profissionais`,
      `GET /slots` (reusa `CalcularSlotsService`, `tenantId: req.tenant!.id`),
      `POST /reservas/hold`, `POST /reservas/:reservaId/confirmar`, `GET /reservas/token/:token`,
      `POST /reservas/token/:token/cancelar`. Parse zod de toda entrada **incl. params de path**
      (`reservaId` uuid — IG3). — **aceite:** `GET /slots` público devolve `{ timezone, dias }`
      sem reimplementar cálculo; `reservaId` inválido → 400. — invariante: **entitlement + endurecimento**
- [ ] `shared/http/routes.ts` — montar `publicRoutes` em `/modules/agendamento/public/:tenantSlug`
      **(C1)** **antes** do `agendamentoRoutes` privado; **nenhuma** rota pública fora do
      `publicRoutes`. — **aceite:** rota pública responde (não 401); rota privada intocada. —
      invariante: **entitlement**
- [ ] `container.ts` — registrar `"HoldStore"` (RedisHoldStore singleton) e trocar
      `"ReservasOcupadasProvider"` para `ReservasOcupadasPrisma`. — **aceite:**
      `container.resolve(CriarHoldService)` funciona. — invariante: —

## api — testes (Vitest, rigor)
- [ ] `reservas.http.spec.ts` — teste HTTP das rotas públicas (padrão `slots.http.spec.ts`,
      **sem** JWT, com `x-tenant-slug`): **(C4)** sobrescreve o registro `"HoldStore"` com
      `HoldStoreMemoria` **antes** do `createApp()`; entitlement (sem assinatura → **402**), zod
      rejeita entrada inválida (**400**), `reservaId` não-uuid → **400**, honeypot preenchido
      (**400**), fluxo hold→confirmar→consultar→cancelar (200), token de outro tenant → **404**,
      e **rota pública responde (não 401)** — prova a ordem de mount (C1). — **aceite:** verde;
      sem socket Redis real. — invariante: **isolamento + entitlement + endurecimento**
- [ ] `hold.spec.ts` — **corrida:** dois holds simultâneos no mesmo `(prof,instante)` → só um
      cria, o outro **409 `SLOT_EM_HOLD`**; confirmar → só um vira `confirmada`; teto por IP →
      **429**. — **aceite:** verde com `HoldStoreMemoria`. — invariante: **endurecimento**
- [ ] `ocupadas.spec.ts` — `ReservasOcupadasPrisma`: where **sempre** com `tenantId`;
      confirmada e hold ativo descontam do slot; hold expirado **não**; fronteira semiaberta. —
      **aceite:** verde. — invariante: **isolamento**
- [ ] `guard.spec.ts` — alterar expediente/bloqueio com reserva marcada afetada → **409
      `AGENDAMENTO_AFETADO`**; sem reserva afetada → passa; reserva de outro tenant não conta;
      projeção reusa `motor/tempo.ts`. — **aceite:** verde. — invariante: **isolamento**
- [ ] `publico.exposicao.spec.ts` — respostas públicas (`servicos`, `profissionais`, `slots`,
      `reservaPublica`) **não** contêm `tenantId`/`segredoHold`/`bufferMin`/dados de terceiros.
      — **aceite:** verde. — invariante: **endurecimento**
- [ ] `isolamento.spec.ts` (estender) — slug de A + `profissionalId`/`servicoId`/`token` de B
      → 404/vazio; nenhuma leitura pública sem `tenantId`. — **aceite:** verde. — invariante:
      **isolamento**

## agendar (apps/agendar)
- [ ] `App.tsx` + `routes.tsx` — router por slug (`/:tenantSlug`,
      `/:tenantSlug/reserva/:token`). — **aceite:** navega por slug. — invariante: —
- [ ] `lib/api/agendamento.ts` — chamadas públicas via `apiDoTenant(slug)` (header
      `x-tenant-slug`). — **aceite:** sem `tenantId` no path/body. — invariante: **isolamento**
- [ ] `hooks/` — `useServicosPublico`, `useProfissionaisPublico`, `useSlotsPublico`, `useHold`,
      `useConfirmarReserva`, `useReservaPorToken`, `useCancelarReserva`. — **aceite:** compõem
      o fluxo. — invariante: —
- [ ] `pages/` — `AgendarPage` (serviço → profissional → dia/horário → dados → confirmar, com
      honeypot invisível), `ReservaConfirmadaPage` (mostra token), `ReservaTokenPage`
      (consultar/cancelar). Tratamento de **429/4xx** em PT-BR. — **aceite:** fluxo manual
      completo no tenant demo. — invariante: **endurecimento (front trata rate-limit)**

## Validação final (Definition of Done)
- [x] `pnpm typecheck` e `pnpm lint` sem novos erros em `contracts`, `api`, `agendar`.
- [x] `pnpm --filter @aurea/api test` verde: **74 testes** (13 arquivos) — reservas HTTP,
      corrida, ocupação, guard, exposição, isolamento.
- [x] Fluxo manual em `apps/agendar` (browser, tenant `demo`): serviço → profissional →
      horário (hold ao tocar) → dados → **Confirmada** → **Cancelada**. Console limpo.
- [x] Corrida/ocupação **ao vivo**: hold remove o slot dos livres; cancelar o devolve
      (gancho #1 real). Corrida simultânea coberta por `hold.spec.ts` (SET NX → só um).
- [x] Guard **ao vivo**: bloqueio privado sobre reserva confirmada → **409
      AGENDAMENTO_AFETADO**; bloqueio em horário livre → 201 (gancho #2 real).
- [x] Migration `Reserva` criada e versionada; `docker compose` sobe `redis` (6380).

> Verificação ponta-a-ponta feita contra o servidor real (api + Postgres + Redis) e a tela
> `agendar` no browser. Exposição mínima confirmada ao vivo (`/servicos` sem
> `bufferMin`/`tenantId`). Ordem de mount (C1) provada nos dois sentidos: público responde
> 200; privado sem auth responde 401.

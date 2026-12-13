# invariantes-guard — [0003] Agendamento público (hold + token)

Mandato: **falsificar** as 3 invariantes no plano/spec/tasks. Alvo:
`0003-agendamento-publico-hold-token`. Base: código real (`app.ts`, `withTenant.ts`,
`ensureEntitlement.ts`, `ensureAuthenticated.ts`, `routes.ts`, `shared/http/routes.ts`,
`CalcularSlotsService.ts`, `ReservasOcupadasProvider.ts`, `VerificarAgendamentosAfetadosService.ts`,
`ResolverExpedienteEfetivoService.ts`, `schema.prisma`, `container.ts`, `authRateLimiter.ts`).

## Fato estrutural (sustenta a maioria da análise)

`app.ts:13-28` **não** tem parser global de JWT — `req.user` só é populado por
`ensureAuthenticated` (`ensureAuthenticated.ts:41`). O router público **não** aplica
`ensureAuthenticated`, então em rota pública `req.user` é **sempre `undefined`** e
`withTenant.ts:18` cai **sempre** no ramo `resolvePorSlug`. Um assinante logado que abrir o
link público de **outro** tenant (cookie de sessão vai junto) age como **anônimo sobre o slug**
— não injeta `req.user`. Isso fecha os ataques de override de identidade.

## 1. Isolamento por tenant — **GO com ajustes**

Tentativas de violação:

- **Forçar tenant por header/param ≠ slug do link?** Não. Router em
  `.../public/:tenantSlug` → `req.params.tenantSlug` sempre presente e **vence** o `??` do
  header (`withTenant.ts:34-35`). Ambos são "o slug do link" (`invariantes.md:13`), não um
  override de identidade autenticada.
- **Token global vira chave cross-tenant?** Não. **Todos** os caminhos de token leem por
  `findFirst({ tenantId, token })` (consultar/cancelar) ou `findFirst({ id, tenantId, status })`
  (confirmar); **nenhum** usa `findUnique({ token })`. O `@unique` é footgun latente, **travado
  por teste** (`isolamento.spec.ts`/`reservas.http.spec.ts`: token de A sob slug de B → 404).
- **`ReservasOcupadasPrisma` colide `profissionalId` entre tenants?** Não. `where` sempre
  `{ tenantId, profissionalId }`; o `ctx` vem de `CalcularSlotsService.ts:133-138`, onde a
  posse já foi validada (`.ts:54-60` → 404). ⚠️ **Ajuste:** teste de where-clause travando
  `tenantId` (item `ocupadas.spec.ts`).
- **Guard geral enumera seguidores cross-tenant?** É o ponto mais frágil. A query que
  **enumera seguidores** (`profissional.findMany`) **precisa** de `tenantId` no `where` — mesma
  armadilha da 0007 (`ResolverExpedienteEfetivoService.ts:15-16`). ⚠️ **Ajuste obrigatório
  (IG1):** `tenantId` **na enumeração de seguidores E na materialização de reservas**;
  travado por `guard.spec.ts`. **Já refletido no plano/tasks.**

Veredito: **GO com ajustes** — nenhum vazamento cross-tenant que o plano *permita*; travar por
teste o `tenantId` na enumeração de seguidores do guard geral.

## 2. Entitlement — **GO com ajustes**

- A cadeia `rateLimit → withTenant → ensureEntitlement("agendamento")` é aplicada no **router**
  público, atingindo **todas** as rotas (leitura, hold, confirmar, **cancelar**).
  `ensureEntitlement.ts:22` só exige `req.tenant` (agnóstico de superfície) — funciona sem
  `req.user`. Rate-limit antes **não** pula entitlement (sob o limite segue a cadeia; acima,
  nega com 429). Sem assinatura → 402 antes de todo handler. Sem caminho para hold/confirm/
  cancel sem entitlement.
- **Armadilha de ordem de mount (C1/IG2):** o prefixo privado `/modules/agendamento` cobre
  `ensureAuthenticated` (`routes.ts:45-49`); registrar `publicRoutes` **depois** faz `/public/*`
  cair no privado → **401** (falha **fechada**, sem vazamento nem bypass). ⚠️ **Ajuste
  obrigatório:** montar `publicRoutes` **antes** do privado; **nenhuma** rota pública fora do
  `publicRoutes`. **Já refletido no plano/tasks** (aceite "rota pública responde, não 401").

Veredito: **GO com ajustes** — nenhum caminho alcança recurso de módulo sem 402; travar ordem
de mount e a regra "nada público fora do `publicRoutes`".

## 3. Endurecimento da superfície pública — **GO com ajustes**

- **Presente e correto:** rate-limit no router inteiro (modelo `authRateLimiter.ts`, apertado
  em hold/confirmar); zod forte nas entradas; **revalidação server-side do slot** no hold
  (o cliente não escolhe instante arbitrário); honeypot (`website`) + teto de holds por IP
  (Redis TTL); exposição mínima (DTOs sem `tenantId`/`segredoHold`/`bufferMin`; motor só
  `{inicio,fim}`); Redis **fail-closed** no hold.
- ⚠️ **Ajustes:** (a) validar **params de path** (`reservaId` uuid) — o "parse zod de toda
  entrada" vale também para params (IG3); (b) canonizar o instante do hold por **ms**, não por
  string ISO, na chave do lock e na pertinência (C2 — senão `Z` vs `-03:00` furam o `NX`).
  **Já refletidos.**
- **Residuais aceitos (não são vazamento cross-tenant):** oráculo **402-vs-404** (existência +
  status de assinatura de um slug **já público**, mitigado por rate-limit) e **oráculo de
  ocupação** via `/slots` (revela que *alguém* reservou, sem identidade — intrínseco a agenda).
  Registrados para decisão do gate.

Veredito: **GO com ajustes**.

## Veredito final: **GO com ajustes** (nenhum NO-GO)

Não foi possível falsificar nenhuma invariante em **vazamento cross-tenant** ou **bypass de
entitlement** que o plano *permita*. O achado estrutural mais forte (prefixo privado engolindo
`/public/*`) **falha fechada** (401), não é violação — mas é o trap de implementação nº 1.

Ajustes elevados a bloqueadores de merge (todos já no `plan.md`/`tasks.md`):
1. `tenantId` na **enumeração de seguidores** do guard geral (não só na materialização) — IG1.
2. Montar `publicRoutes` **antes** do privado; nada público fora dele — C1/IG2.
3. Validar params de path (`reservaId` uuid) — IG3.
4. Canonizar o instante do hold por ms (chave do lock + pertinência) — C2.
5. Aceitar formalmente os 2 oráculos residuais (402-vs-404; ocupação).

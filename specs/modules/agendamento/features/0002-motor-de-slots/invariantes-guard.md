# invariantes-guard — [0002] Motor de slots

Mandato: **falsificar** as 3 invariantes no plano/spec. Alvo: `0002-motor-de-slots`.
Base: código real do módulo (schema, `routes.ts`, `withTenant.ts`, `ensureEntitlement.ts`,
services 0001/0007).

## 1. Isolamento por tenant — **GO com ajustes**

Tentativas de violação:

- **Query param sobrepõe o tenant?** Não. O endpoint é privado; `tenantId` vem de
  `req.tenant` (derivado de `req.user` em `withTenant.ts:18`). `profissionalId`/`servicoId`
  chegam pela query **só** para entrar em `where` já filtrado por `tenantId`. Sem caminho
  de override.
- **`findUnique(id)` sem tenant?** O plano proíbe: posse de `profissional` **e** `servico`
  por `findFirst({ id, tenantId })` → 404 se não for do tenant (padrão de
  `ListarDisponibilidadeService.ts:17`). ⚠️ **Ajuste obrigatório:** o teste
  `slots.spec.ts` **deve** provar que `profissionalId`/`servicoId` de outro tenant dão 404
  — senão a duração/buffer de um serviço alheio vazaria por inferência.
- **Armadilha do geral (herdada da 0007):** ler expediente geral como `{ profissionalId:
  null }` **sem** `tenantId` leria o geral de **todos** os tenants
  (0007 `plan.md:129`). O plano manda `ResolverExpedienteEfetivoService` usar **sempre**
  `{ tenantId, profissionalId: null | id }`. ⚠️ **Ajuste obrigatório:** replicar o teste de
  where-clause da 0007 (`expediente.spec.ts:19`) para o resolver e para a leitura de
  bloqueios/ocupados.
- **Feriados sem `tenantId`?** Não é vazamento: são **dado de referência nacional**,
  idêntico para todo tenant, cacheado em memória como `Set<"YYYY-MM-DD">` — não há linha de
  tenant a cruzar. Justificado (análogo a `ModuleCatalog` sem `tenantId`).

Veredito: **GO com ajustes** — nenhuma violação que o plano *permita*; os ajustes são
travar por teste as where-clauses que o plano já exige (geral, bloqueios, posse de serviço).

## 2. Entitlement — **GO**

- `GET /slots` entra no mesmo `agendamentoRoutes` que aplica
  `ensureAuthenticated → withTenant → ensureEntitlement("agendamento")` a **todas** as
  rotas (`routes.ts:43-47`). Não há router novo nem mount alternativo. Sem assinatura
  ativa/trial → 402 antes do handler (`ensureEntitlement.ts:22`).
- O motor não é alcançável por nenhum caminho fora dessa rota (a chamada à BrasilAPI é
  **saída**, não superfície). Sem cenário de consumo sem entitlement.

## 3. Endurecimento da superfície pública — **GO (N/A nesta feature)**

- Nenhuma rota `public/*` criada; `apps/agendar` intocado. A leitura pública de slots é
  **0003** (nasce com rate-limit/validação/anti-abuso junto do hold+token).
- A chamada à BrasilAPI é outbound; não abre superfície de entrada.
- **Nota forward (0003, não bloqueia a 0002):** ao expor a leitura pública, reaproveitar
  `CalcularSlotsService` **sem** vazar dados internos (só instantes livres), com rate-limit
  por IP/tenant e validação forte da query — como manda `invariantes.md`.

## Veredito final: **GO com ajustes**

Ajustes (todos já previstos em `tasks.md`, aqui elevados a bloqueadores de merge):
1. Teste: `profissionalId`/`servicoId` de outro tenant → 404 (não vaza serviço alheio).
2. Teste de where-clause: resolver do expediente efetivo e leitura de bloqueios/ocupados
   **sempre** com `tenantId` (nunca só `profissionalId`).
3. Manter o motor livre de `req`/Express para reuso seguro na 0003.

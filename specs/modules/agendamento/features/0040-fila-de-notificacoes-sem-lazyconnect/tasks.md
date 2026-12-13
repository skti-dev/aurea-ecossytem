# Tarefas — [0040] Fila de notificações sem `lazyConnect`

> T0: criar `fix/0040-fila-de-notificacoes-sem-lazyconnect` a partir de `staging` (não existe `sprint-NN`). Os
> artefatos desta spec vão no primeiro commit. Commits Conventional Commits em PT-BR. Sem merge e sem push.

## api
- [x] **T1** `BullMqFilaNotificacoes.ts`: conexão `{ maxRetriesPerRequest: null }` (sem `lazyConnect`) e docblock com
  o motivo (CR1 da core/0037), no lugar da nota do CR-A10. — aceite: typecheck; `grep lazyConnect` em `src/` só acha
  o `RedisHoldStore` e o `env.ts`. — invariante: nenhuma tocada (sem rota, query ou payload).
- [x] **T2** `workers.spec.ts`: K8 (a fila chama `criarConexaoRedis("notificacoes", { maxRetriesPerRequest: null })`,
  uma vez, sem `lazyConnect`) e K6 com `not.toHaveProperty("lazyConnect")`; gate `lazyConnect.gate.spec.ts` (lista
  fechada = só o `RedisHoldStore`); `lazyConnect.bullmq.spec.ts` (biblioteca real, porta fechada). — aceite: K8, K6 e
  o gate **vermelhos** com a classe antiga e verdes com a nova; o comportamental verde nas duas (descreve a biblioteca).
- [x] **T3** Refazer a medição da spec com a classe corrigida (fila construída com o Redis fora, `add` durante e
  depois da queda completam); `pnpm --filter @aurea/api test`, `typecheck` e `lint` verdes. — aceite: saídas no
  fechamento da spec.

## Definition of Done
- [x] typecheck e lint sem erros novos; `@aurea/api` test verde.
- [x] Sem `prettier --write` (o repo não tem config).
- [ ] `spec.md` → `em implementação`; `concluída` só depois do merge (ação do Augusto).

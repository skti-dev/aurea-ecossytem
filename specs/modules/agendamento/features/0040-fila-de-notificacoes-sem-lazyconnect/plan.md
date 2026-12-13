# Plano — [0040] Fila de notificações sem `lazyConnect`

## Verificação de premissas

| Premissa | Evidência | Status |
|---|---|---|
| A fila hoje nasce com `lazyConnect: true` | `BullMqFilaNotificacoes.ts:23-26` | ✅ |
| No estado `wait`, o BullMQ chama `client.connect()` na inicialização | `bullmq@6.1.0 redis-connection.js:191-193`; `init()` em `:153` | ✅ |
| O `connect()` do ioredis rejeita no primeiro `close` | `ioredis@5.11.1 built/Redis.js:218-221` | ✅ |
| A inicialização rejeitada é devolvida para sempre pelo `client` | `redis-connection.js:153,237-238` | ✅ |
| Sem `lazyConnect`, o `add` durante a queda espera e completa | medição na spec (Redis do dev atrás de porta tardia) | ✅ |
| A reconexão nunca desiste | `retryStrategy` da fábrica, `conexaoRedis.ts:201` (nunca `null`) | ✅ |
| Os ganchos pós-commit têm prazo e `try/catch` | os cinco `comPrazo(…)` listados em D3 da spec; `PRAZO_ENFILEIRAR_POS_COMMIT_MS = 3_000` (`FilaNotificacoes.ts:78`) | ✅ |
| Os workers BullMQ já nascem sem `lazyConnect` | só `BullMqFilaNotificacoes.ts` e `RedisHoldStore.ts` usam a opção em `src/` | ✅ |
| Nenhum teste afirma o `lazyConnect` da fila | `grep lazyConnect` nos `*.spec.ts`: só `redisIndisponivel.spec.ts:199` (o hold) | ✅ |

## Verificação das invariantes

| Invariante | Como fica garantida |
|---|---|
| Isolamento por tenant | Sem query, payload ou job novo; nada muda no que carrega `tenantId`. |
| Entitlement | Sem rota nova ou alterada. |
| Superfície pública | Nenhuma rota `public/*` muda; o tempo de resposta da confirmação anônima com o Redis fora segue limitado pelo `comPrazo` (3 s). |

## Design técnico

### `apps/api/src/modules/agendamento/services/notificacoes/BullMqFilaNotificacoes.ts`

```ts
private readonly conexao = criarConexaoRedis("notificacoes", { maxRetriesPerRequest: null });
```

Docblock: troca a nota do CR-A10 por "⚠️ **Sem `lazyConnect`** (agendamento/0040; CR1 da core/0037)" com o mecanismo
(`waitUntilReady` → `client.connect()` → rejeição no primeiro `close` → fila morta até o restart) e o que acontece sem
ele (a conexão abre na construção do singleton e reconecta sozinha; o `add` da queda espera — por isso os ganchos
pós-commit têm o `comPrazo`).

### `apps/api/src/shared/infra/redis/workers.spec.ts`

- **K6** (o da `:128`): `expect(opcoes, rotulo).not.toHaveProperty("lazyConnect")` no laço sobre as quatro peças fixas
  (três workers + a fila).
- **K8** (novo, `[agendamento/0040]`; `K7`/`K7b` já existem — guard A1): `criar.mockClear(); new
  BullMqFilaNotificacoes();` ⇒ `toHaveBeenCalledTimes(1)`, `toHaveBeenCalledWith("notificacoes", {
  maxRetriesPerRequest: null })` e as opções sem `lazyConnect`.

### `apps/api/src/shared/infra/redis/lazyConnect.gate.spec.ts` (novo — critique CR1)

Irmão do `commandTimeout.gate.spec.ts`: varre `src/` e `scripts/` sem comentários, recorta quem toca o Redis
(`criarConexaoRedis` / `from "ioredis"` / `from "bullmq"`) e afirma que a lista de quem define `/\blazyConnect\s*:/` é
FECHADA = `["src/shared/infra/contadores/RedisHoldStore.ts"]`. Mais um caso que afirma que o padrão pega a opção e
ignora a palavra em comentário.

### `apps/api/src/shared/infra/redis/lazyConnect.bullmq.spec.ts` (novo — critique CR3)

`Queue` e `Redis` reais (sem mock), porta fechada obtida de um `net.Server` que escuta e fecha, `retryStrategy`
curta, `on("error")` silenciado. Com `lazyConnect: true` ⇒ `add` rejeita com `Connection is closed.`. Sem ele ⇒ depois
de ~300 ms o `add` ainda está pendente. Limpeza: `disconnect()` e `close()` com a rejeição tardia engolida.

### O que não muda

`comPrazo.ts`, os ganchos, `FilaNotificacoes.ts`, `conexaoRedis.ts`, `container.ts`, os workers. O
`desligamento.gate.spec.ts` lista a classe só por chamar `vigiarFila` — segue igual.

## Ordem de execução

api: T1 (classe + comentário) → T2 (testes) → T3 (medição refeita com a classe, test/typecheck/lint).

## Arquivos por app

- api: `BullMqFilaNotificacoes.ts`, `shared/infra/redis/workers.spec.ts`, `shared/infra/redis/lazyConnect.gate.spec.ts`
  (novo), `shared/infra/redis/lazyConnect.bullmq.spec.ts` (novo).

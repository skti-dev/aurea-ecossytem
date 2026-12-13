# Plano — [0023] Trava mais longa nos workers do BullMQ

> **Rodada 2** — incorpora o `spec-critique` (CR1–CR12) e a nota G1 do `invariantes-guard`.

## Design técnico

### 1. `apps/api/src/shared/infra/redis/workerBullMq.ts` (novo)

```ts
import { Job, type Worker, type WorkerOptions, type ConnectionOptions } from "bullmq";
import { vigiarErrosRedis } from "./conexaoRedis";

/** Trava dos workers BullMQ (core/0023, D1–D4). Um lugar só: os workers NÃO repetem número. */
export const TRAVA_DOS_WORKERS = {
  lockDuration: 120_000,
  lockRenewTime: 30_000,
  stalledInterval: 30_000,
  maxStalledCount: 2
} as const satisfies Partial<WorkerOptions>;

/** Pior demora para retomar um job cujo processo morreu, com um worker vivo verificando. */
export const PIOR_RETOMADA_MS = TRAVA_DOS_WORKERS.lockDuration + TRAVA_DOS_WORKERS.stalledInterval;

export function opcoesDoWorker(base: { connection: ConnectionOptions; concurrency: number }): WorkerOptions {
  return { ...base, ...TRAVA_DOS_WORKERS };   // TRAVA por último: ninguém sobrescreve por engano
}

export function vigiarWorker<T>(worker: Worker<T>, rotulo: string, descrever?: (dados: T) => string): void
```

`vigiarWorker`:

- **`error`**: pendura o `vigiarErrosRedis` sobre um emissor-filtro
  (`{ on: (_, ouvinte) => worker.on("error", (e) => ehErroDeTrava(e) ? tratar(e) : ouvinte(e)) }`) — a
  sentinela continua sendo a do rótulo, sem mexer em `conexaoRedis.ts`.
  - `/^could not renew lock for job /` ⇒ ignora (o `lockRenewalFailed` já logou, `lock-manager.js:39-41`);
  - `/^(?:Missing lock|Lock mismatch|Missing key) for job (\S+?)\. /` ⇒ `console.warn` com contexto (D6,
    CR1; `finished-errors.js:14-29`). Prefixo exato (G1).
- **`lockRenewalFailed(jobIds)`** ⇒ um `console.warn` por id, com contexto.
- **`stalled(jobId)`** ⇒ `console.warn` com contexto; se o job lido tiver `deferredFailure`, acrescenta
  "e vai falhar" (CR12).
- **contexto**: `async contexto(id)` = `Job.fromId<T>(worker, id)` → `descrever(job.data)`; sem
  `descrever` ⇒ `"rodada"`; job ausente ou exceção ⇒ `"sem dados do job"`. Nunca lança (`.catch`), os
  ouvintes disparam `void` — evento do BullMQ não espera promessa.
- Prefixo `[fila:<rótulo>]`.

`Worker extends QueueBase implements MinimalQueue` (`queue-base.d.ts:11`): `Job.fromId(worker, id)` compila sem cast.

### 2. Os três workers

| Arquivo | Muda |
|---------|------|
| `modules/agendamento/services/notificacoes/worker.ts` | `opcoesDoWorker({ connection, concurrency: 5 })`; `vigiarWorker(worker, "notificacoes", descreverNotificacao)` no lugar do `vigiarErrosRedis(worker, …)` |
| `modules/agendamento/services/pagamentos/worker.ts` | `opcoesDoWorker({ connection, concurrency: 1 })`; `vigiarWorker(worker, "pagamentos")`. A `Queue` segue com `vigiarErrosRedis` |
| `core/subscriptions/services/reconciliacao/worker.ts` | idem, `"reconciliacao"` |

`descreverNotificacao(d: NotificacaoJob)` = `` `tenant ${d.tenantId}, tipo ${d.tipo}, reserva ${d.reservaId}` ``,
exportada de `notificacoes/worker.ts` (testável).

### 3. Marca do #157

`ProcessarNotificacaoService.ts:36`: `MARCA_ENVIADO_MS` passa a `export` (só para o teste de coerência).
Comentário ao lado cita a 0023. O teste mora **nas notificações** (`notificacoes/travaEMarca.spec.ts`),
importando `PIOR_RETOMADA_MS`/`TRAVA_DOS_WORKERS` do shared — o shared não importa módulo (CR5).

### 4. Docs

- `roadmap.md`: #156 ▶ (spec `core/0023`); seção **AN** nova com **#161** (encerramento gracioso dos
  workers) e **#162** (travas `SET NX PX` de negócio sob salto de relógio). Conferir as branches abertas
  antes de numerar.
- `glossario.md`: "trava do job (BullMQ)" e "stall" se não houver.
- `invariantes.md`: nada (nenhuma superfície muda) — conferir se cita os workers.
- Memória `seabratech-bullmq-missing-lock-relogio.md`: atualizar com a mitigação.

## Mudanças no contrato (@aurea/contracts)

Nenhuma.

## Verificação das invariantes (evidências)

| Invariante | Toca? | Evidência |
|------------|-------|-----------|
| 1. Isolamento por tenant | Não | Nenhuma query Prisma nova. `Job.fromId` lê o hash do job na própria fila; `tenantId` só vai ao log. Processadores inalterados (`ProcessarNotificacaoService` relê por `tenantId`) |
| 2. Entitlement | Não | Nenhum recurso de módulo novo; worker fora do HTTP, como hoje |
| 3. Superfície pública | Não | Nenhuma rota; `routes.ts`/`app.ts` intocados |

## Verificação de premissas

| Premissa | Status | Evidência |
|----------|--------|-----------|
| BullMQ 6.1.0 instalado | ✅ | `apps/api/node_modules/bullmq/package.json` |
| Padrões 30 s / metade / 30 s / 1 | ✅ | `dist/esm/classes/worker.js:28,57-58` |
| Renovação a cada `lockRenewTime/2`, estende quem passou de `lockRenewTime/2` | ✅ | `classes/lock-manager.js:58-80` |
| `lockRenewalFailed(jobIds)` + `error` "could not renew lock" logo depois | ✅ | `lock-manager.js:38-41` |
| `stalled(jobId, 'active')` emitido pelo verificador local | ✅ | `worker.js:881`; `worker.d.ts:91` |
| "Missing lock for job N. <cmd>" é `error` do worker | ✅ | `classes/finished-errors.js:17` |
| Só job **sem trava** é movido; renovação tira do conjunto `stalled` | ✅ | `commands/moveStalledJobsToWait-9.lua`; `extendLocks-*.lua:36` |
| Repetível de agendador nunca falha por limite de stall | ✅ | mesmo Lua, `isRepeatableJob` |
| Limite excedido: `defa` e falha ao ser pego | ✅ | mesmo Lua |
| `Job.fromId(queue: MinimalQueue, id)` aceita `Worker` | ✅ | `classes/job.d.ts:179`; `queue-base.d.ts:11` |
| Workers só sobem no `server.ts` | ✅ | `server.ts:37,46,73` |
| Marca do #157 por `jobId:timestamp`, liberada em erro | ✅ | `ProcessarNotificacaoService.ts:35-36,177-185`; `notificacoes/worker.ts:23` |
| Execução antiga vê `Missing lock`, `Lock mismatch` ou `Missing key` (2× por incidente) | ✅ | `finished-errors.js:14-29`; `worker.js:566-577` (CR1, CR2) |
| Reembolso: lista antes de criar; chave por tentativa; transições condicionais | ✅ | `ReembolsarSessaoService.ts:72-120,251-268`; `EscritorPagamentoReserva.ts:545-590` |
| Concorrência atual 5 / 1 / 1 | ✅ | os três `worker.ts` |
| Testes em vitest | ✅ | `apps/api/package.json:17` |

## Arquivos por app (criar/alterar)

### api
- **criar** `src/shared/infra/redis/workerBullMq.ts`
- **criar** `src/shared/infra/redis/workerBullMq.spec.ts` — coerência + `opcoesDoWorker` + `vigiarWorker`
- **criar** `src/shared/infra/redis/workers.spec.ts` — os três `iniciarWorker*` com `bullmq` mockado
- **criar** `src/shared/infra/redis/workers.gate.spec.ts` — gate estrutural (`src/` **e** `scripts/`, CR6)
- **criar** `src/modules/agendamento/services/notificacoes/travaEMarca.spec.ts` — coerência trava × marca do #157 (CR5)
- **alterar** os três `worker.ts`; `ProcessarNotificacaoService.ts` (export da constante)

### docs
- `specs/system/roadmap.md`, `specs/system/glossario.md`

### painel / agendar / contracts / ui
- nada

## Ordem de execução

1. `workerBullMq.ts` + `workerBullMq.spec.ts`
2. três workers + `workers.spec.ts`
3. gate
4. export da marca + `travaEMarca.spec.ts`
5. docs/roadmap; typecheck, lint, test

## Testes (o que cada um trava)

**`workerBullMq.spec.ts`**
- W1 `lockRenewTime < lockDuration`; W2 tolerância `lockDuration − lockRenewTime ≥ 90_000` (3 × 31 s
  arredondado); W3 `stalledInterval < lockDuration`; W4 `maxStalledCount ≥ 1`.
- W5 `opcoesDoWorker` preserva `connection`/`concurrency` e aplica `TRAVA_DOS_WORKERS` por último.
- V1 `lockRenewalFailed(["7","8"])` ⇒ dois `warn` com `tenant t1, tipo confirmacao, reserva r1`
  (`Job.fromId` mockado via `vi.mock("bullmq", …importOriginal)`).
- V2 `stalled("7")` ⇒ `warn` com contexto. V3 sem `descrever` ⇒ `rodada`.
- V4 `error("could not renew lock for job 7")` ⇒ nem `error` nem `warn` extra.
- V5 `error("Missing lock for job 7. moveToFinished")`, `error("Lock mismatch for job 7. Cmd moveToFinished from active")`
  e `error("Missing key for job 7. moveToDelayed")` ⇒ `warn` com contexto, **não** `console.error`;
  `"xMissing lock for job 7."` (prefixo errado) ⇒ sentinela (G1).
- V8 `stalled` com job lido com `deferredFailure` ⇒ texto "e vai falhar" (CR12).
- V6 erro qualquer ⇒ `console.error` da sentinela; erro de conexão ⇒ aviso único da sentinela.
- V7 `Job.fromId` rejeita / devolve `undefined` ⇒ `warn` só com o id, sem exceção não tratada.
- Worker falso = `EventEmitter` (o `vigiarWorker` só usa `on`).

**`workers.spec.ts`** — `import "reflect-metadata"` no topo (CR4; sem `setupFiles` no vitest). Todos os
`vi.mock` com **`importOriginal`** sobrescrevendo só o necessário (CR3): `bullmq` (`Worker`/`Queue` falsos
que capturam `(nome, proc, opts)` e têm `on`/`upsertJobScheduler`; `Job` original), `conexaoRedis`
(`criarConexaoRedis` → objeto, `aguardarRedis` → `true`; `vigiarErrosRedis` **real**) e `StripeClient`
(`cobrancaConfigurada` → `true`). Cada `iniciarWorker*` tem o retorno afirmado como **o Worker falso, não
`null`** — o `try/catch` dos repetíveis engoliria um mock quebrado e daria verde falso.
- K1 notificações: opts ⊇ `TRAVA_DOS_WORKERS`, `concurrency 5`. K2 pagamentos: idem, `1`. K3
  reconciliação: idem, `1`. K4 cada worker tem ouvintes de `lockRenewalFailed`, `stalled` e `error`.
- K5 `descreverNotificacao` formata tenant/tipo/reserva.

**`notificacoes/travaEMarca.spec.ts`** (CR5)
- W6 `TRAVA_DOS_WORKERS.maxStalledCount × PIOR_RETOMADA_MS × 100 < MARCA_ENVIADO_MS`.

**`workers.gate.spec.ts`** — varre `src/` e `scripts/` (sem comentários, separador normalizado) por `new Worker(` /
`new Worker<`: o conjunto de arquivos é **exatamente** a lista nomeada de três; cada um contém
`opcoesDoWorker(` e `vigiarWorker(` e nenhum `lockDuration`/`stalledInterval` literal. Forma herdada dos
`*.gate.spec.ts` da casa.

## Riscos / rollback

- **R1** Retomada de job morto +90 s (spec, seção "custo"). Aceito.
- **R2** `maxStalledCount` 2 deixa um job veneno rodar 3×. Limitado; marca do #157 cobre e-mail repetido.
- **R3** `Job.fromId` por evento: um `HGETALL` por stall/renovação falha — eventos raros por definição.
- **R4** Engolir "could not renew lock" esconderia algo se o `lockRenewalFailed` deixasse de ser emitido
  numa versão futura do BullMQ — V1+V4 travam a dupla no 6.1; upgrade do BullMQ revisita.
- **R5** Até ~4 `warn` por incidente (CR2) — aceito; ids e comandos iguais facilitam juntar.
- **Rollback**: reverter o commit; nenhuma migration, nenhum dado. Num deploy (de ida ou de volta), quem
  segura o job em voo é o processo que sai e morre: o job fica com a trava **dele** e é retomado pelo
  verificador do processo novo — ao reverter de 120 para 30 s, um job do processo que sai leva até 150 s
  para voltar (CR11).

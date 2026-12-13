# Plano — [0024] Encerramento gracioso dos workers do BullMQ

> **Rodada 2** — incorpora o `spec-critique` (CR-A1–A13, CR-B1–B11) e o `invariantes-guard` (G1–G4).

## Design técnico

### 1. `apps/api/src/shared/infra/desligamento/registro.ts` (novo)

```ts
import type Redis from "ioredis";
import type { Queue, Worker } from "bullmq";

export interface Registro {
  registrarWorker(rotulo: string, worker: Worker): void;
  registrarFila(rotulo: string, fila: Queue): void;
  registrarConexao(rotulo: string, conexao: Redis): void;
  workers(): ReadonlyArray<{ rotulo: string; worker: Worker }>;
  filas(): ReadonlyArray<{ rotulo: string; fila: Queue }>;
  conexoes(): ReadonlyArray<{ rotulo: string; conexao: Redis }>;
  /** Só para testes (CR-A7): o singleton vive no módulo e vazaria entre testes do mesmo arquivo. */
  esvaziar(): void;
}

export function criarRegistro(): Registro          // arrays; mesmo objeto registrado 2× conta 1×
export const registroDoProcesso: Registro = criarRegistro();
```

Os leitores devolvem cópias. A rotina lê cada lista **no começo da etapa**, porque a `BullMqFilaNotificacoes` é
singleton preguiçoso do tsyringe e pode nascer durante a etapa 1 (um job de pagamentos que enfileira).

O registro só importa tipos, então `conexaoRedis.ts` e `workerBullMq.ts` podem importá-lo sem criar ciclo.

### 2. Pontos de registro e modo `encerrando`

| Arquivo | Muda |
|---------|------|
| `shared/infra/redis/conexaoRedis.ts` | `criarConexaoRedis` chama `registroDoProcesso.registrarConexao(rotulo, conexao)`. Novos `entrarEmEncerramento()` / `estaEncerrando()` (flag de módulo) e `sairDoEncerramentoParaTestes()` (CR-A7). Com a flag ligada, `Sentinela.falhou` **engole** erro de conexão (`ehErroDeConexao`) e segue logando o resto. Nova `vigiarFila(fila, rotulo)` = `vigiarErrosRedis(fila, rotulo)` + `registrarFila` |
| `shared/infra/redis/workerBullMq.ts` | `vigiarWorker` chama `registroDoProcesso.registrarWorker(rotulo, worker)` (primeira linha) |
| `pagamentos/worker.ts`, `reconciliacao/worker.ts` | `vigiarErrosRedis(fila, …)` ⇒ `vigiarFila(fila, …)`; os dois `registro.then(…, erro => …)` só logam se `!estaEncerrando()` (CR-A4) |
| `BullMqFilaNotificacoes.ts` | `vigiarFila`. O comentário do `lazyConnect` é corrigido: o `new Queue` conecta na construção (`redis-connection.js:150,188-189`, CR-A10) |

O worker é registrado **antes** do `aguardarRedis`, então o registro vale também quando o iniciador devolve
`null` por falta de Redis (CA9).

### 3. `apps/api/src/shared/infra/desligamento/desligamento.ts` (novo)

```ts
export interface ServidorHttp {
  close(cb: (err?: Error) => void): void;
  closeIdleConnections(): void;
  closeAllConnections(): void;
}
export interface DependenciasDesligamento {
  servidor: ServidorHttp | null;              // null se o listen ainda não aconteceu
  registro: Registro;
  desconectarBanco: () => Promise<void>;      // prisma.$disconnect
  entrarEmEncerramento: () => void;           // conexaoRedis
  prazoMs: number;
  sair: (codigo: 0 | 1) => void;
  agora?: () => number;
  log?: Pick<Console, "log" | "warn" | "error">;
}

export type OrigemDoPedido = "sinal" | "ipc";
export function criarDesligamento(d: DependenciasDesligamento): {
  pedir(motivo: string, origem: OrigemDoPedido): void;
  emAndamento(): boolean;                      // lido pelo middleware do HTTP
}
```

`pedir(motivo, origem)`:

1. Já em andamento:
   - `origem === "sinal"` ⇒ log "segundo sinal (<motivo>) — saindo agora." e `sair(1)`;
   - `origem === "ipc"` ⇒ nada (CR-A1/B1, G2).
2. `entrarEmEncerramento()`, log de início e `setTimeout(prazo)`. Quando o timer dispara: log de estouro com as
   etapas pendentes (`Set`) e `sair(1)`. O timer não recebe `unref`: ele é a garantia de saída.
3. `await Promise.all([etapa("HTTP", fecharHttp), etapa("workers", fecharWorkers)])`:
   - `fecharHttp`: `servidor.close(cb)` em promessa, seguido de `closeIdleConnections()`. Um sub-timer de
     `prazo / 2` chama `closeAllConnections()` e loga um aviso: "HTTP: N s sem fechar — conexões restantes
     cortadas." `ERR_SERVER_NOT_RUNNING` vira erro de etapa (CR-A13);
   - `fecharWorkers`: para cada worker, `pronta(worker) ? worker.close() : worker.close(true)`, com
     `Promise.allSettled`. `pronta` = `status === "ready"` ou `status` ausente (CR-A13), lido de
     `(worker.opts.connection as { status?: string }).status`.
4. `etapa("filas", …)`: `fila.close()` com `allSettled`.
5. `etapa("conexões Redis", …)`: `conexao.status === "ready" ? conexao.quit() : conexao.disconnect()`.
6. `etapa("banco", desconectarBanco)`.
7. Limpa o timer, loga "concluído em X s." e chama `sair(houveErro ? 1 : 0)`.

`etapa(nome, fn)`:
- marca o nome como pendente, roda `fn` e loga a linha da etapa (rótulos ou contagem);
- uma rejeição, ou uma falha dentro do `allSettled`, vira **uma** linha `console.error`
  `"<etapa>: <erro.message>"`, só a mensagem (G3), e marca `houveErro`. As etapas seguintes rodam.

Depois de `sair`, que é fake nos testes, nada mais loga: a flag `saiu` corta o resto e limpa os timers.

### 4. `apps/api/src/shared/infra/desligamento/gatilhos.ts` (novo)

```ts
export const MENSAGEM_DESLIGAR = "aurea:desligar";
export const FLAG_RUNNER_DEV = "AUREA_RUNNER_DEV";
export interface Processo { on(evento: string, ouvinte: (...args: unknown[]) => void): unknown }
export function escutarPedidosDeDesligamento(
  processo: Processo,
  ambiente: Record<string, string | undefined>,
  pedir: (motivo: string, origem: OrigemDoPedido) => void
): void
```

- `SIGTERM`, `SIGINT` e `SIGHUP` chamam `pedir(<nome>, "sinal")`. No Windows, fechar a janela do console vira
  `SIGHUP`, com ~5 s de folga (CR-B10).
- Só com `ambiente.AUREA_RUNNER_DEV === "1"` (G1):
  - `message` com `typeof m === "object" && m !== null && m.tipo === MENSAGEM_DESLIGAR` ⇒
    `pedir("pedido do runner de dev", "ipc")`;
  - `disconnect` ⇒ `pedir("runner de dev fechou o canal", "ipc")`.
- Ao registrar `SIGINT`, o Node deixa de sair por conta própria. É o que queremos: o segundo Ctrl+C chega como
  segundo sinal.

### 5. `apps/api/src/app.ts` e `apps/api/src/server.ts`

`app.ts`: `createApp(opcoes?: { desligando?: () => boolean })`. O **primeiro** middleware faz
`if (opcoes?.desligando?.()) res.setHeader("Connection", "close")` (CR-A3). Sem a opção, que é o caso dos
testes, nada muda.

`server.ts`:

```ts
let desligamento: ReturnType<typeof criarDesligamento> | null = null;
const app = createApp({ desligando: () => desligamento?.emAndamento() ?? false });
const servidor = app.listen(env.API_PORT, …);
// iniciadores e avisos inalterados
desligamento = criarDesligamento({
  servidor,
  registro: registroDoProcesso,
  desconectarBanco: () => prisma.$disconnect(),
  entrarEmEncerramento,
  prazoMs: env.DESLIGAMENTO_PRAZO_MS,
  sair: (codigo) => {
    process.exitCode = codigo;
    process.stdout.write("", () => process.exit(codigo));   // CR-A12
  }
});
escutarPedidosDeDesligamento(process, process.env, desligamento.pedir);
```

Os retornos dos iniciadores ficam intocados, então o `workers.spec.ts` da 0023 segue válido.

### 6. `apps/api/src/env.ts`

`DESLIGAMENTO_PRAZO_MS: z.coerce.number().int().min(1_000).max(60_000).default(8_000)`. O comentário diz que o
valor cabe nos 10 s do `docker stop` e que a carência do orquestrador tem de ser ≥ prazo + 2 s.

### 7. Runner de dev: `apps/api/scripts/dev-servidor.mjs` + `scripts/dev-servidor/supervisor.mjs`

`supervisor.mjs` (lógica pura, testável; timers injetados, o que resolve o `no-undef` do lint, CR-B6):

```js
export function criarSupervisor({ iniciarFilho, prazoMs, log, agendar, cancelar, sairDoRunner })
  → { mudou(caminho), sinal(nome) }
```

- `iniciarFilho()` devolve `{ conectado(), enviar(msg), matar(), aoSair(cb), aoErro(cb) }`.
- Estados: `rodando`, `desligando` (restart pedido), `encerrando` (Ctrl+C) e `parado` (o filho saiu sozinho).
- `mudou(caminho)`: guarda o caminho e espera 300 ms de calmaria (re-agenda a cada mudança). Depois:
  - `rodando` ⇒ log `[dev] <caminho> mudou — reiniciando.`; passa a `desligando`; `if (conectado())
    enviar({ tipo: "aurea:desligar" })`; agenda `matar()` em `prazoMs + 2 000`, com o log "[dev] api não saiu em
    N s — encerrando à força.". No `aoSair`, cancela o timer e sobe o novo;
  - `desligando` ⇒ nada (entra no restart em curso);
  - `encerrando` ⇒ nada;
  - `parado` ⇒ sobe direto.
- `aoSair` fora de `desligando`/`encerrando` ⇒ `parado` e "[dev] api saiu (código N) — esperando mudança para
  subir de novo.".
- `aoErro` ⇒ uma linha de log; o runner **não** cai (CR-B3).
- `sinal(nome)` (SIGINT/SIGHUP/SIGTERM do runner):
  - 1ª vez com o filho vivo ⇒ `encerrando`, **sem IPC** (CR-B1). Agenda `matar()` em `prazoMs + 2 000`; no
    `aoSair` ⇒ `sairDoRunner(0)`;
  - 1ª vez com o filho `parado` ⇒ `sairDoRunner(0)`;
  - 2ª vez ⇒ `matar()` e `sairDoRunner(1)`.
  O runner nunca sai antes do `exit` do filho (CR-B2).

`dev-servidor.mjs` é só a cola. Todos os caminhos são absolutos a partir de `import.meta.url` (CR-B9).

- `iniciarFilho`:
  - `spawn(process.execPath, ["-r", "ts-node/register/transpile-only", SERVER_TS], { cwd: RAIZ_API, stdio: ["inherit", "inherit", "inherit", "ipc"], env: { ...process.env, TS_NODE_TRANSPILE_ONLY: "true", AUREA_RUNNER_DEV: "1" } })`;
  - `conectado = () => filho.connected`, `aoErro = (cb) => filho.on("error", cb)`.
- `prazoMs`: `process.env.DESLIGAMENTO_PRAZO_MS`, senão `dotenv.parse(.env).DESLIGAMENTO_PRAZO_MS`, senão 8 000
  (CR-B5). O `dotenv` já é dependência da api.
- Vigias (`fs.watch`), cada uma com `on("error")` que loga e tenta recriar a cada 1 s:
  - `src` recursivo, ignorando `.spec.ts`/`.test.ts`;
  - `tsconfig.json`;
  - a pasta `packages/contracts/dist`, mas só eventos de `index.cjs` (CR-B4).
- `process.on("SIGINT" | "SIGHUP" | "SIGTERM", () => sup.sinal(nome))`. `sairDoRunner = process.exit`.

`package.json` (api):
- `"dev:server": "pnpm run env:dev && node scripts/dev-servidor.mjs"`;
- `ts-node` (10.9.2) vira devDependency direta;
- `ts-node-dev` sai (nenhum outro uso em `apps/api`).

### 8. Docs

- `README.md` (raiz):
  - o trecho do `ts-node-dev --respawn` (l. 166) passa a falar do runner;
  - nova nota "Desligamento": o prazo, as sete linhas, a tabela do Ctrl+C (`dev:server` × `pnpm dev`) e a
    carência do orquestrador.
- `apps/api/CLAUDE.md` l. 66: `dev` ⇒ runner próprio.
- `specs/system/roadmap.md`: #161 ▶ spec `core/0024`. Resíduos numa seção nova a partir do #163, depois de
  conferir as branches abertas.
- `specs/system/glossario.md`: "desligamento gracioso" e "runner de dev".
- Memórias:
  - `seabratech-dev-env-migrations`: nova assinatura do filho e do pai; o filho morto deixa o runner em
    `parado`, e o `touch` sobe de novo;
  - `seabratech-bullmq-missing-lock-relogio`: restart deixa de virar stall.

## Mudanças no contrato (@aurea/contracts)

Nenhuma.

## Verificação das invariantes (evidências)

| Invariante | Como esta feature a respeita | Evidência |
|------------|------------------------------|-----------|
| 1. Isolamento por tenant | Nenhuma query nova. O desligamento não lê dado de negócio. Logs só com rótulos e contagens; erro de etapa só com `message`. Job retomado reconfere por `tenantId` | `desligamento.ts` só toca `close`/`quit`/`disconnect`/`$disconnect`; D9 (erro com `tenantId`/e-mail em propriedades não aparece na linha); `ProcessarNotificacaoService.ts:101-141` |
| 2. Entitlement | Nenhum recurso de módulo novo, nenhuma rota. A notificação reconfere entitlement ao processar | `routes.ts` intocado; `ProcessarNotificacaoService.ts:105-137`; gates de entitlement/cobrança seguem verdes |
| 3. Superfície pública | Nenhuma rota nasce, nenhum caminho de rede desliga. IPC só com `AUREA_RUNNER_DEV=1` e só a mensagem exata. Nada fica fail-open: etapas em série, hold fail-closed, rate-limit em memória. O middleware só acrescenta `Connection: close` | `gatilhos.ts` + G2/G2b/G3; `RedisHoldStore.ts:7-11`; `*RateLimiter.ts` sem `store` |

## Verificação de premissas

| Premissa | Status | Evidência |
|----------|--------|-----------|
| ts-node-dev mata o filho sem esperar | ✅ | `ts-node-dev/lib/index.js:188-211` |
| No Windows o filho não roda ouvinte nenhum no `kill("SIGTERM"/"SIGINT")` | ✅ | Experimentos no scratchpad (eu e CR-B10) |
| `--exit-child` sai antes dos nossos ouvintes | ✅ | `child-require-hook.js:134-139` |
| Ctrl+C real chega ao filho **e** ao runner | ✅ | CR-B1 (`GenerateConsoleCtrlEvent`): `child pedido#1 SIGINT` antes do IPC |
| No Windows o filho morre junto com o runner | ✅ | CR-B2 (job object do libuv; `p3.cjs B`, `p5.cjs`) |
| `concurrently -k` mata a árvore à força no Ctrl+C | ✅ | `concurrently/dist/src/flow-control/kill-on-signal.js`, `tree-kill/index.js:28-29` |
| `child.send` num canal fechado emite `error` (não lança) | ✅ | CR-B3 (`p4.cjs`: `ERR_IPC_CHANNEL_CLOSED` sem ouvinte derruba) |
| `Worker.close()` espera os jobs **antes** de fechar o `lockManager` | ✅ | `bullmq/dist/esm/classes/worker.js:748-754` |
| `close(true)` não conclui o job em andamento; `close` repetido devolve a mesma promessa | ✅ | `worker.js:598`, `worker.js:733-735` |
| Conexão passada como instância não é fechada pelo BullMQ; a bloqueante é | ✅ | `utils/create-backend.js:16-21,37`, `redis-connection.js:503`, `redis-queue-backend.js:159-168` |
| Sem Redis: `worker.close()` trava; `close(true)`, `queue.close()` e `disconnect()` não | ✅ | Experimento contra `127.0.0.1:1` |
| `quit()` sem conexão fica no offline queue; em `wait` conectaria | ✅ | `ioredis/built/Redis.js:340-341,379` |
| `worker.opts.connection` é a instância passada | ✅ | `queue-base.js:27` |
| `server.close` + `closeIdleConnections` não fecham keep-alive em uso | ✅ | CR-A3 (experimento Node 26: só no `keepAliveTimeout`) |
| `app.listen` devolve `http.Server` | ✅ | express `application.js:633-635` |
| Repetíveis devolvem `null` com o Worker vivo quando falta Redis | ✅ | `pagamentos/worker.ts:65-72`, `reconciliacao/worker.ts:118-127` |
| `registro.then` pendente rejeita no `disconnect` e loga | ✅ | CR-A4 (`redis-connection.js:205-219`) |
| ts-node puro emite a mesma metadata e lê o tsconfig real | ✅ | CR-B7 (`e1`, `e2.cjs`) |
| `ts-node` precisa ser devDependency direta | ✅ | CR-B7 (`MODULE_NOT_FOUND` a partir de `apps/api`) |
| ts-node-dev vigiava só `index.cjs` do contracts e o `tsconfig.json` | ✅ | CR-B4/B8 (`lib/index.js` handler `required`, `deps=0`; `watcher.add(tsConfigPath)`) |
| Lint de `scripts/**` não tem timers como globais | ✅ | `packages/config/eslint/base.js:21-30`; supervisor recebe timers injetados, cola importa de `node:timers` |
| `process.on` em `src/` hoje | ✅ (corrigido) | só `src/core/auth/senha.http.spec.ts:269` (spec) ⇒ gate exclui `*.spec.ts` |
| `fs.watch` recursivo no Windows; salvamento comum cabe nos 300 ms | ✅ | CR-B4 (2 `change` em ~2 ms; atômico 5 eventos em 3 ms) |
| `closeIdleConnections`/`closeAllConnections` disponíveis | ✅ | `@types/node/http.d.ts:450` (Node ≥ 18.2) |
| vitest pega `scripts/**/*.spec.ts` importando `.mjs` | ✅ | CR-B11 (sem `include` no `vitest.config.ts`); typecheck não cobre `scripts/` (aceito) |

## Arquivos por app (criar/alterar)

### api

- criar em `src/shared/infra/desligamento/`:
  - `registro.ts`, `desligamento.ts`, `gatilhos.ts`;
  - os testes `registro.spec.ts`, `desligamento.spec.ts`, `gatilhos.spec.ts` e `desligamento.gate.spec.ts`.
- criar em `scripts/`: `dev-servidor.mjs`, `dev-servidor/supervisor.mjs`, `dev-servidor/supervisor.spec.ts`.
- alterar:
  - `src/shared/infra/redis/{conexaoRedis,workerBullMq}.ts` e os specs deles;
  - `src/app.ts`, `src/server.ts`, `src/env.ts`;
  - `src/modules/agendamento/services/notificacoes/BullMqFilaNotificacoes.ts`;
  - `src/modules/agendamento/services/pagamentos/worker.ts`;
  - `src/core/subscriptions/services/reconciliacao/worker.ts`;
  - `src/shared/infra/redis/workers.spec.ts` (K6);
  - `package.json`, `CLAUDE.md`.

### docs

`README.md`, `specs/system/{roadmap,glossario}.md`, memórias.

### painel / agendar / contracts / ui

Nada.

## Ordem de execução

1. Registro, modo `encerrando`, `vigiarFila` e o registro no `vigiarWorker`, com testes.
2. Trocar `vigiarErrosRedis` por `vigiarFila` nas três filas; calar os `registro.then`; gate.
3. `desligamento.ts` + `gatilhos.ts`, com testes.
4. `env.ts`, `app.ts`, `server.ts`.
5. Runner (supervisor, cola e testes), `package.json` e `pnpm install`.
6. Fumaça isolada do runner (T13).
7. Docs e memórias.
8. typecheck, lint e test.

## Testes (o que cada um trava)

**`registro.spec.ts`**
- R1 registra e lista por tipo.
- R2 o mesmo objeto registrado duas vezes aparece uma vez.
- R3 as listas são cópias.
- R4 `esvaziar` limpa tudo.

**`conexaoRedis.spec.ts`** (acréscimos, com `sairDoEncerramentoParaTestes` no `afterEach`)
- C1 `criarConexaoRedis` registra.
- C2 depois de `entrarEmEncerramento()`, erro de conexão (inclusive `Connection is closed`) não loga e erro de
  comando loga.
- C3 `vigiarFila` registra e vigia.

**`workerBullMq.spec.ts`**
- V9 `vigiarWorker` registra o worker.

**`workers.spec.ts`**
- K6 com `aguardarRedis ⇒ false`, os dois repetíveis devolvem `null` **e** o registro contém o worker criado
  (`toContain`, por identidade). `esvaziar()` no `beforeEach`.
- K7 com `estaEncerrando() ⇒ true`, a rejeição do `registro` pendente não loga.

**`desligamento.spec.ts`** (fakes; `vi.useFakeTimers`)
- D1 ordem: HTTP e workers começam antes de qualquer um terminar; filas só depois dos dois; conexões depois; banco
  por último.
- D2 `close()` × `close(true)` pela `status` da conexão do worker; sem `status` ⇒ `close()`.
- D3 `quit()` × `disconnect()` pela `status` da conexão.
- D4 prazo: worker cujo `close` nunca resolve ⇒ após `prazoMs`, uma linha com "workers" e `sair(1)`; nenhuma etapa
  seguinte roda.
- D5 segundo pedido com origem `sinal` ⇒ `sair(1)` imediato; com origem `ipc` ⇒ nada, e o desligamento segue até
  `sair(0)`.
- D6 etapa que rejeita ⇒ uma linha `error`, as seguintes rodam, `sair(1)`.
- D7 tudo limpo ⇒ sete linhas exatas e `sair(0)`.
- D8 registro vazio e `servidor: null` ⇒ conclui sem erro.
- D9 etapa que rejeita com erro carregando `tenantId`/`email` em propriedades ⇒ a linha tem só a `message` (G3).
- D10 `entrarEmEncerramento` é chamado antes de qualquer `close`.
- D11 fila registrada **durante** a etapa 1 é fechada na etapa 2.
- D12 HTTP que não fecha ⇒ em `prazo/2`, `closeAllConnections()` e uma linha de aviso; `close` que devolve
  `ERR_SERVER_NOT_RUNNING` ⇒ erro de etapa.
- D13 `emAndamento()` é `false` antes do pedido e `true` depois.

**`gatilhos.spec.ts`** (processo = `EventEmitter`)
- G1 `SIGTERM`/`SIGINT`/`SIGHUP` ⇒ `pedir(nome, "sinal")`.
- G2 sem a flag ⇒ nenhum ouvinte de `message`/`disconnect`.
- G2b sem a flag e com `send` presente ⇒ idem (PM2, G1 do guard).
- G3 com a flag, `{ tipo: "aurea:desligar" }` ⇒ `pedir(_, "ipc")`; string, `null` e `{ tipo: "x" }` ⇒ nada.
- G4 com a flag, `disconnect` ⇒ `pedir(_, "ipc")`.
- G5 integração com o `criarDesligamento` real: `SIGINT` e depois IPC na mesma volta ⇒ um desligamento, sem
  `sair(1)` antecipado (CR-A1/B1).

**`app` (no `desligamento.spec.ts` ou num `app.desligamento.spec.ts` com supertest)**
- H1 `createApp({ desligando: () => true })` ⇒ resposta com `Connection: close`; sem a opção, o header não muda.

**`desligamento.gate.spec.ts`** (varredura de fonte sem comentários, molde do `workers.gate.spec.ts`)
- GT1 `new Queue(` só em `BullMqFilaNotificacoes.ts`, `pagamentos/worker.ts` e `reconciliacao/worker.ts`, todos com
  `vigiarFila(`.
- GT2 `process.on(`/`process.once(` em `src/`, fora de `*.spec.ts`, só em `gatilhos.ts`.
- GT3 `server.ts` chama `escutarPedidosDeDesligamento(` e `criarDesligamento(`.

**`supervisor.spec.ts`** (fakes de filho e relógio)
- S1 mudança ⇒ 300 ms ⇒ log com o caminho e `enviar({ tipo: "aurea:desligar" })`; filho sai ⇒ sobe novo; `matar`
  não é chamado.
- S2 filho não sai ⇒ `matar()` exatamente em `prazoMs + 2 000`, com a linha; depois sobe o novo.
- S3 rajada de mudanças (inclusive durante `desligando`) ⇒ **um** restart.
- S4 filho sai sozinho ⇒ linha "esperando mudança"; nada sobe até a próxima mudança.
- S5 `sinal` 1× ⇒ **nenhum** `enviar`; espera o `aoSair` ⇒ `sairDoRunner(0)`; `sairDoRunner` nunca é chamado antes
  do `aoSair`.
- S6 `sinal` 2× ⇒ `matar()` e `sairDoRunner(1)`.
- S7 `conectado() === false` ⇒ não chama `enviar`; `aoErro` disparado assíncrono ⇒ uma linha e o supervisor segue.
- S8 `sinal` com filho `parado` ⇒ `sairDoRunner(0)` na hora.
- S9 o prazo vem de `process.env`, senão do `.env`, senão 8 000 (função `lerPrazo` exportada pela cola, testada
  com um `.env` temporário).

## Riscos / rollback

- **Runner novo no caminho do dev diário.** A lógica é testada com fakes e a cola é mínima. Rollback: voltar a
  linha `dev:server` do `package.json` para o `ts-node-dev`. O desligamento continua valendo em POSIX/prod; no
  Windows volta o stall.
- **Restart ~2 s mais lento** (compilação a frio, CR-B7). Se incomodar, o cache de compilação vira item próprio.
- **Restart espera job ativo** (até 8 s). Esperado; só com trabalho em andamento.
- **`worker.opts.connection` é detalhe do BullMQ.** Se mudar numa atualização, o `pronta` cai em "sem status ⇒
  pronta" e o prazo global segura. O teste D2 trava a leitura.
- **Prazo estourado** ⇒ stall como hoje (até 150 s), agora com uma linha dizendo qual etapa. Com pagamentos, a
  trava do pagamento fica presa até 60 s (D3).

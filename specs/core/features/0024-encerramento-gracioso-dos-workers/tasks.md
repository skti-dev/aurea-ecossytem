# Tarefas — [0024] Encerramento gracioso dos workers do BullMQ

> Branch `feat/0024-encerramento-gracioso-dos-workers`, saindo de `staging`.
> Rodada 2 — após `spec-critique` e `invariantes-guard`.

## contracts (@aurea/contracts)
- (nada)

## api
- [x] T1 `shared/infra/desligamento/registro.ts`: `criarRegistro`, `registroDoProcesso`, dedupe, leitores com cópia, `esvaziar` — aceite: R1–R4 — invariante: nenhuma (sem dado de negócio)
- [x] T2 `conexaoRedis.ts`: `criarConexaoRedis` registra; `entrarEmEncerramento`/`estaEncerrando`/`sairDoEncerramentoParaTestes`; sentinela engole só erro de conexão em encerramento; `vigiarFila` — aceite: C1–C3; specs antigas verdes
- [x] T3 `workerBullMq.ts`: `vigiarWorker` registra o worker — aceite: V9
- [x] T4 `BullMqFilaNotificacoes.ts` (+ comentário do `lazyConnect` corrigido), `pagamentos/worker.ts`, `reconciliacao/worker.ts`: `vigiarFila`; `registro.then` calado com `estaEncerrando()` — aceite: K6, K7; K1–K5 verdes
- [x] T5 `desligamento.ts`: `criarDesligamento` (etapas, HTTP∥workers, sub-prazo do HTTP com `closeAllConnections`, `close`/`close(true)`, `quit`/`disconnect`, prazo, segundo pedido só por sinal, `houveErro`, flag `saiu`, `emAndamento`) — aceite: D1–D13 — invariante 1: D9 (só `message`)
- [x] T6 `gatilhos.ts`: `escutarPedidosDeDesligamento(processo, ambiente, pedir)`, `SIGHUP`, IPC só com `AUREA_RUNNER_DEV=1` — aceite: G1–G5 — invariante 3: G2/G2b/G3
- [x] T7 `env.ts`: `DESLIGAMENTO_PRAZO_MS` (1 000–60 000, padrão 8 000) + comentário da carência do orquestrador
- [x] T8 `app.ts`: `createApp({ desligando })` com `Connection: close` no topo — aceite: H1; suíte HTTP inteira verde
- [x] T9 `server.ts`: `servidor` do `listen`; `criarDesligamento` + `escutarPedidosDeDesligamento(process, process.env, …)`; `sair` com `exitCode` + `stdout.write` — aceite: GT3; iniciadores e avisos inalterados
- [x] T10 `desligamento.gate.spec.ts` (GT1–GT3, excluindo `*.spec.ts`) — aceite: verde; quebra com uma 4ª `new Queue(` sem `vigiarFila` ou um `process.on(` fora do `gatilhos.ts`
- [x] T11 `scripts/dev-servidor/supervisor.mjs` + `supervisor.spec.ts` (S1–S9; S9 sobre `lerPrazo` da cola)
- [x] T12 `scripts/dev-servidor.mjs`: cola com caminhos absolutos, `spawn` com `-r ts-node/register/transpile-only` + IPC + `AUREA_RUNNER_DEV=1`, `filho.on("error")`, vigias de `src`/`tsconfig.json`/`contracts/dist/index.cjs` com recuperação de erro, `lerPrazo` (env > `.env` > 8 000), timers de `node:timers`, sinais do runner
- [x] T13 `package.json`: `dev:server` ⇒ runner; `ts-node` 10.9.2 devDependency direta; remove `ts-node-dev`; `pnpm install`. Aceite: fumaça isolada por mim, sem tocar no stack do Augusto. Comando: `API_PORT=3399 REDIS_URL=redis://127.0.0.1:1 node scripts/dev-servidor.mjs` (sem Redis de propósito, para não disputar jobs com a api dele). Esperado:
  - `/health` responde;
  - `touch` num arquivo novo de `src/` (criado e apagado só para isso; o arquivo é ignorado pela api dele, que não o importa) ⇒ restart com as sete linhas `[desligamento]` e `/health` de volta;
  - o runner é encerrado pela árvore depois.

## docs
- [x] T14 `README.md` (runner, desligamento, tabela do Ctrl+C, carência do orquestrador), `apps/api/CLAUDE.md`, `glossario.md`, `roadmap.md` (#161 ▶ `core/0024`; resíduos a partir do #163, conferindo branches abertas)
- [x] T15 memórias `seabratech-dev-env-migrations` (assinatura do filho/pai, `parado` + `touch`) e `seabratech-bullmq-missing-lock-relogio` (restart ≠ stall)

## Validação final (Definition of Done)
- [x] `pnpm --filter @aurea/api typecheck` e `lint` sem novos erros (lint cobre o `.mjs`)
- [x] `pnpm --filter @aurea/api test` verde
- [x] Fluxo manual (Augusto, CA13) — testado em 2026-10-05:
  - `touch src/server.ts` com a api ociosa ⇒ sete linhas `[desligamento]` e a api de volta, túnel de pé;
  - restart durante uma notificação ⇒ um e-mail, sem `stalled`/`Missing lock`;
  - Redis parado ⇒ desligamento < 1 s.

## Notas de implementação (2026-10-05)

- api: 1917 testes verdes (115 arquivos). Novos:
  - `registro.spec.ts` (4), `desligamento.spec.ts` (15), `gatilhos.spec.ts` (6), `desligamento.gate.spec.ts` (3);
  - `app.desligamento.spec.ts` (2), `supervisor.spec.ts` (13);
  - acréscimos em `conexaoRedis.spec.ts` (C1–C3), `workerBullMq.spec.ts` (V9) e `workers.spec.ts` (K6, K6b, K7, K7b).
  - Typecheck e lint (inclusive os `.mjs`) limpos.
- Mutações conferidas (cada teste quebra quando a regra some):
  - sem o `estaEncerrando()` no `registro.then` ⇒ K7;
  - IPC tratado como segundo pedido ⇒ D5;
  - sem `closeAllConnections` ⇒ D12a.
- Fumaça isolada do runner (porta 3399, `REDIS_URL=redis://127.0.0.1:1`, sem tocar no stack do Augusto):
  - `/health` respondeu;
  - um arquivo novo em `src/` disparou o restart com as sete linhas `[desligamento]`, sem cascata de erro do Redis;
  - desligamento em ~0,6 s sem Redis; da mudança ao `/health` de volta, ~4,6 s;
  - ao encerrar o runner, a api da fumaça morreu junto (porta livre).
- Ajuste visto na fumaça: "concluído em 0 s" virou ms abaixo de 1 s (D8).
- O `pnpm install` tirou o link `apps/api/node_modules/ts-node-dev`. A api do Augusto que já estava no ar segue
  (a cópia do store continua); o próximo `pnpm dev` sobe pelo runner.
- Ctrl+C real não é simulável daqui (no Windows, `process.kill` é `TerminateProcess`): fica para o CA13.

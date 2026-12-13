# Critique — [0024] Encerramento gracioso dos workers do BullMQ

- **Rodada 1:** NO-GO. Um bloqueante (CR-A1 = CR-B1) e duas premissas ❌.
- **Rodada 2** (artefatos reescritos): **GO**, confiança **alta**.

Dois leitores adversariais independentes trabalharam em paralelo:
- **A**, api: desenho do desligamento contra BullMQ 6.1, ioredis 5.11 e Express;
- **B**, runner de dev: experimentos isolados no scratchpad, inclusive Ctrl+C real com `GenerateConsoleCtrlEvent`.

## Rodada 1 — achados e destino

| # | Sev. | Achado | Destino na rodada 2 |
|---|------|--------|---------------------|
| CR-A1 / CR-B1 | **bloqueante** | Um único Ctrl+C virava "segundo pedido": o filho recebe o SIGINT do console **e** o IPC do runner ⇒ `exit 1` sem desligamento. Provado no Windows (B) | D4: só **sinal** conta como segundo pedido; IPC/`disconnect` durante o desligamento são ignorados. D7: o runner não manda IPC no Ctrl+C. Testes G5, D5, S5 |
| ❌ premissa | ajuste | "Nenhum `process.on` em `src/`": existe em `senha.http.spec.ts:269` (CR-A5) | Tabela corrigida; o gate GT2 exclui `*.spec.ts` |
| ❌ premissa | ajuste | "Orçamento de até 60 s, `constantes.ts`" não existe. O certo é 8 s por chamada (`TIMEOUT_JOB_MS`) em lotes (CR-A8) | D3 reescrito: a rodada com pendências tende a passar de 8 s; residual da trava de 60 s presa |
| CR-A2 / CR-B2 | ajuste | Sob `concurrently -k`, Ctrl+C = `taskkill /T /F`; no Windows o filho morre com o runner (job object); o "filho órfão na 3333" só vale em POSIX | D7: tabela do Ctrl+C (`dev:server` × `pnpm dev`) e "runner nunca sai antes do filho". D8: motivo do `disconnect` corrigido. Fumaça trocada para restart por mudança |
| CR-A3 | ajuste | `server.close` + `closeIdleConnections` não fecham keep-alive **em uso**; pelo túnel, a etapa poderia não acabar | D2: middleware `Connection: close` + sub-prazo de `prazo/2` com `closeAllConnections`. H1, D12 |
| CR-A4 | ajuste | `registro.then` pendente dos repetíveis loga ao `disconnect` sem Redis | `estaEncerrando()` cala. K7 |
| CR-A6 | ajuste | Quem trava o `close()` é a conexão bloqueante, não a principal | Residual aceito no D5; o prazo cobre |
| CR-A7 | ajuste | Registro e flag de encerramento vazam entre testes do mesmo arquivo | `esvaziar()` e `sairDoEncerramentoParaTestes()`; K6 por identidade |
| CR-B3 | ajuste | `send` em canal fechado **emite** `error` (não lança) ⇒ runner cai e o `-k` derruba o túnel | `filho.on("error")` + `connected` antes de enviar. S7 com `error` assíncrono |
| CR-B4 | ajuste | Vigiar o `dist` inteiro do contracts ⇒ dois restarts por salvamento; pasta apagada ensurdece o vigia | Só `dist/index.cjs` (o que o ts-node-dev vigiava), `on("error")` com recriação; `tsconfig.json` também |
| CR-B5 | ajuste | Prazo do runner (`process.env`) × prazo da api (`.env`): descompasso real | `lerPrazo`: env > `dotenv.parse(.env)` > 8 000. S9 |
| CR-B6 | ajuste | Lint de `scripts/**` sem globais de timer | Timers injetados no supervisor; a cola importa de `node:timers` |
| CR-A9 | nota | E-mail de redefinição com `void` pode se perder no desligamento | Residual registrado na spec |
| CR-A10 | nota | O `lazyConnect` da `BullMqFilaNotificacoes` não tem efeito (o `new Queue` conecta) | Comentário corrigido (T4); a regra `quit`/`disconnect` já cobre |
| CR-A11 | nota | "Com force o BullMQ fecha a conexão" é impreciso | D3 corrigido (`backend.closing`) |
| CR-A12 | nota | `process.exit` pode truncar as últimas linhas no Windows | `sair` com `exitCode` + `stdout.write("", cb)` |
| CR-A13 | nota | Faltavam testes: "sem status ⇒ pronta" e `ERR_SERVER_NOT_RUNNING` | D2, D12 |
| CR-B7 | nota | ts-node puro: mesma metadata e mesmas opções (✅), mas o restart fica ~2,2 s mais lento (sem cache) | Custo declarado no D7; cache fora de escopo |
| CR-B8 | nota | Perde-se `rs`+Enter e a linha "Restarting: <arquivo>" | Runner loga o arquivo; `rs` aceito como perda |
| CR-B9 | nota | Linha de comando igual entre worktrees | Caminhos absolutos |
| CR-B10 | nota | `SIGHUP` (fechar o console) fora dos gatilhos | Incluído |
| CR-B11 | nota | IPC no boot ok; vitest pega `scripts/**/*.spec.ts`; typecheck não cobre `scripts/` | Aceito |

Premissas conferidas ✅ pelos dois leitores, linha a linha:
- `worker.js:748-754`, `:598`, `:733-735`;
- `create-backend.js:37`, `redis-connection.js:503`, `queue-base.js:27`;
- `Redis.js:379`, `application.js:633-635`;
- idempotência de pagamentos (`EscritorPagamentoReserva.ts`, `ReembolsarSessaoService.ts:109`,
  `DevolverTarifaPlataformaService.ts:65`).

## Rodada 2 — dimensões

- **Produto:** resolve o stall no restart do dev, o caso real de hoje, e prepara o deploy. Os limites estão
  explícitos: o Ctrl+C no `pnpm dev` segue à força, e o restart fica ~2 s mais lento.
- **Direção cross-app:** só api. Sem contrato.
- **Invariantes:** ver `invariantes-guard.md`. Os ajustes G1–G4 foram incorporados.
- **Padrões:**
  - PT-BR;
  - gates no molde dos `*.gate.spec.ts`;
  - fakes injetados, sem Redis nos testes;
  - `process.on` num lugar só;
  - conexões pela fábrica única.
- **Tasks ↔ plano:** todo CA tem teste nomeado (CA1 → G1–G4; CA2 → D1; CA3 → D2/D3; CA4 → D4; CA5 → D5/G5; CA6 →
  D6/D9; CA7 → C2/K7; CA8 → H1/D12; CA9 → K6/V9/C1/C3; CA10 → GT1–GT3; CA11 → S1–S9). CA13 é a verificação
  do Augusto.
- **Riscos/rollback:** rollback do runner numa linha do `package.json`.

**Veredito: GO.**

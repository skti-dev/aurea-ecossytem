#!/usr/bin/env node

/**
 * Runner de dev da api (core/0024) — substitui `ts-node-dev --respawn --transpile-only --exit-child`.
 *
 * O `ts-node-dev` reinicia matando a api na hora (no Windows, `TerminateProcess`: nenhum ouvinte roda), e todo job
 * ativo do BullMQ virava stall. Este runner PEDE o desligamento por IPC e espera a api sair sozinha antes de matar.
 * A lógica mora em `dev-servidor/supervisor.mjs` (testada); aqui só a cola com o mundo real.
 *
 * - Compila com o MESMO ts-node, em `transpile-only` (o tsx/esbuild não emite `emitDecoratorMetadata`, de que o
 *   tsyringe depende).
 * - Vigia `src/` (menos specs), o `tsconfig.json` e o `index.cjs` do `@aurea/contracts` — o que o ts-node-dev vigiava.
 * - Ctrl+C: espera a api encerrar (ela recebe o sinal do console) e sai. Sob o `concurrently -k` (`pnpm dev`), o
 *   Ctrl+C continua matando a árvore à força, como antes.
 *
 * Para achar os processos (memória "matar só o filho"): a api é o `node` com `ts-node/register/transpile-only` e o
 * caminho absoluto de `src/server.ts` na linha de comando; este runner, o que tem `scripts/dev-servidor.mjs`.
 */

import { spawn } from "node:child_process";
import { existsSync, watch } from "node:fs";
import path from "node:path";
import { setTimeout, clearTimeout } from "node:timers";
import { fileURLToPath } from "node:url";
import { criarSupervisor } from "./dev-servidor/supervisor.mjs";
import { lerPrazo } from "./dev-servidor/prazo.mjs";

const RAIZ_API = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SERVER_TS = path.join(RAIZ_API, "src", "server.ts");
const PASTA_SRC = path.join(RAIZ_API, "src");
const TSCONFIG = path.join(RAIZ_API, "tsconfig.json");
const DIST_CONTRACTS = path.resolve(RAIZ_API, "..", "..", "packages", "contracts", "dist");
const INDICE_CONTRACTS = "index.cjs";

const log = (linha) => console.log(linha);

const supervisor = criarSupervisor({
  iniciarFilho() {
    const filho = spawn(process.execPath, ["-r", "ts-node/register/transpile-only", SERVER_TS], {
      cwd: RAIZ_API,
      stdio: ["inherit", "inherit", "inherit", "ipc"],
      env: { ...process.env, TS_NODE_TRANSPILE_ONLY: "true", AUREA_RUNNER_DEV: "1" }
    });
    return {
      conectado: () => filho.connected,
      // Com callback, o erro de canal vai para ele (e não vira `error` sem dono).
      enviar: (mensagem) =>
        filho.send(mensagem, (erro) => {
          if (erro) log(`[dev] canal com a api: ${erro.message}`);
        }),
      matar: () => filho.kill(),
      aoSair: (cb) => filho.on("exit", (codigo) => cb(codigo)),
      aoErro: (cb) => filho.on("error", cb)
    };
  },
  prazoMs: lerPrazo({ ambiente: process.env, caminhoDoEnv: path.join(RAIZ_API, ".env") }),
  log,
  agendar: (fn, ms) => setTimeout(fn, ms),
  cancelar: (timer) => clearTimeout(timer),
  sairDoRunner: (codigo) => process.exit(codigo)
});

/**
 * `fs.watch` com recuperação: se a pasta some (um `rm -rf dist`), o vigia morre ou fica surdo. Loga, fecha e tenta
 * de novo a cada 1 s até o alvo voltar. Em pasta, `filtro` recebe o caminho relativo a ela.
 */
function vigiar(alvo, { pasta, recursivo = false, filtro = () => true }) {
  const tentar = () => {
    if (!existsSync(alvo)) {
      setTimeout(tentar, 1_000);
      return;
    }
    try {
      const vigia = watch(alvo, { recursive: recursivo }, (_evento, nome) => {
        const dentro = nome ? String(nome) : "";
        if (pasta && !filtro(dentro)) return;
        const mudou = pasta ? path.join(alvo, dentro) : alvo;
        supervisor.mudou(path.relative(RAIZ_API, mudou).split(path.sep).join("/"));
      });
      vigia.on("error", (erro) => {
        log(`[dev] vigia de ${path.relative(RAIZ_API, alvo)} caiu (${erro.message}) — recriando.`);
        vigia.close();
        setTimeout(tentar, 1_000);
      });
    } catch (erro) {
      log(`[dev] não deu para vigiar ${path.relative(RAIZ_API, alvo)} (${erro.message}) — tentando de novo.`);
      setTimeout(tentar, 1_000);
    }
  };
  tentar();
}

vigiar(PASTA_SRC, { pasta: true, recursivo: true, filtro: (nome) => nome !== "" && !/\.(spec|test)\.ts$/.test(nome) });
vigiar(TSCONFIG, { pasta: false });
vigiar(DIST_CONTRACTS, { pasta: true, filtro: (nome) => nome === INDICE_CONTRACTS });

for (const sinal of ["SIGINT", "SIGHUP", "SIGTERM"]) {
  process.on(sinal, () => supervisor.sinal(sinal));
}

supervisor.iniciar();

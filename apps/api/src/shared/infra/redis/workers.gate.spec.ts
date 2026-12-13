import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * GUARDA ESTRUTURAL: todo `Worker` do BullMQ da api sobe com a trava da casa (core/0023).
 *
 * A trava de 30 s padrão do BullMQ expira num salto de relógio do Redis ou numa pausa longa do processo, e o job
 * é reprocessado com a execução original ainda rodando. A correção mora num lugar só (`workerBullMq.ts`) — e um
 * worker novo que esquecesse `opcoesDoWorker` voltaria em silêncio aos 30 s. Esta lista fechada é o que impede.
 *
 * Forma herdada dos `*.gate.spec.ts` da casa: lista nomeada + varredura de fonte sem comentários, em `src/` E
 * `scripts/` (um worker num script de operação nasceria fora de `src/`).
 *
 * ⚠️ Se este teste quebrou porque nasceu um worker, acrescente-o à lista **depois** de ele usar
 * `opcoesDoWorker(...)` e `vigiarWorker(...)` — é isso que a segunda asserção confere.
 */

const RAIZ_API = join(__dirname, "..", "..", "..", "..");
const RAIZES = [join(RAIZ_API, "src"), join(RAIZ_API, "scripts")];

/** Os workers BullMQ da api. Caminhos relativos a `apps/api`, com `/`. */
const WORKERS = [
  /** Avisos de conta do núcleo, com retentativa (core/0037). */
  "src/core/avisos/worker.ts",
  /** Limpeza de cadastros pendentes e tokens de redefinição vencidos (core/0037). */
  "src/core/limpeza/worker.ts",
  /** Reconciliação de assinaturas com o Stripe (0013). */
  "src/core/subscriptions/services/reconciliacao/worker.ts",
  /** Notificações por e-mail (agendamento/0006). */
  "src/modules/agendamento/services/notificacoes/worker.ts",
  /** Reconciliação dos pagamentos da reserva (agendamento/0029). */
  "src/modules/agendamento/services/pagamentos/worker.ts"
].sort();

/**
 * Os `Worker` de `node:worker_threads` (não são BullMQ e não têm trava): fora da lista acima, mas também FECHADOS — um
 * arquivo aqui precisa importar o `Worker` de `node:worker_threads` e não pode importar nada do `bullmq`.
 */
const WORKERS_DE_THREAD = [
  /** Pool de senha (core/0033). */
  "src/shared/infra/cripto/poolBcrypt.ts"
].sort();

function semComentarios(fonte: string): string {
  return fonte.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
}

function fontes(raiz: string): Array<{ caminho: string; conteudo: string }> {
  if (!existsSync(raiz)) return [];
  const saida: Array<{ caminho: string; conteudo: string }> = [];
  for (const entrada of readdirSync(raiz, { withFileTypes: true })) {
    const caminho = join(raiz, entrada.name);
    if (entrada.isDirectory()) {
      if (entrada.name === "node_modules" || entrada.name === "dist") continue;
      saida.push(...fontes(caminho));
    } else if (entrada.name.endsWith(".ts") && !entrada.name.includes(".spec.")) {
      saida.push({ caminho, conteudo: semComentarios(readFileSync(caminho, "utf8")) });
    }
  }
  return saida;
}

function relativo(caminho: string): string {
  return relative(RAIZ_API, caminho).split("\\").join("/");
}

const CRIA_WORKER = /\bnew\s+Worker\s*[<(]/;
const NUMERO_DE_TRAVA = /\b(?:lockDuration|lockRenewTime|stalledInterval|maxStalledCount)\s*:/;

const TODAS = RAIZES.flatMap(fontes);

describe("[core/0023] workers BullMQ com a trava da casa", () => {
  it("a lista de workers é FECHADA", () => {
    const encontrados = TODAS.filter(({ conteudo }) => CRIA_WORKER.test(conteudo))
      .map(({ caminho }) => relativo(caminho))
      .sort();
    expect(encontrados).toEqual([...WORKERS, ...WORKERS_DE_THREAD].sort());
  });

  it.each(WORKERS_DE_THREAD)("%s cria um Worker de `node:worker_threads`, sem nada do bullmq", (arquivo) => {
    const fonte = TODAS.find(({ caminho }) => relativo(caminho) === arquivo)!.conteudo;
    expect(fonte).toMatch(/import\s*\{\s*Worker\s*\}\s*from\s*"node:worker_threads"/);
    expect(fonte).not.toMatch(/["']bullmq["']/);
  });

  it.each(WORKERS)("%s usa opcoesDoWorker e vigiarWorker, sem número de trava próprio", (arquivo) => {
    const fonte = TODAS.find(({ caminho }) => relativo(caminho) === arquivo);
    expect(fonte, "arquivo listado existe").toBeDefined();
    expect(fonte!.conteudo).toMatch(/\bopcoesDoWorker\(/);
    expect(fonte!.conteudo).toMatch(/\bvigiarWorker\(/);
    expect(fonte!.conteudo).not.toMatch(NUMERO_DE_TRAVA);
  });

  it("os números da trava moram só no workerBullMq.ts", () => {
    const comNumero = TODAS.filter(({ conteudo }) => NUMERO_DE_TRAVA.test(conteudo)).map(({ caminho }) =>
      relativo(caminho)
    );
    expect(comNumero).toEqual(["src/shared/infra/redis/workerBullMq.ts"]);
  });
});

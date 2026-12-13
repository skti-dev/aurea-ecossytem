import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * GUARDA ESTRUTURAL do desligamento gracioso (core/0024).
 *
 * O desligamento fecha o que está no registro — e o registro só conhece o que passou pelos pontos obrigatórios. Uma
 * `Queue` nova sem `vigiarFila` ficaria aberta (e, sem Redis, com o registro pendurado); um `process.on` espalhado
 * num módulo faria dois desligamentos competirem. Estas listas fechadas impedem os dois.
 *
 * Workers: o `workers.gate.spec.ts` (core/0023) já exige `vigiarWorker` de todo `new Worker(`, e o `vigiarWorker`
 * registra.
 *
 * Forma herdada dos `*.gate.spec.ts` da casa: lista nomeada + varredura de fonte sem comentários, em `src/` e
 * `scripts/`. Os `*.spec.ts` ficam fora (um teste pode ouvir `unhandledRejection`).
 */

const RAIZ_API = join(__dirname, "..", "..", "..", "..");
const RAIZES = [join(RAIZ_API, "src"), join(RAIZ_API, "scripts")];

/** As `Queue` do BullMQ da api. Caminhos relativos a `apps/api`, com `/`. */
const FILAS = [
  /** Fila dos avisos de conta do núcleo (core/0037). */
  "src/core/avisos/BullMqFilaAvisosConta.ts",
  /** Limpeza de vencidos (core/0037) — o agendador do repetível. */
  "src/core/limpeza/worker.ts",
  /** Reconciliação de assinaturas com o Stripe (0013) — o agendador do repetível. */
  "src/core/subscriptions/services/reconciliacao/worker.ts",
  /** Fila das notificações (agendamento/0006). */
  "src/modules/agendamento/services/notificacoes/BullMqFilaNotificacoes.ts",
  /** Reconciliação dos pagamentos da reserva (agendamento/0029) — o agendador do repetível. */
  "src/modules/agendamento/services/pagamentos/worker.ts"
].sort();

const OUVE_O_PROCESSO = "src/shared/infra/desligamento/gatilhos.ts";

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
    } else if (/\.(ts|mjs)$/.test(entrada.name) && !entrada.name.includes(".spec.")) {
      saida.push({ caminho, conteudo: semComentarios(readFileSync(caminho, "utf8")) });
    }
  }
  return saida;
}

function relativo(caminho: string): string {
  return relative(RAIZ_API, caminho).split("\\").join("/");
}

const TODAS = RAIZES.flatMap(fontes);
const DE_SRC = TODAS.filter(({ caminho }) => relativo(caminho).startsWith("src/"));

describe("[core/0024] desligamento: o que fecha está no registro", () => {
  it("GT1 a lista de `new Queue(` é FECHADA, e todas passam por vigiarFila", () => {
    const encontrados = TODAS.filter(({ conteudo }) => /\bnew\s+Queue\s*[<(]/.test(conteudo))
      .map(({ caminho }) => relativo(caminho))
      .sort();
    expect(encontrados).toEqual(FILAS);

    for (const arquivo of FILAS) {
      const fonte = TODAS.find(({ caminho }) => relativo(caminho) === arquivo)!;
      expect(fonte.conteudo, arquivo).toMatch(/\bvigiarFila\(/);
      expect(fonte.conteudo, `${arquivo} sem vigiarErrosRedis na fila`).not.toMatch(/\bvigiarErrosRedis\(/);
    }
  });

  it("GT2 `process.on(`/`process.once(` em src/ (fora de specs) só no arquivo dos gatilhos", () => {
    const ouvem = DE_SRC.filter(({ conteudo }) => /\bprocess\s*\.\s*(?:on|once|addListener)\s*\(/.test(conteudo))
      .map(({ caminho }) => relativo(caminho));
    expect(ouvem).toEqual([]);

    // O arquivo dos gatilhos recebe o processo por parâmetro (`processo.on`), e é o único que o faz.
    const recebemProcesso = DE_SRC.filter(({ conteudo }) => /\bprocesso\.on\(/.test(conteudo)).map(({ caminho }) =>
      relativo(caminho)
    );
    expect(recebemProcesso).toEqual([OUVE_O_PROCESSO]);
  });

  it("GT3 o server.ts liga o desligamento", () => {
    const server = DE_SRC.find(({ caminho }) => relativo(caminho) === "src/server.ts")!;
    expect(server.conteudo).toMatch(/\bescutarPedidosDeDesligamento\(\s*process\s*,\s*process\.env\s*,/);
    expect(server.conteudo).toMatch(/\bcriarDesligamento\(/);
  });
});

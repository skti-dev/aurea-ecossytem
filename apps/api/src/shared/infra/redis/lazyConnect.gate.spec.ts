import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * GUARDA ESTRUTURAL: `lazyConnect` só na conexão do hold (agendamento/0040; CR1 do critique da core/0037).
 *
 * Numa conexão entregue ao BullMQ, o `lazyConnect` deixa o cliente no estado `wait`, e a inicialização da `Queue`
 * chama `client.connect()` (`bullmq/.../redis-connection.js`, `waitUntilReady`). O ioredis rejeita esse `connect()` no
 * primeiro `close`: uma fila que nasce com o Redis fora fica com a inicialização rejeitada para sempre, e todo `add`
 * falha com "Connection is closed." até o restart — mesmo depois de o Redis voltar. O defeito nasceu na fila de
 * notificações e foi copiado para a de avisos da core/0037; esta lista fechada é o que impede a próxima cópia.
 *
 * O hold (`RedisHoldStore`) fica de fora com razão: não usa o BullMQ, o ioredis conecta sozinho no primeiro comando, e o
 * `maxRetriesPerRequest: 1` falha rápido de propósito (superfície pública fail-closed — agendamento/0036, core/0025).
 *
 * ⚠️ Se este teste quebrou porque uma conexão nova ganhou a opção: se ela é do BullMQ (Worker/Queue), não ponha. Se é
 * uma conexão crua como a do hold, acrescente o arquivo dizendo por quê.
 */

const RAIZ_API = join(__dirname, "..", "..", "..", "..");
const RAIZES = [join(RAIZ_API, "src"), join(RAIZ_API, "scripts")];

const PERMITIDOS = ["src/shared/infra/contadores/RedisHoldStore.ts"];

/** Os arquivos que tocam o Redis (o mesmo recorte do `commandTimeout.gate.spec.ts`). */
const TOCA_O_REDIS = /\bcriarConexaoRedis\b|from "ioredis"|from "bullmq"/;

/** A OPÇÃO (`lazyConnect:`), não a palavra num comentário. */
const DEFINE_LAZY = /\blazyConnect\s*:/;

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
    } else if (/\.(?:ts|mjs|js)$/.test(entrada.name) && !entrada.name.includes(".spec.")) {
      saida.push({ caminho, conteudo: semComentarios(readFileSync(caminho, "utf8")) });
    }
  }
  return saida;
}

function relativo(caminho: string): string {
  return relative(RAIZ_API, caminho).split("\\").join("/");
}

describe("[agendamento/0040] lazyConnect só na conexão do hold", () => {
  it("a lista de quem define `lazyConnect` é FECHADA", () => {
    const encontrados = RAIZES.flatMap(fontes)
      .filter(({ conteudo }) => TOCA_O_REDIS.test(conteudo) && DEFINE_LAZY.test(conteudo))
      .map(({ caminho }) => relativo(caminho))
      .sort();
    expect(encontrados).toEqual(PERMITIDOS);
  });

  it("o padrão pega a opção numa conexão de fila e ignora a palavra num comentário", () => {
    const fila = `criarConexaoRedis("notificacoes", { maxRetriesPerRequest: null, lazyConnect: true });`;
    expect(DEFINE_LAZY.test(semComentarios(fila))).toBe(true);
    expect(DEFINE_LAZY.test(semComentarios(`const o = { lazyConnect : false };`))).toBe(true);
    expect(DEFINE_LAZY.test(semComentarios(`// sem lazyConnect: a fila espera o Redis\nconst x = 1;`))).toBe(false);
    expect(DEFINE_LAZY.test(semComentarios(`/** o \`lazyConnect\`: só no hold */`))).toBe(false);
  });
});

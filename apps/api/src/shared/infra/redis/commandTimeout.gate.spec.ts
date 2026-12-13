import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * GUARDA ESTRUTURAL: prazo de comando e de socket só na conexão do hold (core/0025, D2).
 *
 * O `commandTimeout` do ioredis vale para TODO comando, inclusive os bloqueantes (`BZPOPMIN` dos workers), e um INFO
 * estourado no arranque mata a `Queue` do BullMQ até o restart (spec da 0025, F2/F6). O `socketTimeout` tem o mesmo
 * alcance. Na conexão do hold (`RedisHoldStore`) os dois são o que deixa a superfície pública fail-closed com prazo; nas
 * do BullMQ, a fila espera o Redis voltar e o prazo fica no chamador (`comPrazo`).
 *
 * ⚠️ Se este teste quebrou porque uma conexão nova ganhou a opção: se ela é do BullMQ (Worker/Queue), não ponha —
 * use o `comPrazo` em quem espera. Se é uma conexão crua e simples como a do hold, acrescente o arquivo dizendo por quê.
 */

const RAIZ_API = join(__dirname, "..", "..", "..", "..");
const RAIZES = [join(RAIZ_API, "src"), join(RAIZ_API, "scripts")];

const PERMITIDOS = ["src/shared/infra/contadores/RedisHoldStore.ts"];

/**
 * Só os arquivos que tocam o Redis: o `socketTimeout` também é opção de outras bibliotecas (o do SMTP, no
 * `transporteEmail.ts`). Toda conexão da api nasce no `criarConexaoRedis` (core/0024), e o BullMQ recebe as opções nos
 * arquivos que o importam.
 */
const TOCA_O_REDIS = /\bcriarConexaoRedis\b|from "ioredis"|from "bullmq"/;

/** A OPÇÃO (`commandTimeout:`), não a palavra num comentário. */
const DEFINE_PRAZO = /\b(?:commandTimeout|socketTimeout)\s*:/;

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

describe("[core/0025] commandTimeout/socketTimeout só na conexão do hold", () => {
  it("a lista de quem define o prazo é FECHADA", () => {
    const encontrados = RAIZES.flatMap(fontes)
      .filter(({ conteudo }) => TOCA_O_REDIS.test(conteudo) && DEFINE_PRAZO.test(conteudo))
      .map(({ caminho }) => relativo(caminho))
      .sort();
    expect(encontrados).toEqual(PERMITIDOS);
  });

  it("o recorte pega quem toca o Redis (o caso do SMTP fica de fora)", () => {
    expect(TOCA_O_REDIS.test(`import { Worker } from "bullmq";`)).toBe(true);
    expect(TOCA_O_REDIS.test(`const c = criarConexaoRedis("x");`)).toBe(true);
    expect(TOCA_O_REDIS.test(`import nodemailer from "nodemailer";`)).toBe(false);
  });

  it("o padrão pega a opção numa conexão de worker e ignora a palavra num comentário", () => {
    const worker = `criarConexaoRedis("notificacoes", { maxRetriesPerRequest: null, commandTimeout: 1_000 });`;
    expect(DEFINE_PRAZO.test(semComentarios(worker))).toBe(true);
    expect(DEFINE_PRAZO.test(semComentarios(`const o = { socketTimeout : 3000 };`))).toBe(true);
    expect(DEFINE_PRAZO.test(semComentarios(`// sem commandTimeout: aqui o BullMQ espera\nconst x = 1;`))).toBe(false);
    expect(DEFINE_PRAZO.test(semComentarios(`/** o \`commandTimeout\`: só no hold */`))).toBe(false);
  });
});

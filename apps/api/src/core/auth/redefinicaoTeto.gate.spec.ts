import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * GUARDAS ESTRUTURAIS do esqueci-senha (core/0031, #201, #204), sobre a fonte SEM comentários.
 *
 * A suíte HTTP usa mocks: ela prova que a condição está no `where` e que `count: 0` não envia, mas não vê a forma.
 * Três refatorações plausíveis passariam nela e reabririam o que a 0031 fechou:
 *
 * - **O `upsert` de volta.** Ele não repete o teto nem o intervalo: dois pedidos simultâneos passam os dois (#204).
 * - **O `tokenHash` fora do `select`.** Chega `undefined` ao `where` da rotação e o Prisma IGNORA filtro `undefined`:
 *   a guarda some em silêncio.
 * - **Aguardar o envio para decidir o desfazer** (a forma antiga do `IniciarCadastroService`, até a core/0033). Prende
 *   a vaga do freio pelo SMTP só quando a conta existe — o oráculo da 0029 (G1 do guard da 0031).
 *
 * O gate da 0029 (`core/posResposta.gate.spec.ts`) trava o `execute`, o construtor, a rota e o mecanismo; este trava
 * o corpo do `processar` e do `desfazer`.
 */
const ARQUIVO = join(__dirname, "services", "SolicitarRedefinicaoSenhaService.ts");

function semComentarios(fonte: string): string {
  return fonte.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
}

const normalizar = (s: string) => s.replace(/\s+/g, " ").replace(/,\s*([)}])/g, " $1").trim();

/** O trecho entre o delimitador que abre logo depois de `inicio` e o que o fecha, casando aninhados. */
function bloco(fonte: string, inicio: number, abre: "{" | "("): string {
  const fecha = abre === "{" ? "}" : ")";
  const i = fonte.indexOf(abre, inicio);
  let profundidade = 0;
  for (let j = i; j < fonte.length; j++) {
    if (fonte[j] === abre) profundidade++;
    else if (fonte[j] === fecha && --profundidade === 0) return fonte.slice(i + 1, j);
  }
  return "";
}

const fonte = semComentarios(readFileSync(ARQUIVO, "utf8"));
const processar = bloco(fonte, fonte.search(/\n\s*private\s+async\s+processar\s*\(/), "{");
const desfazer = bloco(fonte, fonte.search(/\n\s*private\s+async\s+desfazer\s*\(/), "{");

/** Os argumentos de cada chamada `<prefixo>(` dentro de `trecho`, normalizados. */
function chamadas(trecho: string, prefixo: string): string[] {
  const saida: string[] = [];
  let i = trecho.indexOf(prefixo);
  while (i > -1) {
    saida.push(normalizar(bloco(trecho, i + prefixo.length - 1, "(")));
    i = trecho.indexOf(prefixo, i + 1);
  }
  return saida;
}

describe("[core/0031] esqueci-senha — a forma da rotação, da criação e do desfazer", () => {
  it("anti-vacuidade: os corpos foram achados", () => {
    expect(processar).toContain("tokenRedefinicaoSenha");
    expect(desfazer).toContain("tokenRedefinicaoSenha");
  });

  it("nenhum `upsert` no serviço (#204)", () => {
    expect(fonte).not.toMatch(/\.upsert\s*\(/);
  });

  it("a leitura do token seleciona o `tokenHash` (sem ele, o `where` da rotação perde a guarda)", () => {
    const leituras = chamadas(processar, "tokenRedefinicaoSenha.findUnique(");
    expect(leituras).toHaveLength(1);
    expect(leituras[0]).toMatch(/select: \{[^}]*\btokenHash: true\b/);
  });

  it("a rotação é um updateMany condicional: tokenHash lido, teto e intervalo no `where`", () => {
    const rotacoes = chamadas(processar, "tokenRedefinicaoSenha.updateMany(");
    expect(rotacoes).toHaveLength(1);
    const [rotacao] = rotacoes as [string];
    const where = normalizar(bloco(rotacao, rotacao.indexOf("where:"), "{"));
    expect(where).toContain("userId: user.id");
    expect(where).toContain("tokenHash: antes.tokenHash");
    expect(where).toContain("envios: { lt: MAX_ENVIOS_REDEFINICAO }");
    expect(where).toMatch(/ultimoEnvioEm: \{ lte: /);
    expect(processar).toMatch(/if\s*\(\s*count\s*===\s*0\s*\)\s*return\s*;/);
  });

  it("INVARIANTE 1: a criação grava o tenantId do User", () => {
    const criacoes = chamadas(processar, "tokenRedefinicaoSenha.create(");
    expect(criacoes).toHaveLength(1);
    expect(criacoes[0]).toContain("tenantId: user.tenantId");
    expect(criacoes[0]).toContain("userId: user.id");
  });

  it("o desfazer só pega a linha pelo `userId` e pelo token NOVO, nos dois ramos", () => {
    const escritas = [
      ...chamadas(desfazer, "tokenRedefinicaoSenha.updateMany("),
      ...chamadas(desfazer, "tokenRedefinicaoSenha.deleteMany(")
    ];
    expect(escritas).toHaveLength(2);
    for (const e of escritas) expect(e).toContain("where: { userId, tokenHash: tokenHashNovo }");
    expect(desfazer).not.toMatch(/tokenRedefinicaoSenha\.(create|update|delete)\s*\(/);
  });

  it("G1: o envio e o desfazer só existem dentro do `acompanhar` — nunca aguardados no `processar`", () => {
    expect(processar).not.toMatch(/await\s+this\.email\b/);
    expect(processar).not.toMatch(/await\s+tarefasRedefinicao\b/);

    const inicio = processar.indexOf("tarefasRedefinicao.acompanhar(");
    expect(inicio).toBeGreaterThan(-1);
    // Dentro do `acompanhar` o desfazer pode ser aguardado (no handler da rejeição): ali ele já está fora da vaga.
    const acompanhado = bloco(processar, inicio + "tarefasRedefinicao.acompanhar".length, "(");
    const fora = processar.replace(acompanhado, "");

    expect([...processar.matchAll(/this\.email\.execute\(/g)]).toHaveLength(1);
    expect(acompanhado).toContain("this.email.execute(");
    expect(acompanhado).toContain("this.desfazer(");
    expect(fora).not.toMatch(/this\.email\b/);
    expect(fora).not.toMatch(/this\.desfazer\b/);
  });
});

import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { INTERATIVAS_POR_FUNDO } from "../shared/infra/cripto/poolBcrypt";

/**
 * GUARDAS ESTRUTURAIS do ponto único da senha e do pool de workers (core/0033, E1, E6).
 *
 * - **E1** — o `bcryptjs` mora num arquivo só (`poolBcrypt.ts`), e o resto de `src/` passa pelo `senhas` de
 *   `senha.ts`. Um `import bcrypt` esquecido num serviço voltaria a rodar o hash na thread principal.
 * - **E6** — a prioridade não descarta: as filas só crescem por `push` e só andam por `shift`; a escolha é a do D3; a
 *   rejeição mora só nos quatro pontos permitidos. Um `if (fila.length > N) rejeitar` reabriria o canal de ocupação
 *   que a core/0029 fechou.
 * - Só o cadastro usa a prioridade de fundo; a conferência é sempre interativa.
 */
const RAIZ_API = join(__dirname, "..", "..");
const RAIZ_SRC = join(RAIZ_API, "src");
const POOL_TS = "src/shared/infra/cripto/poolBcrypt.ts";
const SENHA_TS = "src/shared/infra/cripto/senha.ts";
const CADASTRO_TS = "src/core/onboarding/services/IniciarCadastroService.ts";

function semComentarios(fonte: string): string {
  return fonte.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
}

const relativo = (caminho: string) => relative(RAIZ_API, caminho).split("\\").join("/");

function arquivos(raiz: string, incluirSpecs: boolean): Array<{ caminho: string; bruto: string; codigo: string }> {
  const saida: Array<{ caminho: string; bruto: string; codigo: string }> = [];
  for (const entrada of readdirSync(raiz, { withFileTypes: true })) {
    const caminho = join(raiz, entrada.name);
    if (entrada.isDirectory()) {
      if (entrada.name === "node_modules" || entrada.name === "dist") continue;
      saida.push(...arquivos(caminho, incluirSpecs));
    } else if (entrada.name.endsWith(".ts") && (incluirSpecs || !entrada.name.includes(".spec."))) {
      const bruto = readFileSync(caminho, "utf8");
      saida.push({ caminho: relativo(caminho), bruto, codigo: semComentarios(bruto) });
    }
  }
  return saida;
}

const FONTES = arquivos(RAIZ_SRC, false);
const pool = FONTES.find((f) => f.caminho === POOL_TS)!.codigo;

/** Corpo (entre as chaves) do método cuja declaração casa `declaracao`. */
function corpo(fonte: string, declaracao: RegExp): string {
  const m = declaracao.exec(fonte);
  if (!m) return "";
  const abre = fonte.indexOf("{", m.index + m[0].length - 1);
  let profundidade = 0;
  for (let i = abre; i < fonte.length; i++) {
    if (fonte[i] === "{") profundidade++;
    else if (fonte[i] === "}" && --profundidade === 0) return fonte.slice(abre + 1, i);
  }
  return "";
}

/** Cada chamada que casa `padrao` (terminado em `(`), até o parêntese que a fecha. */
function chamadas(fonte: string, padrao: RegExp): string[] {
  const saida: string[] = [];
  for (const m of fonte.matchAll(new RegExp(padrao.source, "g"))) {
    let profundidade = 0;
    let fim = m.index! + m[0].length - 1;
    for (; fim < fonte.length; fim++) {
      if (fonte[fim] === "(") profundidade++;
      else if (fonte[fim] === ")" && --profundidade === 0) break;
    }
    saida.push(fonte.slice(m.index!, fim + 1));
  }
  return saida;
}

const normalizar = (s: string) => s.replace(/\s+/g, " ").trim();

describe("E1 — o bcryptjs mora num arquivo só", () => {
  it("anti-vacuidade: o varredor lê o pool, o ponto único e os serviços", () => {
    const caminhos = FONTES.map((f) => f.caminho);
    expect(caminhos).toEqual(expect.arrayContaining([POOL_TS, SENHA_TS, CADASTRO_TS]));
    expect(FONTES.length).toBeGreaterThan(100);
  });

  it("em `src/` (fora dos specs), só o `poolBcrypt.ts` menciona `bcryptjs` — nem em comentário", () => {
    expect(FONTES.filter((f) => /bcryptjs/.test(f.bruto)).map((f) => f.caminho)).toEqual([POOL_TS]);
  });

  it("fora do pool, nenhum `hashSync`/`compareSync`/`genSalt` e nenhuma chamada `bcrypt.`", () => {
    for (const { caminho, codigo } of FONTES) {
      if (caminho === POOL_TS) continue;
      expect(codigo, caminho).not.toMatch(/\bbcrypt\.\w+/);
      expect(codigo, caminho).not.toMatch(/\b(hashSync|compareSync|genSalt|genSaltSync)\b/);
    }
  });

  it("`new PoolBcrypt(` só no `senha.ts`, uma vez, com `custo: BCRYPT_CUSTO`; o worker usa `workerData.custo`", () => {
    const criam = FONTES.flatMap((f) => chamadas(f.codigo, /new PoolBcrypt\(/).map((c) => ({ caminho: f.caminho, c })));
    expect(criam.map((x) => x.caminho)).toEqual([SENHA_TS]);
    expect(normalizar(criam[0]!.c)).toBe("new PoolBcrypt({ tamanho: TAMANHO_POOL_SENHA, custo: BCRYPT_CUSTO })");
    expect(chamadas(pool, /hashSync\(/)).toEqual(["hashSync(m.senha, workerData.custo)"]);
  });

  it("só o `senha.ts` chama o pool (`.executar(`)", () => {
    const chamam = FONTES.filter((f) => f.caminho !== POOL_TS && /\.executar\(\s*"(hash|conferir)"/.test(f.codigo));
    expect(chamam.map((f) => f.caminho)).toEqual([SENHA_TS]);
  });

  it("a opção `codigoDoWorker` (só para testes) não aparece fora do pool e dos specs (A9)", () => {
    const usam = FONTES.filter((f) => /codigoDoWorker/.test(f.codigo)).map((f) => f.caminho);
    expect(usam).toEqual([POOL_TS]);
  });
});

describe("E6 — prioridade sem descarte", () => {
  it("as filas só crescem por `push` e só andam por `shift` (fora de `estado` e `encerrarParaTestes`)", () => {
    expect([...pool.matchAll(/this\.(interativa|fundo)\.push\(/g)]).toHaveLength(2);
    const metodosComOutroUso = ["estado", "encerrarParaTestes", "pendentes"];
    let resto = pool;
    for (const m of metodosComOutroUso) resto = resto.replace(corpo(resto, new RegExp(`\\b${m}\\(\\)[^{]*\\{`)), "");
    for (const [, , op] of resto.matchAll(/this\.(interativa|fundo)\.(\w+)/g)) {
      expect(["push", "shift", "length"]).toContain(op);
    }
    // `.length` só é lido para ESCOLHER (proximo) e contar (pendentes, estado) — nunca para rejeitar (ver abaixo).
  });

  it("o `proximo()` é exatamente o do D3, com `INTERATIVAS_POR_FUNDO = 3`", () => {
    expect(INTERATIVAS_POR_FUNDO).toBe(3);
    expect(pool).toMatch(/export const INTERATIVAS_POR_FUNDO = 3;/);
    expect(normalizar(corpo(pool, /private proximo\(\): Pedido \| undefined \{/))).toBe(
      normalizar(`
        if (this.fundo.length > 0 && (this.interativa.length === 0 || this.seguidas >= INTERATIVAS_POR_FUNDO)) {
          this.seguidas = 0;
          return this.fundo.shift();
        }
        this.seguidas += 1;
        return this.interativa.shift();
      `)
    );
  });

  it("rejeição só nos quatro pontos: validação do tipo, `{ erro }` do worker, queda e encerrar", () => {
    expect(chamadas(pool, /Promise\.reject\(/)).toHaveLength(1);
    expect(corpo(pool, /executar\(op: OperacaoSenha[^{]*\{/)).toMatch(
      /if \(typeof senha !== "string" \|\| \(op === "conferir" && typeof hash !== "string"\)\) \{\s*return Promise\.reject\(/
    );
    const onde: Record<string, number> = {};
    for (const metodo of ["responder", "cair", "encerrarParaTestes"]) {
      const c = corpo(pool, new RegExp(`(private |async )?${metodo}\\([^)]*\\)[^{]*\\{`));
      onde[metodo] = (c.match(/\.rejeitar\(/g) ?? []).length;
    }
    expect(onde).toEqual({ responder: 1, cair: 1, encerrarParaTestes: 1 });
    expect((pool.match(/\.rejeitar\(/g) ?? []).length).toBe(3);
    expect(pool).not.toMatch(/\bthrow\b/);
  });

  it("nenhuma decisão sobre `.length`, `size` ou ocupação leva a rejeitar ou descartar", () => {
    for (const m of pool.matchAll(/\b(if|while)\s*\(/g)) {
      const [condicao] = chamadas(pool.slice(m.index! + m[1]!.length), /\s*\(/);
      if (!/length|size|ocupados|pendentes\(\)/.test(condicao!)) continue;
      const depois = pool.slice(m.index! + m[1]!.length + condicao!.length, m.index! + 400);
      const comando = depois.trimStart().startsWith("{") ? corpo(depois, /^\s*\{/) : depois.split(";")[0]!;
      expect(comando, condicao).not.toMatch(/rejeitar|reject|throw|descart/);
    }
  });

  it("o fundo é só do cadastro, e a conferência é sempre interativa", () => {
    const fundo = FONTES.filter((f) => /"fundo"/.test(f.codigo)).map((f) => f.caminho);
    expect(fundo.sort()).toEqual([CADASTRO_TS, POOL_TS].sort());
    const doCadastro = chamadas(FONTES.find((f) => f.caminho === CADASTRO_TS)!.codigo, /senhas\.gerarHash\(/);
    expect(doCadastro).toEqual(['senhas.gerarHash(senha, "fundo")']);
    // No `senha.ts`, o "fundo" nem aparece: só o tipo `Prioridade` deixa o chamador pedi-lo.
    const senha = FONTES.find((f) => f.caminho === SENHA_TS)!.codigo;
    expect(normalizar(senha)).toMatch(
      /conferir: \(senha: string, hash: string\): Promise<boolean> => pool\.executar\("conferir", \[senha, hash\], "interativa"\)/
    );
    expect(senha).not.toMatch(/executar\([^)]*"fundo"/);
  });
});

import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { BCRYPT_CUSTO } from "../../shared/infra/cripto/senha";

/**
 * GUARDAS ESTRUTURAIS do login sem oráculo de tempo (core/0028).
 *
 * A suíte funcional não enxerga tempo: um "atalho" que devolva o 401 antes da conferência para quem não tem conta
 * passa em todo teste de resposta e reabre o oráculo (~75 ms × ~2 ms, uma requisição separa). Por isso a forma do
 * código é travada aqui, sobre a fonte SEM comentários:
 *
 * - **E6(i)** — nos dois logins: a chamada `await hashFicticio()` antes da primeira leitura; exatamente um
 *   `senhas.conferir(` (o ponto único da core/0033, no pool de workers), contra `conta?.senhaHash ?? ficticio`; entre o `hashFicticio()` e o `compare`, nenhum `if`,
 *   `throw`, `return`, `.then(`, e os únicos `await` são o do hash e os de `findUnique(` (G4 — um `if (!conta) await
 *   algo` também seria desvio de tempo); todo `throw credenciaisInvalidas` depois do `compare`; o assinante sem
 *   `include:` (um 2º SELECT só com usuário existente, D2a).
 * - **E6(ii)** — o custo é um só: `shared/infra/cripto/senha.ts` é o único arquivo de `src/` que declara
 *   `BCRYPT_CUSTO` e o entrega ao pool (`custo: BCRYPT_CUSTO`), e o worker usa só `workerData.custo`; quem usa a
 *   constante a importa de lá. Que o `bcryptjs` só aparece no `poolBcrypt.ts` é o `core/senhaPontoUnico.gate.spec.ts`.
 * - **E6(iii)** — `scripts/admin.ts` e `prisma/seed.ts`, que não importam de `src/`, usam o mesmo número.
 * - **E6(iv)** — a senha fictícia não é literal: vem de `randomBytes`.
 * - **E5** — o boot preaquece o hash.
 */
const RAIZ_API = join(__dirname, "..", "..", "..");
const RAIZ_SRC = join(RAIZ_API, "src");

const LOGINS = [
  "src/core/auth/services/AutenticarAssinanteService.ts",
  "src/core/admin/services/auth/AutenticarAdminService.ts"
];
const SENHA_TS = "src/shared/infra/cripto/senha.ts";
const POOL_TS = "src/shared/infra/cripto/poolBcrypt.ts";

function semComentarios(fonte: string): string {
  return fonte.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
}

const ler = (rel: string) => semComentarios(readFileSync(join(RAIZ_API, rel), "utf8"));
const relativo = (caminho: string) => relative(RAIZ_API, caminho).split("\\").join("/");

function fontes(raiz: string): Array<{ caminho: string; conteudo: string }> {
  const saida: Array<{ caminho: string; conteudo: string }> = [];
  for (const entrada of readdirSync(raiz, { withFileTypes: true })) {
    const caminho = join(raiz, entrada.name);
    if (entrada.isDirectory()) {
      if (entrada.name === "node_modules" || entrada.name === "dist") continue;
      saida.push(...fontes(caminho));
    } else if (entrada.name.endsWith(".ts") && !entrada.name.includes(".spec.")) {
      saida.push({ caminho: relativo(caminho), conteudo: semComentarios(readFileSync(caminho, "utf8")) });
    }
  }
  return saida;
}

const TODOS = fontes(RAIZ_SRC);

/** Cada chamada que casa `padrao` (terminado em `(`), até o parêntese que a fecha — com parênteses aninhados. */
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

describe.each(LOGINS)("E6(i) — %s: o compare roda em todo ramo, antes de qualquer desvio", (arquivo) => {
  const fonte = ler(arquivo);
  const iHash = fonte.indexOf("await hashFicticio()");
  const iLeitura = fonte.indexOf("findUnique(");
  const compares = [...fonte.matchAll(/senhas\.conferir\(/g)];
  const iCompare = compares[0]?.index ?? -1;
  // Até o `await` do próprio compare (exclusive): o que está entre o hash e a comparação.
  const trecho = fonte.slice(iHash, fonte.lastIndexOf("await", iCompare));

  it("aguarda o hash fictício ANTES da primeira leitura da conta", () => {
    expect(iHash).toBeGreaterThan(-1);
    expect(iLeitura).toBeGreaterThan(iHash);
  });

  it("exatamente um `senhas.conferir(`, aguardado, contra `conta?.senhaHash ?? ficticio`, depois da leitura", () => {
    expect(compares).toHaveLength(1);
    expect(iCompare).toBeGreaterThan(iLeitura);
    expect(fonte.slice(iCompare - 6, iCompare)).toBe("await ");
    const [chamada] = chamadas(fonte, /senhas\.conferir\(/);
    expect(chamada).toMatch(/\(\s*senha\s*,\s*\w+\?\.senhaHash\s*\?\?\s*ficticio\s*\)/);
  });

  it("entre o hash e o compare: nenhum `if`, `throw`, `return`, `.then(` nem `await` que não seja leitura (G4)", () => {
    expect(trecho).not.toMatch(/\bif\b|\bthrow\b|\breturn\b|\.then\(|\?\s*await\b|&&|\|\|/);
    const awaits = [...trecho.matchAll(/\bawait\s+([^;]*)/g)].map(([, alvo]) => alvo!.trim());
    expect(awaits.length).toBeGreaterThanOrEqual(2);
    for (const alvo of awaits) {
      expect(alvo).toMatch(/^(hashFicticio\(\)|this\.prisma\.\w+\.findUnique\()/);
    }
  });

  it("todo `throw credenciaisInvalidas` vem depois do compare", () => {
    const lancamentos = [...fonte.matchAll(/throw\s+credenciaisInvalidas/g)];
    expect(lancamentos.length).toBeGreaterThan(0);
    for (const l of lancamentos) expect(l.index!).toBeGreaterThan(iCompare);
  });
});

describe("E6(i) — o assinante lê o tenant numa consulta própria (D2a)", () => {
  const fonte = ler(LOGINS[0]!);

  it("sem `include:` — viraria um 2º SELECT só quando o usuário existe", () => {
    expect(fonte).not.toMatch(/\binclude\s*:/);
  });

  it("lê o tenant em todo ramo, com um id que nenhum tenant tem quando não há usuário", () => {
    expect(fonte).toMatch(
      /this\.prisma\.tenant\.findUnique\(\s*\{\s*where:\s*\{\s*id:\s*user\?\.tenantId\s*\?\?\s*TENANT_INEXISTENTE/
    );
    expect(fonte).toMatch(/TENANT_INEXISTENTE\s*=\s*"00000000-0000-0000-0000-000000000000"/);
  });
});

describe("E6(ii) — um custo só em `src/`", () => {
  it("anti-vacuidade: o varredor enxerga os quatro que geram hash pelo ponto único", () => {
    const geram = TODOS.filter(({ conteudo }) => /senhas\.gerarHash\(/.test(conteudo)).map((f) => f.caminho);
    expect(geram).toEqual(
      expect.arrayContaining([
        SENHA_TS,
        "src/core/onboarding/services/IniciarCadastroService.ts",
        "src/core/auth/services/RedefinirSenhaService.ts",
        "src/core/auth/services/TrocarSenhaService.ts"
      ])
    );
  });

  it("o custo de todo hash é o do pool: `senha.ts` entrega `custo: BCRYPT_CUSTO`, e o worker usa `workerData.custo`", () => {
    expect(chamadas(ler(SENHA_TS), /new PoolBcrypt\(/)).toEqual([
      expect.stringMatching(/^new PoolBcrypt\(\{\s*tamanho:\s*TAMANHO_POOL_SENHA,\s*custo:\s*BCRYPT_CUSTO\s*\}\)$/)
    ]);
    const hashes = chamadas(readFileSync(join(RAIZ_API, POOL_TS), "utf8"), /hashSync\(/);
    expect(hashes).toEqual(["hashSync(m.senha, workerData.custo)"]);
    // Nenhum `gerarHash` passa custo: a assinatura é (senha, prioridade?).
    for (const { caminho, conteudo } of TODOS) {
      for (const chamada of chamadas(conteudo, /senhas\.gerarHash\(/)) {
        expect(chamada, caminho).not.toMatch(/BCRYPT_CUSTO|,\s*\d+\s*\)/);
      }
    }
  });

  it("`senha.ts` é o único que declara `BCRYPT_CUSTO`, com o valor exportado", () => {
    const declaram = TODOS.filter(({ conteudo }) => /\b(const|let|var)\s+BCRYPT_CUSTO\b/.test(conteudo)).map(
      (f) => f.caminho
    );
    expect(declaram).toEqual([SENHA_TS]);
    expect(BCRYPT_CUSTO).toBe(10);
  });

  it("todo outro arquivo que usa `BCRYPT_CUSTO` o importa de `shared/infra/cripto/senha`", () => {
    for (const { caminho, conteudo } of TODOS) {
      if (caminho === SENHA_TS || !/\bBCRYPT_CUSTO\b/.test(conteudo)) continue;
      expect(conteudo, caminho).toMatch(
        /import\s*\{[^}]*\bBCRYPT_CUSTO\b[^}]*\}\s*from\s*"[./]+(?:\/[\w.]+)*\/shared\/infra\/cripto\/senha"/
      );
    }
  });

});

describe("E6(iii) — fora de `src/`, o mesmo número", () => {
  it("`scripts/admin.ts` declara o mesmo custo e o usa em todo hash", () => {
    const fonte = ler("scripts/admin.ts");
    const [, n] = fonte.match(/const\s+BCRYPT_CUSTO\s*=\s*(\d+)/) ?? [];
    expect(Number(n)).toBe(BCRYPT_CUSTO);
    const hashes = chamadas(fonte, /bcrypt\.(hash|hashSync)\(/);
    expect(hashes.length).toBeGreaterThan(0);
    for (const h of hashes) expect(h).toMatch(/,\s*BCRYPT_CUSTO\s*\)/);
  });

  it("`prisma/seed.ts` usa o mesmo custo literal", () => {
    const hashes = chamadas(ler("prisma/seed.ts"), /bcrypt\.(hash|hashSync)\(/);
    expect(hashes.length).toBeGreaterThan(0);
    for (const h of hashes) {
      const [, n] = h.match(/,\s*(\d+)\s*\)$/) ?? [];
      expect(Number(n), h).toBe(BCRYPT_CUSTO);
    }
  });
});

describe("E6(iv) e E5 — a senha fictícia e o boot", () => {
  it("a senha fictícia vem de `randomBytes`, nunca de um literal", () => {
    const [chamada] = chamadas(ler(SENHA_TS), /senhas\.gerarHash\(/);
    expect(chamada).toMatch(/^senhas\.gerarHash\(\s*randomBytes\(32\)/);
    expect(chamada).not.toMatch(/senhas\.gerarHash\(\s*["'`]/);
  });

  it("o `server.ts` preaquece o hash no boot", () => {
    const fonte = ler("src/server.ts");
    expect(fonte).toMatch(/import\s*\{\s*preaquecerHashFicticio\s*\}\s*from\s*"\.\/shared\/infra\/cripto\/senha"/);
    expect(fonte).toMatch(/^\s*preaquecerHashFicticio\(\);/m);
  });
});

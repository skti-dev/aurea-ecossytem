import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * GUARDA: quem escreve em `conta_recebimento` (core/0020, plan T2 + ajustes 2 e 3 do isolamento).
 *
 * No molde do `subscriptionWriters.gate.spec.ts` da 0013, com uma diferença deliberada: a allowlist
 * tem UM arquivo. A 1ª redação do plano liberava também o serviço de cadastro — e um gate por
 * arquivo libera QUALQUER escrita no arquivo liberado (achado 6 da crítica). A criação e a
 * reconexão foram para o escritor, e a lista fechou.
 *
 * E uma segunda trava: nenhum código de `core/recebimentos/` LÊ `.metadata`. A conta nasce com
 * `metadata.tenantId` só para achar órfã pelo dashboard; se algum dia um "adotar conta órfã"
 * resolvesse tenant por ela, o tenant sairia do corpo do Stripe, não do nosso banco.
 */
const RAIZ_API = join(__dirname, "..", "..", "..");
const RAIZ_SRC = join(RAIZ_API, "src");
const RAIZ_SCRIPTS = join(RAIZ_API, "scripts");
const RAIZ_RECEBIMENTOS = join(RAIZ_SRC, "core", "recebimentos");

const ESCRITORES = ["src/core/recebimentos/services/EscritorContaRecebimento.ts"];

const PADRAO_ESCRITA =
  /\.contaRecebimento\.(update|updateMany|create|createMany|upsert|delete|deleteMany)\b/;
const PADRAO_SQL_CRU = /\$(?:execute|query)Raw[\s\S]{0,200}?conta_recebimento/i;
/** Leitura de `.metadata` (`conta.metadata`, `x.metadata.tenantId`, `?.metadata`). */
const PADRAO_METADATA = /\??\.metadata\b/;

/** Sem comentários: os docstrings CITAM as chamadas para explicar quem pode fazê-las. */
function semComentarios(fonte: string): string {
  return fonte.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
}

function fontes(raiz: string): Array<{ caminho: string; conteudo: string }> {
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

const escreve = (conteudo: string) => PADRAO_ESCRITA.test(conteudo) || PADRAO_SQL_CRU.test(conteudo);

const SEED = join(RAIZ_API, "prisma", "seed.ts");
const TODAS = [
  ...fontes(RAIZ_SRC),
  ...fontes(RAIZ_SCRIPTS),
  { caminho: SEED, conteudo: semComentarios(readFileSync(SEED, "utf8")) }
];

describe("[core/0020] quem escreve em `ContaRecebimento`", () => {
  it("a lista de escritores é FECHADA — um arquivo só", () => {
    const encontrados = TODAS.filter(({ conteudo }) => escreve(conteudo))
      .map(({ caminho }) => relativo(caminho))
      .sort();

    expect(encontrados).toEqual(ESCRITORES);
  });

  it("a varredura alcança `src/`, `scripts/` e o seed (não passa por não ter olhado)", () => {
    const caminhos = TODAS.map(({ caminho }) => relativo(caminho));
    expect(caminhos).toContain("src/core/recebimentos/services/EscritorContaRecebimento.ts");
    expect(caminhos).toContain("scripts/ressincronizar.ts");
    expect(caminhos).toContain("prisma/seed.ts");
  });

  it("o detector PEGA uma escrita plantada (não passa por vacuidade)", () => {
    expect(escreve("await prisma.contaRecebimento.update({ where: { stripeContaId } })")).toBe(true);
    expect(escreve("await tx.contaRecebimento.upsert({})")).toBe(true);
    expect(escreve('await prisma.$executeRaw`UPDATE conta_recebimento SET x = 1`')).toBe(true);
    expect(escreve("await prisma.contaRecebimento.findUnique({ where: { tenantId } })")).toBe(false);
  });
});

describe("[core/0020] `metadata` do Stripe nunca é LIDO em core/recebimentos", () => {
  it("nenhuma leitura de `.metadata`", () => {
    const leitores = fontes(RAIZ_RECEBIMENTOS)
      .filter(({ conteudo }) => PADRAO_METADATA.test(conteudo))
      .map(({ caminho }) => relativo(caminho));

    expect(leitores).toEqual([]);
  });

  it("o detector pega uma leitura plantada, e não confunde a ESCRITA `metadata: {…}`", () => {
    expect(PADRAO_METADATA.test("const t = conta.metadata.tenantId;")).toBe(true);
    expect(PADRAO_METADATA.test("evento.data.object?.metadata")).toBe(true);
    expect(PADRAO_METADATA.test("{ country: 'BR', metadata: { tenantId } }")).toBe(false);
  });
});

/**
 * core/0041 (#132) — o VÍNCULO pelo OAuth do Connect. Quatro travas:
 *
 * (a) quem toca a tabela do `state` (`estados_oauth_recebimento`): só o Escritor (guardar e consumir) e a limpeza
 *     periódica — esta, só `deleteMany` por `expiraEm`;
 * (b) a troca do código (`oauth.token`) mora num arquivo só: trocar o mesmo código duas vezes REVOGA a conexão, e o
 *     uso único depende da ordem que só esse serviço garante (consumir o `state` antes);
 * (c) os tokens obsoletos que o OAuth ainda devolve (`access_token`, `refresh_token`, `stripe_publishable_key`) não
 *     aparecem em nenhum arquivo de produção — nem lidos, nem guardados, nem logados (C8);
 * (d) desfazer a conexão (`oauth.deauthorize`) só no serviço de confirmação, dentro do `desfazerSeOrfa` (só conta que
 *     nenhum estabelecimento usa viva — D6/E8).
 */
const LIMPEZA = "src/core/limpeza/LimparExpiradosService.ts";
const CONFIRMAR = "src/core/recebimentos/services/ConfirmarVinculoRecebimentoService.ts";
const PADRAO_ESTADO = /\.estadoOAuthRecebimento\.(\w+)\(/g;
const PADRAO_SQL_ESTADO = /\$(?:execute|query)Raw[\s\S]{0,200}?estados_oauth_recebimento/i;

describe("[core/0041] o `state` do OAuth e a troca do código", () => {
  it("(a) só o Escritor e a limpeza tocam a tabela do `state`", () => {
    const quem = TODAS.filter(
      ({ conteudo }) => /\.estadoOAuthRecebimento\./.test(conteudo) || PADRAO_SQL_ESTADO.test(conteudo)
    )
      .map(({ caminho }) => relativo(caminho))
      .sort();
    expect(quem).toEqual([LIMPEZA, ...ESCRITORES].sort());
  });

  it("(a) a limpeza só apaga por `expiraEm`; o Escritor só faz upsert (guardar) e deleteMany (consumir)", () => {
    const ops = (arquivo: string) =>
      [...TODAS.find(({ caminho }) => relativo(caminho) === arquivo)!.conteudo.matchAll(PADRAO_ESTADO)].map(
        (m) => m[1]
      );
    expect(ops(LIMPEZA)).toEqual(["deleteMany"]);
    const limpeza = TODAS.find(({ caminho }) => relativo(caminho) === LIMPEZA)!.conteudo;
    expect(limpeza).toMatch(
      /estadoOAuthRecebimento\.deleteMany\(\{\s*where:\s*\{\s*expiraEm:\s*\{\s*lt:\s*agora\s*\}\s*\}\s*\}\)/
    );
    expect(ops(ESCRITORES[0]!).sort()).toEqual(["deleteMany", "upsert"]);
  });

  it("(a) o consumo leva hash, tenant, usuário e validade no `where`", () => {
    const escritor = TODAS.find(({ caminho }) => relativo(caminho) === ESCRITORES[0])!.conteudo;
    expect(escritor).toMatch(
      /estadoOAuthRecebimento\.deleteMany\(\{\s*where:\s*\{\s*stateHash,\s*tenantId,\s*userId,\s*expiraEm:\s*\{\s*gt:\s*agora\s*\}\s*\}/
    );
  });

  it("(b) `oauth.token(` em um arquivo só, com `maxNetworkRetries: 0`", () => {
    const quem = TODAS.filter(({ conteudo }) => /\.oauth\.token\(/.test(conteudo)).map(({ caminho }) => relativo(caminho));
    expect(quem).toEqual([CONFIRMAR]);
    const fonte = TODAS.find(({ caminho }) => relativo(caminho) === CONFIRMAR)!.conteudo;
    expect(fonte).toMatch(/oauth\.token\([\s\S]{0,200}?maxNetworkRetries:\s*0/);
  });

  it("(b) no serviço, o `state` é consumido ANTES da troca do código", () => {
    const fonte = TODAS.find(({ caminho }) => relativo(caminho) === CONFIRMAR)!.conteudo;
    const consumir = fonte.indexOf("consumirEstadoOAuth(");
    const trocar = fonte.indexOf("this.trocarCodigo(");
    expect(consumir).toBeGreaterThan(-1);
    expect(trocar).toBeGreaterThan(consumir);
  });

  it("(c) os tokens obsoletos do OAuth não aparecem em código de produção", () => {
    const quem = TODAS.filter(({ conteudo }) =>
      /\b(access_token|refresh_token|stripe_publishable_key)\b/.test(conteudo)
    ).map(({ caminho }) => relativo(caminho));
    expect(quem).toEqual([]);
  });

  it("(d) `oauth.deauthorize(` só no serviço de confirmação, dentro do `desfazerSeOrfa`", () => {
    const quem = TODAS.filter(({ conteudo }) => /\.oauth\.deauthorize\(/.test(conteudo)).map(({ caminho }) =>
      relativo(caminho)
    );
    expect(quem).toEqual([CONFIRMAR]);
    const fonte = TODAS.find(({ caminho }) => relativo(caminho) === CONFIRMAR)!.conteudo;
    const metodo = fonte.slice(fonte.indexOf("private async desfazerSeOrfa("));
    expect(metodo).toMatch(/findFirst\(\{\s*where:\s*\{\s*stripeContaId:\s*conta,\s*desconectadaEm:\s*null\s*\}/);
    expect(metodo.indexOf("findFirst(")).toBeLessThan(metodo.indexOf(".oauth.deauthorize("));
    expect(fonte.match(/\.oauth\.deauthorize\(/g)).toHaveLength(1);
  });

  it("o núcleo não importa o módulo para saber se a conta já cobrou (porta)", () => {
    const quem = fontes(RAIZ_RECEBIMENTOS)
      .filter(({ conteudo }) => /from\s+["'][^"']*modules\//.test(conteudo))
      .map(({ caminho }) => relativo(caminho));
    expect(quem).toEqual([]);
  });
});

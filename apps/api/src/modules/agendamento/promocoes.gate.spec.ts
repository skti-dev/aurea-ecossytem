import "reflect-metadata";
import { describe, it, expect } from "vitest";
import express, { Router, type RequestHandler } from "express";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { createApp } from "../../app";
import { ensureRecurso } from "../../shared/http/middlewares/ensureRecurso";

/**
 * GATE das PROMOÇÕES (agendamento/0044; G2 do invariantes-guard, A5 da crítica).
 *
 * - **(a) Lista fechada:** só o CRUD (`services/promocoes/`) e o `PromocoesVigentesService` tocam os modelos
 *   `promocao`/`promocaoServico` (Prisma) ou as tabelas `agendamento_promocao*` (SQL cru). Mais ninguém, em todo o `src`.
 * - **(b)** O `PromocoesVigentesService` chama `recursoLiberado` ANTES de ler: sem o Premium, nem a consulta acontece.
 * - **(c) Grafo de imports transitivo:** a partir do `publicRoutes.ts` e do `CriarHoldService.ts`, nenhum arquivo do
 *   CRUD é alcançado — o único caminho até os modelos é o `PromocoesVigentesService` (que passa pelo plano).
 * - **(d) Pilha real do `createApp()`:** as 5 rotas de escrita de `/promocoes` têm `portaoRecurso`, e o `GET` não (D5:
 *   sem o Premium o dono vê o que tem).
 * - **(e)** O verificador verifica: fixtures que reprovam (a), (c) e (d).
 */

const AQUI = __dirname;
const RAIZ_SRC = resolve(AQUI, "..", "..");
const PASTA_PROMOCOES = join(AQUI, "services", "promocoes");
const VIGENTES = join(PASTA_PROMOCOES, "PromocoesVigentesService.ts");
const CRUD = [
  "ListarPromocoesService.ts",
  "CriarPromocaoService.ts",
  "AtualizarPromocaoService.ts",
  "AlternarPromocaoService.ts",
  "ExcluirPromocaoService.ts"
].map((f) => join(PASTA_PROMOCOES, f));

function semComentarios(fonte: string): string {
  return fonte.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
}

const cache = new Map<string, string>();
function fonteDe(arquivo: string): string {
  if (!cache.has(arquivo)) cache.set(arquivo, semComentarios(readFileSync(arquivo, "utf8")));
  return cache.get(arquivo)!;
}

function arquivosTs(dir: string): string[] {
  const saida: string[] = [];
  for (const nome of readdirSync(dir)) {
    const caminho = join(dir, nome);
    if (statSync(caminho).isDirectory()) saida.push(...arquivosTs(caminho));
    else if (nome.endsWith(".ts") && !nome.endsWith(".spec.ts") && !nome.endsWith(".d.ts")) saida.push(caminho);
  }
  return saida;
}

// --- (a) quem toca os modelos ---------------------------------------------------------------------------------------

/** Acessor do Prisma (cliente, transação) para os modelos da promoção. */
const ACESSOR = /\b(?:prisma|tx|db|client|cliente)\s*\.\s*promocao(?:Servico)?\b/;
/** SQL cru citando as tabelas. */
const TABELA = /\bagendamento_promoc/i;
const tocaPromocoes = (codigo: string) => ACESSOR.test(codigo) || TABELA.test(codigo);

// --- (c) grafo de imports -------------------------------------------------------------------------------------------

/** Imports de VALOR (os `import type` somem na compilação e não contam). */
function importsDeValor(codigo: string): string[] {
  const saida: string[] = [];
  const reImport = /\bimport\s+(type\s+)?([^;"'`]*?)\s+from\s*["']([^"']+)["']/g;
  const reExport = /\bexport\s+(type\s+)?(?:\{[^}]*\}|\*(?:\s+as\s+[\w$]+)?)\s*from\s*["']([^"']+)["']/g;
  const reEfeito = /\bimport\s*["']([^"']+)["']/g;
  let m: RegExpExecArray | null;
  while ((m = reImport.exec(codigo))) {
    if (m[1]) continue;
    const chaves = /\{([^}]*)\}/.exec(m[2]!);
    const soTipos =
      chaves &&
      !/^[\w$]+\s*,/.test(m[2]!.trim()) &&
      chaves[1]!
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
        .every((s) => /^type\s/.test(s));
    if (!soTipos) saida.push(m[3]!);
  }
  while ((m = reExport.exec(codigo))) if (!m[1]) saida.push(m[2]!);
  while ((m = reEfeito.exec(codigo))) saida.push(m[1]!);
  return saida;
}

function resolverArquivo(de: string, origem: string): string | null {
  if (!origem.startsWith(".")) return null;
  const base = resolve(dirname(de), origem);
  for (const c of [`${base}.ts`, join(base, "index.ts"), base]) {
    if (existsSync(c) && statSync(c).isFile()) return c;
  }
  return null;
}

/** Todos os arquivos alcançáveis por imports de valor a partir de `inicio` (inclusive). */
function alcancaveis(inicio: string): Set<string> {
  const vistos = new Set<string>([inicio]);
  const fila = [inicio];
  while (fila.length) {
    const atual = fila.shift()!;
    for (const origem of importsDeValor(fonteDe(atual))) {
      const dep = resolverArquivo(atual, origem);
      if (dep && !vistos.has(dep)) {
        vistos.add(dep);
        fila.push(dep);
      }
    }
  }
  return vistos;
}

// --- (d) pilha das rotas --------------------------------------------------------------------------------------------

interface Camada {
  name: string;
  handle: unknown;
  regexp?: RegExp & { fast_slash?: boolean };
  route?: { path: string; methods: Record<string, boolean>; stack: Camada[] };
}

interface RotaVista {
  metodo: string;
  caminho: string;
  cadeia: string[];
}

const PORTAO_RECURSO = ensureRecurso("promocoes").name;
const ehRouter = (h: unknown): h is { stack: Camada[] } =>
  typeof h === "function" && Array.isArray((h as { stack?: unknown }).stack);

function percorrer(stack: Camada[], herdados: string[], saida: RotaVista[]): RotaVista[] {
  const anteriores: string[] = [];
  for (const c of stack) {
    if (c.route) {
      for (const metodo of Object.keys(c.route.methods)) {
        saida.push({
          metodo: metodo.toUpperCase(),
          caminho: c.route.path,
          cadeia: [...herdados, ...anteriores, ...c.route.stack.map((x) => x.name)]
        });
      }
    } else if (ehRouter(c.handle)) {
      percorrer(c.handle.stack, [...herdados, ...anteriores], saida);
    } else if (c.regexp?.fast_slash) {
      anteriores.push(c.name);
    }
  }
  return saida;
}

const rotasDe = (app: express.Express) =>
  percorrer((app as unknown as { _router: { stack: Camada[] } })._router.stack, [], []);

const ESCRITAS = [
  "POST /promocoes",
  "PUT /promocoes/:id",
  "POST /promocoes/:id/pausar",
  "POST /promocoes/:id/retomar",
  "DELETE /promocoes/:id"
];

function violacoesDoPortao(rotas: RotaVista[]): string[] {
  const erros: string[] = [];
  const daPromocao = rotas.filter((r) => r.caminho.startsWith("/promocoes"));
  for (const r of daPromocao) {
    const chave = `${r.metodo} ${r.caminho}`;
    const tem = r.cadeia.includes(PORTAO_RECURSO);
    if (r.metodo === "GET" && tem) erros.push(`${chave}: o GET não leva o portão (D5)`);
    if (r.metodo !== "GET" && !tem) erros.push(`${chave}: escrita sem portaoRecurso`);
  }
  const vistas = new Set(daPromocao.filter((r) => r.metodo !== "GET").map((r) => `${r.metodo} ${r.caminho}`));
  for (const esperada of ESCRITAS) if (!vistas.has(esperada)) erros.push(`${esperada}: rota não encontrada`);
  for (const vista of vistas) if (!ESCRITAS.includes(vista)) erros.push(`${vista}: escrita fora da lista exata`);
  return erros;
}

const rel = (a: string) => relative(RAIZ_SRC, a).split("\\").join("/");

describe("gate das promoções (agendamento/0044)", () => {
  const todos = arquivosTs(RAIZ_SRC);

  it("(a) lista fechada: só o CRUD e o PromocoesVigentesService tocam os modelos da promoção", () => {
    const tocam = todos.filter((a) => tocaPromocoes(fonteDe(a))).map(rel).sort();
    expect(tocam).toEqual([...CRUD, VIGENTES].map(rel).sort());
  });

  it("(b) o PromocoesVigentesService confere o plano antes de ler", () => {
    const codigo = fonteDe(VIGENTES);
    const iPlano = codigo.indexOf("recursoLiberado(");
    const iLeitura = codigo.search(ACESSOR);
    expect(iPlano).toBeGreaterThan(-1);
    expect(iLeitura).toBeGreaterThan(-1);
    expect(iPlano).toBeLessThan(iLeitura);
    expect(codigo).toMatch(/recursoLiberado\(\s*tenantId\s*,\s*"promocoes"\s*\)/);
  });

  it.each([
    ["publicRoutes.ts", join(AQUI, "publicRoutes.ts")],
    ["CriarHoldService.ts", join(AQUI, "services", "reservas", "CriarHoldService.ts")]
  ])("(c) de %s, o único caminho até as promoções é o PromocoesVigentesService", (_nome, inicio) => {
    const vistos = alcancaveis(inicio);
    const tocam = [...vistos].filter((a) => tocaPromocoes(fonteDe(a))).map(rel);
    expect(tocam).toEqual([rel(VIGENTES)]);
    for (const c of CRUD) expect(vistos.has(c), rel(c)).toBe(false);
  });

  it("(d) pilha real: as 5 escritas com portaoRecurso, o GET sem", () => {
    const rotas = rotasDe(createApp());
    expect(rotas.some((r) => r.metodo === "GET" && r.caminho === "/promocoes")).toBe(true);
    expect(violacoesDoPortao(rotas)).toEqual([]);
  });

  describe("(e) o verificador verifica", () => {
    it("(a) pega acessor e SQL; não pega o uso legítimo", () => {
      expect(tocaPromocoes("await this.prisma.promocao.findMany({})")).toBe(true);
      expect(tocaPromocoes("tx . promocaoServico.deleteMany()")).toBe(true);
      expect(tocaPromocoes('SELECT * FROM "agendamento_promocoes"')).toBe(true);
      expect(tocaPromocoes("preco.promocao.nome; item.promocaoNome")).toBe(false);
      expect(tocaPromocoes("servicos: { some: { tenantId } }")).toBe(false);
    });

    it("(c) o grafo enxerga: do router PRIVADO, o CRUD é alcançado", () => {
      const vistos = alcancaveis(join(AQUI, "routes.ts"));
      for (const c of CRUD) expect(vistos.has(c), rel(c)).toBe(true);
      expect(importsDeValor('import type { X } from "./a";\nimport { type Y } from "./b";')).toEqual([]);
      expect(importsDeValor('import { type Y, Z } from "./c";')).toEqual(["./c"]);
    });

    it("(d) reprova escrita sem o portão, GET com o portão e escrita fora da lista", () => {
      const h: RequestHandler = (_req, res) => {
        res.end();
      };
      const portao = ensureRecurso("promocoes");
      const app = express();
      const r = Router();
      r.get("/promocoes", portao, h);
      r.post("/promocoes", h);
      r.put("/promocoes/:id", portao, h);
      r.post("/promocoes/:id/pausar", portao, h);
      r.post("/promocoes/:id/retomar", portao, h);
      r.delete("/promocoes/:id", portao, h);
      r.post("/promocoes/:id/duplicar", portao, h);
      app.use("/f", r);
      const erros = violacoesDoPortao(rotasDe(app));
      expect(erros).toEqual(
        expect.arrayContaining([
          "GET /promocoes: o GET não leva o portão (D5)",
          "POST /promocoes: escrita sem portaoRecurso",
          "POST /promocoes/:id/duplicar: escrita fora da lista exata"
        ])
      );
    });
  });
});

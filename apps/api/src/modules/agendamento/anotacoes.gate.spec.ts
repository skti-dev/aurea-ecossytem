import { describe, it, expect } from "vitest";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";

/**
 * GATE das ANOTAÇÕES DO CLIENTE (agendamento/0045; D5 do plano, G1/G5 do invariantes-guard, A2 da crítica).
 *
 * As notas são dado da equipe sobre o cliente e **nunca saem do painel** (P4): nada no agendar, em notificação, em
 * worker, em script ou no admin.
 *
 * - **(a) Lista fechada:** só `services/anotacoes/` toca o modelo `anotacaoCliente` (Prisma) ou a tabela
 *   `agendamento_anotacoes_cliente` (SQL cru) — varrendo `src`, `scripts` e o `prisma/seed.ts`.
 * - **(b) Importadores diretos:** de `services/anotacoes/*`, fora da própria pasta, só `modules/agendamento/routes.ts`
 *   (o roteador PRIVADO); e dele só `shared/http/routes.ts`. Isso fecha workers, scripts, `publicRoutes.ts` e o admin
 *   sem enumerar raízes. Exceções nomeadas: a eliminação (0046) e, desde a 0047, os três serviços da lista/detalhe/
 *   cliente da reserva — que só importam `anotacoesDosClientes` e que, por sua vez, só o roteador privado importa.
 * - **(c) Grafo transitivo** (segunda prova): a partir de `publicRoutes.ts`, de cada arquivo de
 *   `services/notificacoes/` e de `core/admin/routes.ts`, nenhum arquivo de `services/anotacoes/` é alcançado.
 * - **(d) Forma do acesso** (G1): dentro de `services/anotacoes/`, nada de `anotacaoCliente.findUnique|
 *   findUniqueOrThrow|update|delete|upsert` (só as formas que levam `tenantId` no `where`: `findMany`, `findFirst`,
 *   `count`, `groupBy` — 0047 —, `create`, `updateMany`, `deleteMany`), nada de `user.findUnique` e nada de SQL cru.
 * - **(e) Import dinâmico** (G5): nenhum `import(` nem `require(` de `services/anotacoes` em lugar nenhum — as regras
 *   (b) e (c) só leem `import … from`.
 * - **(f)** O verificador verifica: fixtures que reprovam cada regra.
 *
 * As funções de grafo são COPIADAS do `promocoes.gate.spec.ts` (não são exportadas, e importar aquele spec registraria
 * os testes dele de novo).
 */

const AQUI = __dirname;
const RAIZ_SRC = resolve(AQUI, "..", "..");
const RAIZ_API = resolve(RAIZ_SRC, "..");
const PASTA_ANOTACOES = join(AQUI, "services", "anotacoes");
const ROTEADOR_PRIVADO = join(AQUI, "routes.ts");
const ROTEADOR_GERAL = join(RAIZ_SRC, "shared", "http", "routes.ts");

function semComentarios(fonte: string): string {
  return fonte.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
}

const cache = new Map<string, string>();
function fonteDe(arquivo: string): string {
  if (!cache.has(arquivo)) cache.set(arquivo, semComentarios(readFileSync(arquivo, "utf8")));
  return cache.get(arquivo)!;
}

function arquivosTs(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const saida: string[] = [];
  for (const nome of readdirSync(dir)) {
    const caminho = join(dir, nome);
    if (statSync(caminho).isDirectory()) saida.push(...arquivosTs(caminho));
    else if (/\.(ts|mjs|js)$/.test(nome) && !/\.spec\.ts$/.test(nome) && !nome.endsWith(".d.ts")) saida.push(caminho);
  }
  return saida;
}

/** Tudo o que roda fora dos testes: o `src`, os scripts de operação e o seed. */
const VARRIDOS = [
  ...arquivosTs(RAIZ_SRC),
  ...arquivosTs(join(RAIZ_API, "scripts")),
  join(RAIZ_API, "prisma", "seed.ts")
].filter((f) => existsSync(f));

const rel = (f: string) => relative(RAIZ_API, f).split(sep).join("/");

/**
 * 0047: os serviços da área de clientes que leem `anotacoesDosClientes` (a contagem e a busca pelo texto). Só eles, e
 * eles só pelo roteador privado — o fecho pelo ponto de entrada da regra (b) continua valendo (G1 da crítica).
 */
const SERVICOS_DA_LISTA = [
  "src/modules/agendamento/services/clientes/ClienteDaReservaService.ts",
  "src/modules/agendamento/services/clientes/ConsultarClienteService.ts",
  "src/modules/agendamento/services/clientes/ListarClientesService.ts"
];
const naPastaAnotacoes = (f: string) => resolve(f).startsWith(PASTA_ANOTACOES + sep);

// --- regras puras (testadas também contra fixtures) -----------------------------------------------------------------

const ACESSOR = /\b(?:prisma|tx|db|client|cliente)\s*\.\s*anotacaoCliente\b/;
const TABELA = /\bagendamento_anotacoes_cliente\b/i;
/** (a) */
const tocaAnotacoes = (codigo: string) => ACESSOR.test(codigo) || TABELA.test(codigo);

/** (d) — as formas proibidas dentro de `services/anotacoes/`. */
const FORMAS_PROIBIDAS: Array<[string, RegExp]> = [
  ["anotacaoCliente por chave única", /\banotacaoCliente\s*\.\s*(?:findUnique|findUniqueOrThrow|update|delete|upsert)\b/],
  ["user.findUnique", /\buser\s*\.\s*findUnique\b/],
  ["SQL cru", /\$queryRaw|\$executeRaw|\bPrisma\s*\.\s*raw\b/]
];
const formasProibidas = (codigo: string) => FORMAS_PROIBIDAS.filter(([, re]) => re.test(codigo)).map(([n]) => n);

/**
 * (e) — `import("…anotacoes/…")` ou `require("…anotacoes/…")`, com aspas, crase ou espaço. Desde a 0046 (G5 do guard)
 * casa qualquer caminho com `anotacoes/` — também o `import("../anotacoes/…")` de uma pasta irmã de serviços.
 */
const IMPORT_DINAMICO = /\b(?:import|require)\s*\(\s*["'`][^"'`]*anotacoes\//;

/** Especificadores de TODOS os imports estáticos (inclusive `import type`: mais estrito para a regra (b)). */
function especificadores(codigo: string): string[] {
  const saida: string[] = [];
  const re = /\b(?:import|export)\s+(?:type\s+)?(?:[^;"'`]*?\s+from\s*)?["']([^"']+)["']/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(codigo))) saida.push(m[1]!);
  return saida;
}

/** Imports de VALOR (os `import type` somem na compilação e não contam no grafo transitivo). */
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

/** Quem importa (estaticamente, inclusive `import type`) um arquivo que satisfaz `alvo`. */
function importadoresDiretos(alvo: (arquivo: string) => boolean): string[] {
  return VARRIDOS.filter((f) =>
    especificadores(fonteDe(f)).some((origem) => {
      const dep = resolverArquivo(f, origem);
      return dep !== null && alvo(dep);
    })
  );
}

// --- (a) -------------------------------------------------------------------------------------------------------------

describe("anotacoes.gate (0045) — (a) só services/anotacoes toca o modelo", () => {
  it("a pasta existe e tem os seis serviços, a montagem, a contagem da lista (0047) e a peça da eliminação (0046)", () => {
    const nomes = readdirSync(PASTA_ANOTACOES).filter((n) => !n.endsWith(".spec.ts")).sort();
    expect(nomes).toEqual([
      "CriarAnotacaoClienteService.ts",
      "EditarAnotacaoClienteService.ts",
      "ExcluirAnotacaoClienteService.ts",
      "ListarAnotacoesClienteService.ts",
      "ListarAnotacoesDaReservaService.ts",
      "ResumoAnotacoesReservaService.ts",
      /** 0046: apaga as notas do cliente, na transação da eliminação. */
      /** 0047: contagem e busca pelo texto, vistas da lista de clientes (só chaves e números saem daqui). */
      "anotacoesDosClientes.ts",
      "apagarAnotacoesDoCliente.ts",
      "montarAnotacoes.ts"
      // 0048: a trava por cliente (`travaCliente.ts`) mudou para services/clientes — a junção também a toma, e não
      // deve importar esta pasta.
    ]);
  });

  it("ninguém fora de services/anotacoes (src, scripts, seed) toca anotacaoCliente ou a tabela", () => {
    const fora = VARRIDOS.filter((f) => !naPastaAnotacoes(f) && tocaAnotacoes(fonteDe(f))).map(rel);
    expect(fora).toEqual([]);
  });

  it("a varredura enxerga os escritores de verdade (sanidade: o gate não está cego)", () => {
    const dentro = VARRIDOS.filter((f) => naPastaAnotacoes(f) && tocaAnotacoes(fonteDe(f))).map(rel);
    expect(dentro.length).toBeGreaterThanOrEqual(4);
    expect(VARRIDOS.some((f) => rel(f) === "prisma/seed.ts")).toBe(true);
    expect(VARRIDOS.some((f) => rel(f).startsWith("scripts/"))).toBe(true);
  });
});

// --- (b) -------------------------------------------------------------------------------------------------------------

describe("anotacoes.gate (0045) — (b) só o roteador privado alcança os serviços", () => {
  it("os únicos importadores de services/anotacoes (fora da pasta) são o routes.ts, a eliminação (0046) e a lista (0047)", () => {
    const importadores = importadoresDiretos(naPastaAnotacoes)
      .filter((f) => !naPastaAnotacoes(f))
      .map(rel)
      .sort();
    expect(importadores).toEqual(
      [
        "src/modules/agendamento/routes.ts",
        "src/modules/agendamento/services/eliminacao/EliminarClienteService.ts",
        ...SERVICOS_DA_LISTA
      ].sort()
    );
  });

  it("0047: de services/clientes só se importa `anotacoesDosClientes` (nunca um serviço de escrita ou a lista das notas)", () => {
    const alvo = resolve(join(PASTA_ANOTACOES, "anotacoesDosClientes.ts"));
    for (const arquivo of SERVICOS_DA_LISTA) {
      const f = join(RAIZ_API, arquivo);
      const naPasta = especificadores(fonteDe(f))
        .map((o) => resolverArquivo(f, o))
        .filter((d): d is string => d !== null && naPastaAnotacoes(d))
        .map((d) => resolve(d));
      expect(naPasta, arquivo).toEqual([alvo]);
    }
    const importadores = importadoresDiretos((f) => resolve(f) === alvo)
      .filter((f) => !naPastaAnotacoes(f))
      .map(rel)
      .sort();
    expect(importadores).toEqual([...SERVICOS_DA_LISTA].sort());
  });

  it("0047 (G1 da crítica): o único importador da lista, do detalhe, do cliente da reserva e da exportação é o roteador privado", () => {
    for (const arquivo of [...SERVICOS_DA_LISTA, "src/modules/agendamento/services/clientes/ExportarClientesService.ts"]) {
      const alvo = resolve(join(RAIZ_API, arquivo));
      expect(existsSync(alvo), arquivo).toBe(true);
      const importadores = importadoresDiretos((f) => resolve(f) === alvo).map(rel);
      expect(importadores, arquivo).toEqual(["src/modules/agendamento/routes.ts"]);
    }
  });

  it("0047 (P4 da 0045): a exportação e o CSV não alcançam services/anotacoes — as notas não vão para o arquivo", () => {
    for (const nome of ["ExportarClientesService.ts", "csvClientes.ts"]) {
      const raiz = join(AQUI, "services", "clientes", nome);
      expect(existsSync(raiz), nome).toBe(true);
      expect([...alcancaveis(raiz)].filter(naPastaAnotacoes).map(rel), nome).toEqual([]);
    }
  });

  it("0048: a junção (services/juncao) não importa services/anotacoes — nem direto, nem por transitividade", () => {
    const pastaJuncao = join(AQUI, "services", "juncao");
    const arquivos = arquivosTs(pastaJuncao);
    expect(arquivos.length).toBeGreaterThanOrEqual(4);
    for (const f of arquivos) {
      const diretos = especificadores(fonteDe(f))
        .map((o) => resolverArquivo(f, o))
        .filter((d): d is string => d !== null && naPastaAnotacoes(d));
      expect(diretos.map(rel), rel(f)).toEqual([]);
      expect([...alcancaveis(f)].filter(naPastaAnotacoes).map(rel), rel(f)).toEqual([]);
    }
  });

  it("o único importador da eliminação (0046) é o roteador privado do módulo", () => {
    const eliminacao = resolve(join(AQUI, "services", "eliminacao", "EliminarClienteService.ts"));
    const importadores = importadoresDiretos((f) => resolve(f) === eliminacao).map(rel);
    expect(importadores).toEqual(["src/modules/agendamento/routes.ts"]);
  });

  it("o único importador do roteador privado do módulo é shared/http/routes.ts", () => {
    const importadores = importadoresDiretos((f) => resolve(f) === ROTEADOR_PRIVADO).map(rel);
    expect(importadores).toEqual([rel(ROTEADOR_GERAL)]);
  });
});

// --- (c) -------------------------------------------------------------------------------------------------------------

describe("anotacoes.gate (0045) — (c) público, notificações e admin não chegam às notas", () => {
  const raizes = [
    join(AQUI, "publicRoutes.ts"),
    join(RAIZ_SRC, "core", "admin", "routes.ts"),
    ...arquivosTs(join(AQUI, "services", "notificacoes"))
  ];

  it("as raízes existem (sanidade)", () => {
    for (const r of raizes) expect(existsSync(r), rel(r)).toBe(true);
    expect(raizes.length).toBeGreaterThan(3);
  });

  it.each(raizes.map((r) => [rel(r), r]))("%s não alcança services/anotacoes", (_nome, raiz) => {
    const alcancados = [...alcancaveis(raiz)].filter(naPastaAnotacoes).map(rel);
    expect(alcancados).toEqual([]);
  });
});

// --- (d) -------------------------------------------------------------------------------------------------------------

describe("anotacoes.gate (0045) — (d) forma do acesso dentro de services/anotacoes", () => {
  it.each(arquivosTs(PASTA_ANOTACOES).map((f) => [rel(f), f]))("%s só usa formas com tenantId", (_nome, f) => {
    expect(formasProibidas(fonteDe(f))).toEqual([]);
  });
});

// --- (e) -------------------------------------------------------------------------------------------------------------

describe("anotacoes.gate (0045) — (e) sem import dinâmico de services/anotacoes", () => {
  it("nenhum import( nem require( de services/anotacoes em src, scripts ou seed", () => {
    const achados = VARRIDOS.filter((f) => IMPORT_DINAMICO.test(fonteDe(f))).map(rel);
    expect(achados).toEqual([]);
  });
});

// --- (f) -------------------------------------------------------------------------------------------------------------

describe("anotacoes.gate (0045) — (f) o verificador verifica", () => {
  it("(a) pega acessor e SQL cru plantados", () => {
    expect(tocaAnotacoes("await this.prisma.anotacaoCliente.findMany({ where })")).toBe(true);
    expect(tocaAnotacoes("await tx.anotacaoCliente.count({})")).toBe(true);
    expect(tocaAnotacoes('prisma.$queryRaw`SELECT * FROM "agendamento_anotacoes_cliente"`')).toBe(true);
    expect(tocaAnotacoes("await this.prisma.reserva.findMany({})")).toBe(false);
  });

  it("(b)/(c) um publicRoutes plantado que importa um serviço de anotação é visto", () => {
    const plantado = 'import { ListarAnotacoesClienteService } from "./services/anotacoes/ListarAnotacoesClienteService";';
    const resolvido = especificadores(plantado).map((o) => resolverArquivo(join(AQUI, "publicRoutes.ts"), o));
    expect(resolvido.some((f) => f !== null && naPastaAnotacoes(f))).toBe(true);
    expect(importsDeValor(plantado)).toEqual(["./services/anotacoes/ListarAnotacoesClienteService"]);
  });

  it("(b, 0047) um serviço da lista plantado que importa um serviço de ESCRITA das notas é visto", () => {
    const de = join(AQUI, "services", "clientes", "ListarClientesService.ts");
    const plantado = 'import { CriarAnotacaoClienteService } from "../anotacoes/CriarAnotacaoClienteService";';
    const resolvidos = especificadores(plantado).map((o) => resolverArquivo(de, o));
    expect(resolvidos).toHaveLength(1);
    expect(resolvidos[0] && naPastaAnotacoes(resolvidos[0])).toBe(true);
    expect(resolve(resolvidos[0]!)).not.toBe(resolve(join(PASTA_ANOTACOES, "anotacoesDosClientes.ts")));
  });

  it("(b) até um `import type` conta como importador direto", () => {
    expect(especificadores('import type { X } from "./services/anotacoes/montarAnotacoes";')).toEqual([
      "./services/anotacoes/montarAnotacoes"
    ]);
  });

  it("(d) pega findUnique, update e delete por id, user.findUnique e SQL cru; aceita as formas com tenantId", () => {
    expect(formasProibidas("this.prisma.anotacaoCliente.findUnique({ where: { id } })")).toEqual([
      "anotacaoCliente por chave única"
    ]);
    expect(formasProibidas("tx.anotacaoCliente.update({ where: { id }, data })")).toHaveLength(1);
    expect(formasProibidas("this.prisma.anotacaoCliente.delete({ where: { id } })")).toHaveLength(1);
    expect(formasProibidas("this.prisma.user.findUnique({ where: { id } })")).toEqual(["user.findUnique"]);
    expect(formasProibidas("this.prisma.$queryRawUnsafe(sql)")).toEqual(["SQL cru"]);
    expect(
      formasProibidas(
        "this.prisma.anotacaoCliente.updateMany({ where: { id, tenantId } }); tx.anotacaoCliente.deleteMany({})"
      )
    ).toEqual([]);
  });

  it("(e) pega import() e require() dinâmicos de services/anotacoes", () => {
    expect(IMPORT_DINAMICO.test('const m = await import("../anotacoes/services/anotacoes/Criar");')).toBe(true);
    expect(IMPORT_DINAMICO.test("await import(`./services/anotacoes/x`)")).toBe(true);
    expect(IMPORT_DINAMICO.test('require( "./modules/agendamento/services/anotacoes/montarAnotacoes")')).toBe(true);
    expect(IMPORT_DINAMICO.test('await import("./services/promocoes/x")')).toBe(false);
    // 0046 (G5 do guard): de uma pasta irmã de serviços, sem `services/` no caminho.
    expect(IMPORT_DINAMICO.test('await import("../anotacoes/apagarAnotacoesDoCliente")')).toBe(true);
  });
});

import { describe, it, expect } from "vitest";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";

/**
 * GATE de JUNTAR E SEPARAR CLIENTES (agendamento/0048; D6/D11 do plano, G1/G2/G5 do invariantes-guard).
 *
 * O vínculo (`VinculoCliente`, tabela `agendamento_vinculos_cliente`) guarda e-mail e telefone e muda QUEM é o cliente
 * na área. Este gate prende:
 *
 * - **(a) Quem toca:** só `services/juncao/` usa o acessor `vinculoCliente` (src, scripts, seed); a única menção à
 *   TABELA fora da migration é o `LEFT JOIN` do `consultaClientes.ts`, com o tenant no `ON`. (G5: casa o acessor e o
 *   nome da tabela, nunca só "vinculo" — `VinculoTipo`/`VinculoLido` são outra coisa.)
 * - **(b) Quem importa:** de fora da pasta, só o roteador privado (os dois serviços de escrita), os serviços da área de
 *   clientes, das anotações e da eliminação (só a leitura do grupo; a eliminação também o `apagarVinculosDoGrupo`).
 *   A pasta não importa `services/anotacoes` (A1 da crítica).
 * - **(c) Alcance (G2):** a partir de `publicRoutes.ts`, de `services/notificacoes/` e de `core/admin/routes.ts`, nada da
 *   pasta é alcançado; nenhum `import(`/`require(` de `juncao/`.
 * - **(d) Forma do acesso (G1):** nenhum `findUnique`/`update`/`delete`/`upsert` (por id); todo acesso ao acessor tem
 *   `tenantId`; as colunas do vínculo só pelos helpers `colunasDaChave`/`colunasDaPrincipal` (que lançam com valor vazio).
 * - **(e) As rotas:** as duas declarações exatas com `ensurePapel("owner")`, uma vez cada, depois do `use(`.
 * - **(f) Log** sem chave, e-mail ou telefone.
 * - **(g)** O verificador verifica: fixtures que reprovam.
 *
 * As funções de grafo são COPIADAS do `eliminacao.gate.spec.ts` (não são exportadas).
 */

const AQUI = __dirname;
const RAIZ_SRC = resolve(AQUI, "..", "..");
const RAIZ_API = resolve(RAIZ_SRC, "..");
const PASTA_JUNCAO = join(AQUI, "services", "juncao");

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
const naPastaJuncao = (f: string) => resolve(f).startsWith(PASTA_JUNCAO + sep);

/** Especificadores de TODOS os imports estáticos (inclusive `import type`: mais estrito para a regra (i)). */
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

// --- regras puras (testadas também contra fixtures) -----------------------------------------------------------------

/** (a) — o acessor Prisma do vínculo. */
const ACESSOR = /\bvinculoCliente\s*\./;
/** (a) — a tabela em SQL cru. */
const TABELA = /\bagendamento_vinculos_cliente\b/i;
/** (c) — `import("…juncao/…")`/`require(…)`. */
const IMPORT_DINAMICO = /\b(?:import|require)\s*\(\s*["'`][^"'`]*juncao\//;
/** (d) — operações por id (sem `tenantId` no `where` do Prisma, uma chave única basta para alcançar a linha). */
const OPERACAO_POR_ID = /\bvinculoCliente\s*\.\s*(findUnique|findUniqueOrThrow|update|delete|upsert)\s*\(/;
/** (d) — colunas do vínculo escritas à mão (fora dos helpers). */
const COLUNA_A_MAO = /\b(?:chaveValor|principalValor)\s*:/;
/** (f) — log com dado da pessoa. */
const LOG_COM_DADO = /console\.\w+\([^;]*\b(?:chave|email|telefone|valor|outra|contato)\b/;

/** Cada acesso ao acessor sem `tenantId` no argumento (as chaves balanceadas do 1º `{`). */
function acessosSemTenant(fonte: string): string[] {
  const problemas: string[] = [];
  for (const m of fonte.matchAll(/\bvinculoCliente\s*\.\s*(\w+)\s*\(/g)) {
    const abre = fonte.indexOf("{", m.index! + m[0].length);
    let nivel = 0;
    let fim = abre;
    for (let i = abre; i < fonte.length; i++) {
      if (fonte[i] === "{") nivel++;
      else if (fonte[i] === "}" && --nivel === 0) {
        fim = i;
        break;
      }
    }
    if (!/\btenantId\b/.test(fonte.slice(abre, fim + 1))) problemas.push(m[1]!);
  }
  return problemas;
}

const declaracao = (rota: string) =>
  new RegExp(`agendamentoRoutes\\.post\\(\\s*"\\/clientes\\/${rota}"\\s*,\\s*ensurePapel\\(\\s*"owner"\\s*\\)\\s*,\\s*async`, "g");

const ARQ_SQL = join(AQUI, "services", "clientes", "consultaClientes.ts");
const ROTEADOR = join(AQUI, "routes.ts");
const MIGRATIONS = join(RAIZ_API, "prisma", "migrations");

// --- (a) -------------------------------------------------------------------------------------------------------------

describe("juncao.gate (0048) — (a) só services/juncao toca o vínculo", () => {
  it("a pasta tem a leitura do grupo, os dois serviços e o apagar da eliminação", () => {
    expect(readdirSync(PASTA_JUNCAO).filter((n) => !n.endsWith(".spec.ts")).sort()).toEqual([
      "JuntarClientesService.ts",
      "SepararContatoService.ts",
      "apagarVinculosDoGrupo.ts",
      "grupoDoCliente.ts"
    ]);
  });

  it("ninguém fora de services/juncao usa o acessor vinculoCliente (src, scripts, seed)", () => {
    const fora = VARRIDOS.filter((f) => !naPastaJuncao(f) && ACESSOR.test(fonteDe(f))).map(rel);
    expect(fora).toEqual([]);
  });

  it("a tabela só aparece no SQL da área (e na migration), com o tenant no ON do LEFT JOIN", () => {
    const comTabela = VARRIDOS.filter((f) => TABELA.test(fonteDe(f))).map(rel);
    expect(comTabela).toEqual([rel(ARQ_SQL)]);
    expect(fonteDe(ARQ_SQL)).toMatch(
      /LEFT JOIN agendamento_vinculos_cliente v\s+ON v\."tenantId" = \$\{tenantId\}/
    );
    const migracoes = readdirSync(MIGRATIONS).filter((d) => d.endsWith("_0048_vinculos_cliente"));
    expect(migracoes).toHaveLength(1);
  });

  it("a varredura enxerga o acessor de verdade (sanidade: o gate não está cego)", () => {
    expect(VARRIDOS.filter((f) => ACESSOR.test(fonteDe(f))).length).toBeGreaterThanOrEqual(4);
  });
});

// --- (b) -------------------------------------------------------------------------------------------------------------

describe("juncao.gate (0048) — (b) quem importa a pasta", () => {
  const LEITURA = resolve(join(PASTA_JUNCAO, "grupoDoCliente.ts"));
  const APAGAR = resolve(join(PASTA_JUNCAO, "apagarVinculosDoGrupo.ts"));
  const ESCRITA = [
    resolve(join(PASTA_JUNCAO, "JuntarClientesService.ts")),
    resolve(join(PASTA_JUNCAO, "SepararContatoService.ts"))
  ];

  it("a leitura do grupo: a área de clientes, as anotações e a eliminação (e a própria pasta)", () => {
    const fora = importadoresDiretos((f) => resolve(f) === LEITURA)
      .filter((f) => !naPastaJuncao(f))
      .map(rel)
      .sort();
    expect(fora).toEqual(
      [
        "src/modules/agendamento/services/anotacoes/CriarAnotacaoClienteService.ts",
        "src/modules/agendamento/services/anotacoes/ListarAnotacoesClienteService.ts",
        "src/modules/agendamento/services/anotacoes/ResumoAnotacoesReservaService.ts",
        "src/modules/agendamento/services/clientes/ClienteDaReservaService.ts",
        "src/modules/agendamento/services/clientes/ConsultarClienteService.ts",
        "src/modules/agendamento/services/clientes/ListarClientesService.ts",
        "src/modules/agendamento/services/eliminacao/EliminarClienteService.ts"
      ].sort()
    );
  });

  it("os serviços de escrita: só o roteador privado", () => {
    for (const alvo of ESCRITA) {
      expect(importadoresDiretos((f) => resolve(f) === alvo).map(rel)).toEqual(["src/modules/agendamento/routes.ts"]);
    }
  });

  it("o apagar dos vínculos: só a eliminação", () => {
    expect(importadoresDiretos((f) => resolve(f) === APAGAR).map(rel)).toEqual([
      "src/modules/agendamento/services/eliminacao/EliminarClienteService.ts"
    ]);
  });

  it("a pasta não importa services/anotacoes (A1 da crítica)", () => {
    for (const f of arquivosTs(PASTA_JUNCAO)) {
      expect(especificadores(fonteDe(f)).filter((e) => /anotacoes\//.test(e)), rel(f)).toEqual([]);
    }
  });
});

// --- (c) -------------------------------------------------------------------------------------------------------------

describe("juncao.gate (0048) — (c) público, notificações e admin não chegam ao vínculo (G2)", () => {
  const raizes = [
    join(AQUI, "publicRoutes.ts"),
    join(RAIZ_SRC, "core", "admin", "routes.ts"),
    ...arquivosTs(join(AQUI, "services", "notificacoes"))
  ];

  it("as raízes existem (sanidade)", () => {
    for (const r of raizes) expect(existsSync(r), rel(r)).toBe(true);
    expect(raizes.length).toBeGreaterThan(3);
  });

  it.each(raizes.map((r) => [rel(r), r]))("%s não alcança services/juncao", (_nome, raiz) => {
    expect([...alcancaveis(raiz)].filter(naPastaJuncao).map(rel)).toEqual([]);
  });

  it("nenhum import( nem require( de juncao/ em src, scripts ou seed", () => {
    expect(VARRIDOS.filter((f) => IMPORT_DINAMICO.test(fonteDe(f))).map(rel)).toEqual([]);
  });
});

// --- (d) -------------------------------------------------------------------------------------------------------------

describe("juncao.gate (0048) — (d) forma do acesso dentro da pasta (G1)", () => {
  it("nenhuma operação por id; todo acesso com tenantId", () => {
    for (const f of arquivosTs(PASTA_JUNCAO)) {
      expect(OPERACAO_POR_ID.test(fonteDe(f)), rel(f)).toBe(false);
      expect(acessosSemTenant(fonteDe(f)), rel(f)).toEqual([]);
    }
  });

  it("as colunas do vínculo só pelos helpers (fora do grupoDoCliente, nenhuma escrita à mão)", () => {
    for (const f of arquivosTs(PASTA_JUNCAO).filter((f) => !f.endsWith("grupoDoCliente.ts"))) {
      expect(COLUNA_A_MAO.test(fonteDe(f)), rel(f)).toBe(false);
    }
    const helpers = fonteDe(join(PASTA_JUNCAO, "grupoDoCliente.ts"));
    expect(helpers).toMatch(/export function colunasDaChave/);
    expect(helpers).toMatch(/export function colunasDaPrincipal/);
    expect(helpers.match(/throw new Error\("Chave (?:do cliente|principal) vazia\."\)/g)).toHaveLength(2);
  });
});

// --- (e)/(f) ---------------------------------------------------------------------------------------------------------

describe("juncao.gate (0048) — (e) as rotas; (f) o log", () => {
  const rotas = fonteDe(ROTEADOR);
  const posUse = rotas.indexOf("agendamentoRoutes.use(");

  it.each([["juntar"], ["separar"]])("/clientes/%s: a declaração exata, do dono, uma vez, depois do use(", (rota) => {
    const achados = [...rotas.matchAll(declaracao(rota))];
    expect(achados).toHaveLength(1);
    expect(achados[0]!.index!).toBeGreaterThan(posUse);
    expect(rotas.split(`"/clientes/${rota}"`)).toHaveLength(2);
  });

  it("os logs da pasta não levam chave, e-mail nem telefone", () => {
    for (const f of arquivosTs(PASTA_JUNCAO)) expect(LOG_COM_DADO.test(fonteDe(f)), rel(f)).toBe(false);
  });
});

// --- (g) -------------------------------------------------------------------------------------------------------------

describe("juncao.gate (0048) — (g) o verificador verifica", () => {
  it("acessor, tabela e import dinâmico plantados são vistos; nomes parecidos não", () => {
    expect(ACESSOR.test("await tx.vinculoCliente.findMany({})")).toBe(true);
    expect(ACESSOR.test("type VinculoLido = { vinculoTipo: string }")).toBe(false);
    expect(TABELA.test("LEFT JOIN AGENDAMENTO_VINCULOS_CLIENTE v")).toBe(true);
    expect(IMPORT_DINAMICO.test('await import("../juncao/JuntarClientesService")')).toBe(true);
    expect(IMPORT_DINAMICO.test('await import("../anotacoes/x")')).toBe(false);
  });

  it("operação por id e acesso sem tenant são vistos; a forma certa passa", () => {
    expect(OPERACAO_POR_ID.test("prisma.vinculoCliente.delete({ where: { id } })")).toBe(true);
    expect(OPERACAO_POR_ID.test("prisma.vinculoCliente.deleteMany({ where: { tenantId } })")).toBe(false);
    expect(acessosSemTenant("db.vinculoCliente.findMany({ where: { ...colunasDaPrincipal(p) } })")).toEqual(["findMany"]);
    expect(acessosSemTenant("db.vinculoCliente.findMany({ where: { tenantId, ...colunasDaPrincipal(p) } })")).toEqual([]);
    expect(COLUNA_A_MAO.test("where: { tenantId, principalValor: chave.email }")).toBe(true);
  });

  it("rota sem o papel do dono, ou com outro papel junto, não casa", () => {
    expect(declaracao("juntar").test('agendamentoRoutes.post("/clientes/juntar", async')).toBe(false);
    expect(declaracao("juntar").test('agendamentoRoutes.post("/clientes/juntar", ensurePapel("owner", "admin"), async')).toBe(false);
    expect(declaracao("juntar").test('agendamentoRoutes.post("/clientes/juntar", ensurePapel("owner"), async')).toBe(true);
  });

  it("log com a chave é visto; o log de contagem não", () => {
    expect(LOG_COM_DADO.test("console.info(`juntado ${outra.email}`);")).toBe(true);
    expect(LOG_COM_DADO.test("console.info(`[juncao-cliente] tenant=${tenantId} contatos=${n}`);")).toBe(false);
  });
});

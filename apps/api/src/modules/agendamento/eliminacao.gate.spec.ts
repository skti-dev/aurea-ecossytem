import { describe, it, expect } from "vitest";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";

/**
 * GATE da ELIMINAÇÃO DOS DADOS DO CLIENTE (agendamento/0046; D8 do plano, G3/G4/G5 do invariantes-guard).
 *
 * A eliminação é destrutiva e só do DONO, pelo painel. Este gate prende:
 *
 * - **(i) Quem alcança:** de `services/eliminacao/*`, fora da pasta, só `modules/agendamento/routes.ts` (o roteador
 *   PRIVADO); a partir de `publicRoutes.ts`, de `services/notificacoes/` e de `core/admin/routes.ts`, nada da pasta é
 *   alcançado; e nenhum `import(`/`require(` de `eliminacao/`.
 * - **(ii) Anonimizar pagamentos** (`EscritorPagamentoReserva.anonimizarConsumidor`): só a eliminação chama — os fluxos
 *   públicos e o webhook injetam o Escritor, e o `pagamentoWriters.gate` fecha QUEM escreve, não quem chama (G3).
 * - **(iii) A rota:** a declaração exata com `ensurePapel("owner")`, uma vez, depois do `agendamentoRoutes.use(` com a
 *   cadeia do módulo (G4).
 * - **(iv) O registro** (`agendamento_eliminacoes_cliente`, append-only também no banco): só o serviço escreve, só por
 *   `create` com `data` literal e os campos da lista — nada da pessoa (P4).
 * - **(v)** o log do serviço não leva a chave do cliente.
 * - **(vi)** O verificador verifica: fixtures que reprovam cada regra.
 *
 * As funções de grafo são COPIADAS do `anotacoes.gate.spec.ts` (não são exportadas, e importar aquele spec registraria
 * os testes dele de novo).
 */

const AQUI = __dirname;
const RAIZ_SRC = resolve(AQUI, "..", "..");
const RAIZ_API = resolve(RAIZ_SRC, "..");
const PASTA_ELIMINACAO = join(AQUI, "services", "eliminacao");
const ROTEADOR_PRIVADO = join(AQUI, "routes.ts");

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
const naPastaEliminacao = (f: string) => resolve(f).startsWith(PASTA_ELIMINACAO + sep);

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

/** (iv) — escritas no registro, por acessor Prisma. */
const ESCRITA_REGISTRO =
  /\beliminacaoCliente\s*\.\s*(create|createMany|createManyAndReturn|update|updateMany|upsert|delete|deleteMany)\b/g;
/** (iv) — o registro em SQL cru. */
const TABELA_REGISTRO = /\bagendamento_eliminacoes_cliente\b/i;
/** O que o registro pode carregar (P4): nada da pessoa. */
const CAMPOS_REGISTRO = ["tenantId", "autorId", "reservas", "pagamentos", "anotacoes", "cadastroApagado"];
/** (i) — `import("…eliminacao/…")`/`require(…)`, com aspas, crase ou espaço. */
const IMPORT_DINAMICO = /\b(?:import|require)\s*\(\s*["'`][^"'`]*eliminacao\//;
/** (ii) — chamada ao método de anonimização dos pagamentos. */
const CHAMA_ANONIMIZAR = /\.\s*anonimizarConsumidor\s*\(/;
/** (iii) — a declaração exata da rota, com o papel do dono. */
const DECLARACAO_ROTA = /agendamentoRoutes\.post\(\s*"\/clientes\/eliminar"\s*,\s*ensurePapel\(\s*"owner"\s*\)\s*,/g;
/** (v) — o `console.*` do serviço não leva a chave, o e-mail nem o telefone. */
const LOG_COM_DADO = /console\.\w+\([^;]*\b(?:chave|email|telefone|valor)\b/;

/** O objeto (chaves balanceadas) que começa no `{` da posição `inicio`. */
function objetoEm(fonte: string, inicio: number): string {
  let nivel = 0;
  for (let i = inicio; i < fonte.length; i++) {
    if (fonte[i] === "{") nivel++;
    else if (fonte[i] === "}" && --nivel === 0) return fonte.slice(inicio, i + 1);
  }
  return fonte.slice(inicio);
}

/** As chaves de primeiro nível de um objeto `{ … }`. */
function chavesDe(objeto: string): string[] {
  const partes: string[] = [];
  let nivel = 0;
  let atual = "";
  for (const c of objeto.slice(1, -1)) {
    if (c === "{" || c === "[" || c === "(") nivel++;
    else if (c === "}" || c === "]" || c === ")") nivel--;
    if (c === "," && nivel === 0) {
      partes.push(atual);
      atual = "";
    } else atual += c;
  }
  partes.push(atual);
  return partes.map((p) => p.trim().match(/^(?:\.\.\.)?([A-Za-z_$][\w$]*)/)?.[0] ?? p.trim()).filter(Boolean);
}

/** Problemas nas escritas do registro de um trecho: só `create`, `data` literal com só os campos permitidos. */
function problemasRegistro(fonte: string): string[] {
  const problemas: string[] = [];
  if (TABELA_REGISTRO.test(fonte)) problemas.push("SQL cru no registro");
  for (const m of fonte.matchAll(ESCRITA_REGISTRO)) {
    if (m[1] !== "create") {
      problemas.push(`eliminacaoCliente.${m[1]}`);
      continue;
    }
    const arg = objetoEm(fonte, fonte.indexOf("{", m.index! + m[0].length));
    const d = /\bdata\s*:\s*\{/.exec(arg);
    if (!d) {
      problemas.push("data não literal");
      continue;
    }
    const fora = chavesDe(objetoEm(arg, d.index + d[0].length - 1)).filter((c) => !CAMPOS_REGISTRO.includes(c));
    if (fora.length > 0) problemas.push(`campo fora da lista: ${fora.join(", ")}`);
  }
  return problemas;
}

// --- (i) -------------------------------------------------------------------------------------------------------------

describe("eliminacao.gate (0046) — (i) só o roteador privado alcança a eliminação", () => {
  it("a pasta tem só o serviço", () => {
    expect(readdirSync(PASTA_ELIMINACAO).filter((n) => !n.endsWith(".spec.ts")).sort()).toEqual([
      "EliminarClienteService.ts"
    ]);
  });

  it("o único importador de services/eliminacao (fora da pasta) é modules/agendamento/routes.ts", () => {
    const importadores = importadoresDiretos(naPastaEliminacao).filter((f) => !naPastaEliminacao(f)).map(rel);
    expect(importadores).toEqual(["src/modules/agendamento/routes.ts"]);
  });

  const raizes = [
    join(AQUI, "publicRoutes.ts"),
    join(RAIZ_SRC, "core", "admin", "routes.ts"),
    ...arquivosTs(join(AQUI, "services", "notificacoes"))
  ];

  it("as raízes existem (sanidade)", () => {
    for (const r of raizes) expect(existsSync(r), rel(r)).toBe(true);
    expect(raizes.length).toBeGreaterThan(3);
  });

  it.each(raizes.map((r) => [rel(r), r]))("%s não alcança services/eliminacao", (_nome, raiz) => {
    expect([...alcancaveis(raiz)].filter(naPastaEliminacao).map(rel)).toEqual([]);
  });

  it("nenhum import( nem require( de eliminacao/ em src, scripts ou seed (G5)", () => {
    expect(VARRIDOS.filter((f) => IMPORT_DINAMICO.test(fonteDe(f))).map(rel)).toEqual([]);
  });
});

// --- (ii) ------------------------------------------------------------------------------------------------------------

describe("eliminacao.gate (0046) — (ii) só a eliminação anonimiza pagamentos (G3 do guard)", () => {
  it("o único chamador de anonimizarConsumidor é o EliminarClienteService (e o Escritor o define)", () => {
    const chamadores = VARRIDOS.filter((f) => CHAMA_ANONIMIZAR.test(fonteDe(f))).map(rel).sort();
    expect(chamadores).toEqual(["src/modules/agendamento/services/eliminacao/EliminarClienteService.ts"]);
    expect(fonteDe(join(AQUI, "services", "pagamentos", "EscritorPagamentoReserva.ts"))).toMatch(
      /\basync\s+anonimizarConsumidor\s*\(/
    );
  });
});

// --- (iii) -----------------------------------------------------------------------------------------------------------

describe("eliminacao.gate (0046) — (iii) a rota é só do dono, atrás do portão do módulo (G4 do guard)", () => {
  it("a declaração exata aparece uma vez, depois do `agendamentoRoutes.use(`", () => {
    const fonte = fonteDe(ROTEADOR_PRIVADO);
    const achadas = [...fonte.matchAll(DECLARACAO_ROTA)];
    expect(achadas).toHaveLength(1);
    const uso = fonte.indexOf("agendamentoRoutes.use(");
    expect(uso).toBeGreaterThan(0);
    expect(achadas[0]!.index!).toBeGreaterThan(uso);
    expect(fonte.match(/"\/clientes\/eliminar"/g)).toHaveLength(1);
  });

  it("o `use` do roteador tem a cadeia autenticação → tenant → módulo", () => {
    expect(fonteDe(ROTEADOR_PRIVADO)).toMatch(
      /agendamentoRoutes\.use\(\s*ensureAuthenticated\s*,\s*withTenant\s*,\s*ensureEntitlement\(\s*"agendamento"\s*\)\s*\)/
    );
  });
});

// --- (iv) e (v) ------------------------------------------------------------------------------------------------------

describe("eliminacao.gate (0046) — (iv) o registro não guarda dado da pessoa; (v) o log também não", () => {
  it("só o EliminarClienteService escreve o registro (src, scripts, seed)", () => {
    const escritores = VARRIDOS.filter((f) => {
      const fonte = fonteDe(f);
      return new RegExp(ESCRITA_REGISTRO.source).test(fonte) || TABELA_REGISTRO.test(fonte);
    }).map(rel);
    expect(escritores).toEqual(["src/modules/agendamento/services/eliminacao/EliminarClienteService.ts"]);
  });

  it("e só com `create`, `data` literal e os campos da lista", () => {
    const fonte = fonteDe(join(PASTA_ELIMINACAO, "EliminarClienteService.ts"));
    expect(fonte).toMatch(/eliminacaoCliente\s*\.\s*create\b/);
    expect(problemasRegistro(fonte)).toEqual([]);
  });

  it("o log do serviço não leva a chave do cliente", () => {
    expect(LOG_COM_DADO.test(fonteDe(join(PASTA_ELIMINACAO, "EliminarClienteService.ts")))).toBe(false);
  });
});

// --- (vi) ------------------------------------------------------------------------------------------------------------

describe("eliminacao.gate (0046) — (vi) o verificador verifica (fixtures que reprovam)", () => {
  it("(iv) update, delete, campo da pessoa, data variável e SQL cru são vistos", () => {
    expect(problemasRegistro("tx.eliminacaoCliente.create({ data: { tenantId, autorId, reservas: 1 } })")).toEqual([]);
    expect(problemasRegistro("tx.eliminacaoCliente.create({ data: { tenantId, email: chave.email } })")).not.toEqual([]);
    expect(problemasRegistro("tx.eliminacaoCliente.create({ data: { ...chave, tenantId } })")).not.toEqual([]);
    expect(problemasRegistro("tx.eliminacaoCliente.create({ data })")).not.toEqual([]);
    expect(problemasRegistro("prisma.eliminacaoCliente.deleteMany({ where: { tenantId } })")).not.toEqual([]);
    expect(problemasRegistro("prisma.eliminacaoCliente.update({ where: { id }, data: {} })")).not.toEqual([]);
    expect(problemasRegistro('prisma.$executeRaw`DELETE FROM "agendamento_eliminacoes_cliente"`')).not.toEqual([]);
  });

  it("(i) um publicRoutes plantado que importa a eliminação é visto", () => {
    const plantado = 'import { EliminarClienteService } from "./services/eliminacao/EliminarClienteService";';
    const resolvido = especificadores(plantado).map((o) => resolverArquivo(join(AQUI, "publicRoutes.ts"), o));
    expect(resolvido.some((f) => f !== null && naPastaEliminacao(f))).toBe(true);
    expect(importsDeValor(plantado)).toEqual(["./services/eliminacao/EliminarClienteService"]);
  });

  it("(i) import dinâmico de qualquer caminho com eliminacao/ é visto", () => {
    expect(IMPORT_DINAMICO.test('await import("../eliminacao/EliminarClienteService")')).toBe(true);
    expect(IMPORT_DINAMICO.test("require(`./services/eliminacao/x`)")).toBe(true);
    expect(IMPORT_DINAMICO.test('await import("./services/anotacoes/x")')).toBe(false);
  });

  it("(ii) uma chamada plantada ao anonimizarConsumidor é vista; a definição não", () => {
    expect(CHAMA_ANONIMIZAR.test("await this.escritor.anonimizarConsumidor(tx, { tenantId, pagamentoIds })")).toBe(true);
    expect(CHAMA_ANONIMIZAR.test("async anonimizarConsumidor(tx: Tx, d: D)")).toBe(false);
  });

  it("(iii) a rota sem o papel do dono, ou com outro papel junto, não casa a declaração", () => {
    const semPapel = 'agendamentoRoutes.post("/clientes/eliminar", async (req, res) => {';
    expect([...semPapel.matchAll(DECLARACAO_ROTA)]).toHaveLength(0);
    const comAdmin = 'agendamentoRoutes.post("/clientes/eliminar", ensurePapel("owner", "admin"), async';
    expect([...comAdmin.matchAll(DECLARACAO_ROTA)]).toHaveLength(0);
  });

  it("(v) um log com a chave é visto", () => {
    expect(LOG_COM_DADO.test("console.info(`eliminado ${chave.email}`);")).toBe(true);
    expect(LOG_COM_DADO.test("console.info(`[eliminacao-cliente] tenant=${tenantId} reservas=${n}`);")).toBe(false);
  });
});

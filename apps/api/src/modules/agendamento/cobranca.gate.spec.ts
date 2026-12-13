import "reflect-metadata";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { describe, it, expect } from "vitest";
import type { Router } from "express";

import { agendamentoPublicRoutes } from "./publicRoutes";
import { agendamentoRoutes } from "./routes";
import { ensureAuthenticated } from "../../shared/http/middlewares/ensureAuthenticated";
import { withTenant } from "../../shared/http/middlewares/withTenant";

/**
 * GUARDA DE COBRANÇA (agendamento/0029, tarefa A20; herdado "a" da core/0020; guard R2-10) — invariante 2.
 *
 * O risco: uma rota que alcança o Stripe (cria, relê, expira ou devolve cobrança) servida sem o portão de
 * assinatura. O `podeCobrar` da conta de recebimento é o SEGUNDO portão, nunca o primeiro.
 *
 * Como o gate decide "a rota alcança o Stripe": pelo STACK REAL dos routers (não por uma lista escrita à
 * mão) — de cada handler sai o nome das classes que ele resolve no container (`container.resolve(X)`,
 * lido do código-fonte da função), cada classe vira o arquivo que o router importa, e a partir dele o gate
 * percorre o GRAFO DE IMPORTS relativos (`import … from "./x"`, resolvendo `.ts` e `index.ts`). Import só de
 * tipo (`import type …`, ou chaves só com `type X`) não conta: some na compilação. Imports de pacote
 * (`@aurea/contracts`) não são seguidos; um import de VALOR do pacote `stripe` conta como alcançar o Stripe.
 * `import()` dinâmico e `require` não são seguidos — não existem nestes serviços; se aparecerem, o gate
 * precisa crescer.
 *
 * DOIS alvos, e a diferença é deliberada:
 * - **STRIPE** — `shared/infra/stripe/StripeClient.ts` (ou `stripe` por valor): chamada de rede ao Stripe.
 * - **COBRANÇA** — STRIPE ∪ `core/recebimentos/services/situacaoCobranca.ts`: a leitura do `podeCobrar`,
 *   por onde passam a oferta (`OfertaPagamentoService`) e o ligar do modo. O plano (tabela de invariantes)
 *   põe o `/confirmar` e o `PUT /config/pagamento-online` na lista "porque a oferta está no caminho, mesmo
 *   sem chamada de rede" — pelo grafo, eles NÃO alcançam o `StripeClient`; alcançam a decisão de cobrar.
 *   O hold também alcança (devolve a oferta, T4) e entra nesta lista.
 * As duas listas são EXATAS: rota nova que alcance o Stripe ou a cobrança quebra este teste até ser
 * acrescentada conscientemente — e só entra no portão padrão.
 */

const RAIZ_SRC = resolve(__dirname, "..", "..");
const RAIZ_MODULO = __dirname;
const STRIPE_CLIENT = resolve(RAIZ_SRC, "shared", "infra", "stripe", "StripeClient.ts");
const SITUACAO_COBRANCA = resolve(RAIZ_SRC, "core", "recebimentos", "services", "situacaoCobranca.ts");

// ---------------------------------------------------------------------------------------------------
// Parse de imports

function semComentarios(fonte: string): string {
  return fonte.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
}

interface ImportDeValor {
  origem: string;
  /** Nomes locais importados por valor (vazio em `import "./x"` e `export * from`). */
  nomes: string[];
}

/** Imports e reexports de VALOR de um fonte (os só de tipo são descartados). */
function importsDeValor(fonte: string): ImportDeValor[] {
  const saida: ImportDeValor[] = [];
  const texto = semComentarios(fonte);
  // `import [type] <cláusula> from "x"` — a cláusula não atravessa `;` nem aspas (uma declaração só).
  const reImport = /\bimport\s+(type\s+)?([^;"'`]*?)\s+from\s*["']([^"']+)["']/g;
  // `export [type] { … } from "x"` / `export * [as y] from "x"`.
  const reExport = /\bexport\s+(type\s+)?(\{[^}]*\}|\*(?:\s+as\s+[\w$]+)?)\s*from\s*["']([^"']+)["']/g;
  // `import "x"` (efeito colateral).
  const reEfeito = /\bimport\s*["']([^"']+)["']/g;

  const especificadores = (clausula: string) => {
    const chaves = /\{([^}]*)\}/.exec(clausula);
    const todos = chaves
      ? chaves[1]!
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
      : [];
    const deValor = todos.filter((s) => !/^type\s/.test(s));
    return { total: todos.length, nomes: deValor.map((s) => (s.split(/\s+as\s+/)[1] ?? s).trim()) };
  };

  let m: RegExpExecArray | null;
  while ((m = reImport.exec(texto))) {
    if (m[1]) continue; // `import type …`
    const clausula = m[2]!.trim();
    const { total, nomes } = especificadores(clausula);
    const padrao = /^([\w$]+)\s*(?:,|$)/.exec(clausula);
    const estrela = /\*\s+as\s+([\w$]+)/.exec(clausula);
    if (padrao) nomes.unshift(padrao[1]!);
    if (estrela) nomes.push(estrela[1]!);
    // Só chaves e todas `type X`: some na compilação.
    if (total > 0 && nomes.length === 0) continue;
    saida.push({ origem: m[3]!, nomes });
  }
  while ((m = reExport.exec(texto))) {
    if (m[1]) continue; // `export type { … } from`
    const clausula = m[2]!;
    if (clausula.startsWith("{")) {
      const { total, nomes } = especificadores(clausula);
      if (total > 0 && nomes.length === 0) continue;
    }
    saida.push({ origem: m[3]!, nomes: [] });
  }
  while ((m = reEfeito.exec(texto))) saida.push({ origem: m[1]!, nomes: [] });
  return saida;
}

function resolverArquivo(de: string, origem: string): string | null {
  if (!origem.startsWith(".")) return null;
  const base = resolve(dirname(de), origem);
  for (const candidato of [`${base}.ts`, join(base, "index.ts"), base]) {
    if (existsSync(candidato) && statSync(candidato).isFile()) return candidato;
  }
  return null;
}

const cacheFonte = new Map<string, string>();
function fonteDe(arquivo: string): string {
  if (!cacheFonte.has(arquivo)) cacheFonte.set(arquivo, readFileSync(arquivo, "utf8"));
  return cacheFonte.get(arquivo)!;
}

function importaStripePorValor(arquivo: string): boolean {
  return importsDeValor(fonteDe(arquivo)).some((i) => i.origem === "stripe");
}

/** O caminho (lista de arquivos) de `inicio` até um alvo, ou `null`. Busca em largura. */
function caminhoAte(inicio: string, eAlvo: (arquivo: string) => boolean): string[] | null {
  const pai = new Map<string, string | null>([[inicio, null]]);
  const fila = [inicio];
  while (fila.length) {
    const atual = fila.shift()!;
    if (eAlvo(atual)) {
      const caminho: string[] = [];
      for (let x: string | null = atual; x; x = pai.get(x) ?? null) caminho.unshift(x);
      return caminho;
    }
    for (const imp of importsDeValor(fonteDe(atual))) {
      const dep = resolverArquivo(atual, imp.origem);
      if (dep && !pai.has(dep)) {
        pai.set(dep, atual);
        fila.push(dep);
      }
    }
  }
  return null;
}

const ehStripe = (arquivo: string) => arquivo === STRIPE_CLIENT || importaStripePorValor(arquivo);
const ehCobranca = (arquivo: string) => ehStripe(arquivo) || arquivo === SITUACAO_COBRANCA;

const alcancaStripe = (arquivo: string) => caminhoAte(arquivo, ehStripe) !== null;
const alcancaCobranca = (arquivo: string) => caminhoAte(arquivo, ehCobranca) !== null;

// ---------------------------------------------------------------------------------------------------
// Rotas → serviços

interface CamadaRouter {
  name: string;
  handle: unknown;
  route?: {
    path: string;
    methods: Record<string, boolean>;
    stack: { name: string; handle: unknown }[];
  };
}

/** Classe → arquivo, pelos imports do arquivo do router. */
function mapaDeImports(arquivoRouter: string): Map<string, string> {
  const mapa = new Map<string, string>();
  for (const imp of importsDeValor(fonteDe(arquivoRouter))) {
    const arq = resolverArquivo(arquivoRouter, imp.origem);
    if (arq) for (const nome of imp.nomes) mapa.set(nome, arq);
  }
  return mapa;
}

/** Nomes das classes que o handler resolve no container (lidos do fonte da função). */
function classesResolvidas(handler: unknown): string[] {
  const fonte = String(handler);
  const nomes = new Set<string>();
  const re = /\.resolve\(\s*(?:\(0,\s*)?(?:[\w$]+\.)?([A-Z][\w$]*)\s*\)?\s*\)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(fonte))) nomes.add(m[1]!);
  return [...nomes];
}

interface Rota {
  assinatura: string;
  indice: number;
  nomes: string[];
  arquivos: string[];
}

function rotasDoRouter(router: Router, arquivoRouter: string): Rota[] {
  const imports = mapaDeImports(arquivoRouter);
  return (router.stack as unknown as CamadaRouter[])
    .map((camada, indice) => ({ camada, indice }))
    .filter(({ camada }) => camada.route)
    .map(({ camada, indice }) => {
      const route = camada.route!;
      const metodo = Object.keys(route.methods)[0]!.toUpperCase();
      const handler = route.stack[route.stack.length - 1]!.handle;
      const arquivos = classesResolvidas(handler).map((classe) => {
        const arq = imports.get(classe);
        if (!arq) throw new Error(`${metodo} ${route.path}: ${classe} não é import relativo do router`);
        return arq;
      });
      return {
        assinatura: `${metodo} ${route.path}`,
        indice,
        nomes: route.stack.map((m) => m.name),
        arquivos
      };
    });
}

const PUBLICAS = rotasDoRouter(agendamentoPublicRoutes, join(RAIZ_MODULO, "publicRoutes.ts"));
const PRIVADAS = rotasDoRouter(agendamentoRoutes, join(RAIZ_MODULO, "routes.ts"));

const filtrar = (rotas: Rota[], alcanca: (arquivo: string) => boolean) =>
  rotas
    .filter((r) => r.arquivos.some(alcanca))
    .map((r) => r.assinatura)
    .sort();

// ---------------------------------------------------------------------------------------------------
// Listas EXATAS

/** Rotas cujo handler alcança o `StripeClient` por import transitivo (chamada de rede). */
const STRIPE_PUBLICAS = [
  "POST /reservas/:reservaId/pagamento",
  "POST /reservas/:reservaId/pagamento/no-local",
  "POST /reservas/:reservaId/pagamento/situacao"
];
const STRIPE_PRIVADAS = [
  "POST /pagamentos/sessoes/:sessaoId/reembolso-manual",
  "POST /reservas/:reservaId/cancelar",
  // 0050 — a devolução de cortesia (só o dono; confere no Stripe e devolve na hora, fail-open).
  "POST /reservas/:reservaId/pagamento/devolver"
].sort();

/** Rotas cujo handler alcança a COBRANÇA (Stripe ou a leitura do `podeCobrar`). */
const COBRANCA_PUBLICAS = [
  ...STRIPE_PUBLICAS,
  "POST /reservas/:reservaId/confirmar",
  "POST /reservas/hold"
].sort();
const COBRANCA_PRIVADAS = [...STRIPE_PRIVADAS, "PUT /config/pagamento-online"].sort();

/** A lista do plano (tabela de invariantes / A20): as rotas "de cobrança" (7 da 0029 + a cortesia da 0050). */
const LISTA_DO_PLANO = {
  publicas: [
    "POST /reservas/:reservaId/confirmar",
    "POST /reservas/:reservaId/pagamento",
    "POST /reservas/:reservaId/pagamento/situacao",
    "POST /reservas/:reservaId/pagamento/no-local"
  ],
  privadas: [
    "PUT /config/pagamento-online",
    "POST /reservas/:reservaId/cancelar",
    "POST /pagamentos/sessoes/:sessaoId/reembolso-manual",
    "POST /reservas/:reservaId/pagamento/devolver"
  ]
};

const PORTAO_PADRAO = "portaoEntitlement";
const PORTAO_CARVE_OUT = "portaoCarveOut";

// ---------------------------------------------------------------------------------------------------

describe("[0029] o grafo de imports — sem vacuidade", () => {
  it("os routers expõem rotas e os handlers resolvem serviços", () => {
    expect(PUBLICAS.length).toBeGreaterThan(10);
    expect(PRIVADAS.length).toBeGreaterThan(20);
    const pagar = PUBLICAS.find((r) => r.assinatura === "POST /reservas/:reservaId/pagamento")!;
    expect(pagar.arquivos.map((a) => relative(RAIZ_MODULO, a).split("\\").join("/"))).toEqual([
      "services/pagamentos/IniciarPagamentoService.ts"
    ]);
  });

  it("toda rota da lista do plano resolve ao menos um serviço (o handler foi lido)", () => {
    for (const a of LISTA_DO_PLANO.publicas) {
      expect(PUBLICAS.find((r) => r.assinatura === a)?.arquivos.length ?? 0).toBeGreaterThan(0);
    }
    for (const a of LISTA_DO_PLANO.privadas) {
      expect(PRIVADAS.find((r) => r.assinatura === a)?.arquivos.length ?? 0).toBeGreaterThan(0);
    }
  });

  it("o detector ACHA o Stripe por import transitivo (situação → Finalizar → StripeClient)", () => {
    const situacao = join(RAIZ_MODULO, "services", "pagamentos", "SituacaoPagamentoService.ts");
    const caminho = caminhoAte(situacao, ehStripe)!;
    expect(caminho.length).toBeGreaterThan(2);
    expect(caminho[caminho.length - 1]).toBe(STRIPE_CLIENT);
  });

  it("import SÓ de tipo não conta; import de valor conta", () => {
    expect(importsDeValor('import type Stripe from "stripe";')).toEqual([]);
    expect(importsDeValor('import { type A, type B } from "./x";')).toEqual([]);
    expect(importsDeValor('export type { A } from "./x";')).toEqual([]);
    expect(importsDeValor('import { type A, obterStripe } from "./x";')).toEqual([
      { origem: "./x", nomes: ["obterStripe"] }
    ]);
    expect(importsDeValor('import Stripe from "stripe";')).toEqual([{ origem: "stripe", nomes: ["Stripe"] }]);
    expect(importsDeValor('import {\n  A,\n  B as C\n} from "../y";')).toEqual([
      { origem: "../y", nomes: ["A", "C"] }
    ]);
    expect(importsDeValor('export * from "./z";')).toEqual([{ origem: "./z", nomes: [] }]);
    expect(importsDeValor('import "./efeito";')).toEqual([{ origem: "./efeito", nomes: [] }]);
  });

  it("lê a classe resolvida no fonte transformado do handler (com ou sem prefixo de módulo)", () => {
    expect(classesResolvidas("async (req) => { container.resolve(IniciarPagamentoService).execute() }")).toEqual([
      "IniciarPagamentoService"
    ]);
    expect(classesResolvidas("await __vi_import_3__.container.resolve(__vi_import_9__.XService).execute()")).toEqual([
      "XService"
    ]);
    expect(classesResolvidas("container\n  .resolve(A)\n; container.resolve((0, m.B))")).toEqual(["A", "B"]);
  });
});

describe("[0029] listas EXATAS das rotas que alcançam o Stripe e a cobrança", () => {
  it("públicas que alcançam o StripeClient", () => {
    expect(filtrar(PUBLICAS, alcancaStripe)).toEqual([...STRIPE_PUBLICAS].sort());
  });

  it("privadas que alcançam o StripeClient", () => {
    expect(filtrar(PRIVADAS, alcancaStripe)).toEqual([...STRIPE_PRIVADAS].sort());
  });

  it("públicas que alcançam a cobrança (Stripe ou `podeCobrar`)", () => {
    expect(filtrar(PUBLICAS, alcancaCobranca)).toEqual(COBRANCA_PUBLICAS);
  });

  it("privadas que alcançam a cobrança (Stripe ou `podeCobrar`)", () => {
    expect(filtrar(PRIVADAS, alcancaCobranca)).toEqual(COBRANCA_PRIVADAS);
  });

  it("a lista do plano (7 rotas) está contida na lista de cobrança", () => {
    for (const a of LISTA_DO_PLANO.publicas) expect(COBRANCA_PUBLICAS).toContain(a);
    for (const a of LISTA_DO_PLANO.privadas) expect(COBRANCA_PRIVADAS).toContain(a);
  });
});

describe("[0029] toda rota de cobrança no portão PADRÃO", () => {
  it("públicas: `portaoEntitlement` na própria rota, nunca a carve-out", () => {
    for (const assinatura of COBRANCA_PUBLICAS) {
      const r = PUBLICAS.find((x) => x.assinatura === assinatura)!;
      expect(r.nomes, assinatura).toContain(PORTAO_PADRAO);
      expect(r.nomes, assinatura).not.toContain(PORTAO_CARVE_OUT);
      // O portão vem antes do handler (último da pilha).
      expect(r.nomes.indexOf(PORTAO_PADRAO), assinatura).toBeLessThan(r.nomes.length - 1);
    }
  });

  it("privadas: o router inteiro passa por ensureAuthenticated → withTenant → portaoEntitlement ANTES de qualquer rota", () => {
    const camadas = agendamentoRoutes.stack as unknown as CamadaRouter[];
    const primeiraRota = camadas.findIndex((c) => c.route);
    const antes = camadas.slice(0, primeiraRota);
    expect(antes.map((c) => c.handle)).toEqual([ensureAuthenticated, withTenant, expect.any(Function)]);
    expect(antes[2]!.name).toBe(PORTAO_PADRAO);
    for (const assinatura of COBRANCA_PRIVADAS) {
      const r = PRIVADAS.find((x) => x.assinatura === assinatura)!;
      expect(r.indice, assinatura).toBeGreaterThan(primeiraRota - 1);
    }
  });

  it("o modo, o reembolso manual e a cortesia exigem papel (`exigirPapel`, só o dono) antes do handler", () => {
    for (const assinatura of [
      "PUT /config/pagamento-online",
      "POST /pagamentos/sessoes/:sessaoId/reembolso-manual",
      "POST /reservas/:reservaId/pagamento/devolver"
    ]) {
      const r = PRIVADAS.find((x) => x.assinatura === assinatura)!;
      expect(r.nomes, assinatura).toEqual(["exigirPapel", expect.any(String)]);
    }
  });
});

describe("[0029] o que NÃO pode alcançar o Stripe", () => {
  const arquivo = (...p: string[]) => join(RAIZ_MODULO, "services", ...p);

  it.each([
    ["CancelarReservaPorTokenService (carve-out)", arquivo("reservas", "CancelarReservaPorTokenService.ts")],
    ["ConsultarReservaPorTokenService (carve-out)", arquivo("reservas", "ConsultarReservaPorTokenService.ts")],
    ["montarPagamentoResumo", arquivo("pagamentos", "montarPagamentoResumo.ts")],
    ["PendenciasPagamentoService", arquivo("pagamentos", "PendenciasPagamentoService.ts")]
  ])("%s não importa o Stripe nem a decisão de cobrar", (_nome, caminho) => {
    expect(existsSync(caminho)).toBe(true);
    expect(caminhoAte(caminho, ehStripe)).toBeNull();
    expect(caminhoAte(caminho, ehCobranca)).toBeNull();
  });

  it("as rotas de token (carve-out) não alcançam o Stripe pelo handler", () => {
    for (const assinatura of ["GET /reservas/token/:token", "POST /reservas/token/:token/cancelar"]) {
      const r = PUBLICAS.find((x) => x.assinatura === assinatura)!;
      expect(r.nomes).toContain(PORTAO_CARVE_OUT);
      expect(r.arquivos.length).toBeGreaterThan(0);
      expect(r.arquivos.some(alcancaStripe)).toBe(false);
    }
  });

  it("nenhuma rota da carve-out alcança a cobrança", () => {
    const carveOut = PUBLICAS.filter((r) => r.nomes.includes(PORTAO_CARVE_OUT));
    expect(carveOut.length).toBeGreaterThan(0);
    expect(carveOut.filter((r) => r.arquivos.some(alcancaCobranca)).map((r) => r.assinatura)).toEqual([]);
  });
});

/**
 * agendamento/0030 — o cancelamento pelo CLIENTE de reserva paga GRAVA o pedido de reembolso e o JOB devolve (H6):
 * a rota de token segue na carve-out e fora do grafo do Stripe (as provas acima continuam valendo e ganham os
 * arquivos novos). As rotas novas do painel (lista e histórico) leem pagamento, não chamam o Stripe, e ficam no
 * portão do módulo + só o dono.
 */
describe("[0030] cancelamento pago pelo cliente e as rotas de leitura de pagamento", () => {
  const arquivo = (...p: string[]) => join(RAIZ_MODULO, "services", ...p);

  it.each([
    ["previaCancelamento (lida pelo cancelar e pela leitura por token)", arquivo("pagamentos", "previaCancelamento.ts")],
    ["ListarPagamentosService", arquivo("pagamentos", "ListarPagamentosService.ts")],
    ["HistoricoPagamentoService", arquivo("pagamentos", "HistoricoPagamentoService.ts")],
    ["montarReservaPublica (leitura por token)", arquivo("reservas", "montarReservaPublica.ts")]
  ])("%s não importa o Stripe nem a decisão de cobrar", (_nome, caminho) => {
    expect(existsSync(caminho)).toBe(true);
    expect(caminhoAte(caminho, ehStripe)).toBeNull();
    expect(caminhoAte(caminho, ehCobranca)).toBeNull();
  });

  it("o cancelar por token segue na carve-out, sem alcançar o Stripe nem o `podeCobrar`", () => {
    const r = PUBLICAS.find((x) => x.assinatura === "POST /reservas/token/:token/cancelar")!;
    expect(r.nomes).toContain(PORTAO_CARVE_OUT);
    expect(r.arquivos.some(alcancaStripe)).toBe(false);
    expect(r.arquivos.some(alcancaCobranca)).toBe(false);
  });

  it("lista e histórico: no router do módulo (portão padrão já no `use`), só o dono, sem Stripe", () => {
    for (const assinatura of ["GET /pagamentos", "GET /reservas/:reservaId/pagamento/historico"]) {
      const r = PRIVADAS.find((x) => x.assinatura === assinatura)!;
      expect(r, assinatura).toBeDefined();
      expect(r.nomes, assinatura).toEqual(["exigirPapel", expect.any(String)]);
      expect(r.arquivos.some(alcancaStripe), assinatura).toBe(false);
      expect(r.arquivos.some(alcancaCobranca), assinatura).toBe(false);
    }
  });
});

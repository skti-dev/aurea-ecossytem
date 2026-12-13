import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * TESTE ESTRUTURAL das submissões do `agendar` (0020), no padrão de
 * `apps/painel/src/sessao.gate.spec.ts`.
 *
 * O `CLAUDE.md` deste app dizia que "toda submissão passa por validação forte (zod) no cliente" —
 * e nenhuma passava. Este gate é o que impede a frase de voltar a mentir: toda escrita mora em
 * `src/lib/api/` e envia o CONTRATO parseado, e todo segmento de path variável é escapado. O
 * comportamento está em `lib/api/agendamento.spec.ts`; este fecha a porta que alguém abriria
 * depois (um `fetch` numa página, um `api.post(…, input)` cru, um `${token}` sem escape).
 */

const __dirname = dirname(fileURLToPath(import.meta.url));
const RAIZ_SRC = __dirname;

/** Remove comentários antes de casar — os comentários desta feature CITAM o que ela proíbe. */
function semComentarios(fonte: string): string {
  return fonte.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
}

function fontes(raiz: string): Array<{ caminho: string; conteudo: string }> {
  const saida: Array<{ caminho: string; conteudo: string }> = [];
  for (const entrada of readdirSync(raiz, { withFileTypes: true })) {
    const caminho = join(raiz, entrada.name);
    if (entrada.isDirectory()) {
      saida.push(...fontes(caminho));
    } else if (/\.(ts|tsx)$/.test(entrada.name) && !entrada.name.includes(".spec.")) {
      saida.push({ caminho, conteudo: semComentarios(readFileSync(caminho, "utf8")) });
    }
  }
  return saida;
}

const curto = (caminho: string) => relative(RAIZ_SRC, caminho).replace(/\\/g, "/");
const TODOS = fontes(RAIZ_SRC);
const CAMADA_API = TODOS.filter(({ caminho }) => curto(caminho).startsWith("lib/api/"));

/** Cada chamada de escrita: o método e o texto do SEGUNDO argumento (o corpo). */
function escritas(fonte: string): Array<{ metodo: string; corpo: string; antes: string }> {
  const achadas: Array<{ metodo: string; corpo: string; antes: string }> = [];
  const re = /\.(post|put|patch)\s*\(\s*(`[^`]*`|"[^"]*"|'[^']*')\s*,\s*([^,]+?)\s*,/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(fonte))) {
    achadas.push({ metodo: m[1]!, corpo: m[3]!.trim(), antes: fonte.slice(0, m.index) });
  }
  return achadas;
}

/** O nome da função exportada que contém a posição (a última `export async function` antes dela). */
function funcaoDe(antes: string): string | undefined {
  const nomes = [...antes.matchAll(/export\s+async\s+function\s+(\w+)/g)].map((m) => m[1]);
  return nomes[nomes.length - 1];
}

describe("o varredor", () => {
  it("enxerga a camada de API e ignora comentários", () => {
    expect(CAMADA_API.map(({ caminho }) => curto(caminho))).toContain("lib/api/agendamento.ts");
    expect(semComentarios("// api.post(x, input)\nconst a = 1;")).not.toContain("post");
  });
});

describe("G1 — nenhuma escrita fora de `src/lib/api/`", () => {
  it("`.post/.put/.patch/.delete(` e `fetch(` só aparecem na camada de API", () => {
    const culpados = TODOS.filter(({ caminho }) => !curto(caminho).startsWith("lib/api/"))
      .filter(({ conteudo }) => /\.(post|put|patch|delete)\s*\(|\bfetch\s*\(/.test(conteudo))
      .map(({ caminho }) => curto(caminho));
    expect(
      culpados,
      "Uma escrita fora de `lib/api/` não passa pelo `XInput.parse` — e a frase do CLAUDE.md volta a mentir."
    ).toEqual([]);
  });
});

describe("G2 — toda escrita envia o contrato PARSEADO", () => {
  const todas = CAMADA_API.flatMap(({ conteudo }) => escritas(conteudo));

  it("o gate achou as escritas (senão o regex perdeu o alvo e o teste passaria vazio)", () => {
    expect(todas.length).toBeGreaterThanOrEqual(3);
  });

  it("cada corpo é `XInput.parse(input)` ou um literal vazio `{}`", () => {
    const cruas = todas.filter(
      ({ corpo }) => !/^\w+Input\.parse\(input\)$/.test(corpo) && corpo !== "{}"
    );
    expect(
      cruas.map(({ corpo }) => corpo),
      "Enviar o objeto cru deixa uma entrada inválida sair do navegador (0020, C1)."
    ).toEqual([]);
  });

  // O corpo é `any` para o axios: trocar os schemas passaria no typecheck.
  it.each([
    ["criarHold", "CriarHoldInput.parse(input)"],
    ["confirmarReserva", "ConfirmarReservaInput.parse(input)"],
    // 0023
    ["solicitarCodigo", "SolicitarCodigoInput.parse(input)"],
    ["entrar", "EntrarConsumidorInput.parse(input)"],
    ["sair", "{}"],
    // 0041
    ["excluirConta", "ExcluirContaConsumidorInput.parse(input)"],
    // 0029 — pagamento online na reserva
    ["iniciarPagamento", "IniciarPagamentoInput.parse(input)"],
    ["consultarSituacaoPagamento", "SituacaoPagamentoInput.parse(input)"],
    ["pagarNoLocal", "PagarNoLocalInput.parse(input)"],
    // 0030 — cancelamento por token com o valor confirmado (só comparado pelo servidor)
    ["cancelarReservaPorToken", "CancelarReservaPorTokenInput.parse(input)"]
  ])("`%s` envia `%s` — o schema certo para a rota certa", (funcao, corpo) => {
    const achada = todas.find(({ antes }) => funcaoDe(antes) === funcao);
    expect(achada?.corpo).toBe(corpo);
  });
});

describe("G3 — segmentos de path variáveis são escapados", () => {
  it("não existe `${token}` nem `${reservaId}` cru num template", () => {
    const culpados = CAMADA_API.filter(({ conteudo }) =>
      /\$\{\s*(token|reservaId)\s*\}/.test(conteudo)
    ).map(({ caminho }) => curto(caminho));
    expect(
      culpados,
      "O `token` vem da URL: sem `encodeURIComponent`, um `..%5C` ou `%252e` troca a rota pedida (A2)."
    ).toEqual([]);
  });
});

describe("G4 — a resposta do pagamento passa pelo contrato (0029)", () => {
  /** O corpo de `export async function <nome>` até a próxima função exportada. */
  function corpoDe(nome: string): string {
    const fonte = CAMADA_API.map(({ conteudo }) => conteudo).join("\n");
    const inicio = fonte.indexOf(`export async function ${nome}`);
    const resto = fonte.slice(inicio);
    const fim = resto.indexOf("\nexport ", 1);
    return inicio === -1 ? "" : fim === -1 ? resto : resto.slice(0, fim);
  }

  // A URL vai para `window.location.assign`: sem o parse, qualquer URL que a api (ou quem se passar por
  // ela) devolvesse viraria um redirecionamento aberto. A situação decide a tela (e carrega o token).
  it.each([
    ["iniciarPagamento", "PagamentoIniciado.parse(data)"],
    ["consultarSituacaoPagamento", "SituacaoPagamento.parse(data)"]
  ])("`%s` devolve `%s`", (funcao, parse) => {
    expect(corpoDe(funcao)).toContain(`return ${parse}`);
  });

  it("o id da reserva é conferido como uuid antes de virar path", () => {
    for (const funcao of ["iniciarPagamento", "consultarSituacaoPagamento", "pagarNoLocal"]) {
      expect(corpoDe(funcao)).toMatch(/ReservaIdParam\.parse\(reservaId\)/);
    }
  });

  it("o redirecionamento para o pagamento só acontece com a URL parseada da camada de API", () => {
    const quem = TODOS.filter(({ conteudo }) => /location\.(assign|replace)\s*\(|location\.href\s*=/.test(conteudo))
      .map(({ caminho }) => curto(caminho))
      .sort();
    expect(quem).toEqual(["pages/AgendarPage.tsx", "pages/RetornoPagamentoPage.tsx"]);
    for (const { caminho, conteudo } of TODOS) {
      if (!quem.includes(curto(caminho))) continue;
      // Só `window.location.assign(<algo>.url)` — o `url` do `PagamentoIniciado`.
      const chamadas = [...conteudo.matchAll(/location\.assign\s*\(\s*([^)]*)\)/g)].map((m) => m[1]!.trim());
      expect(chamadas.length).toBeGreaterThan(0);
      for (const arg of chamadas) expect(arg).toMatch(/^\w+\.url$/);
    }
  });
});

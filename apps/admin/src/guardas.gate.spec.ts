import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { ROTAS_ADMIN, TOTAL_ROTAS_ADMIN } from "./lib/rotasAdmin.js";

/**
 * TESTE ESTRUTURAL do `apps/admin` — no padrão dos `*.gate.spec.ts` da api
 * (`core/admin/routes.gate.spec.ts`, `modules/agendamento/publicRoutes.gate.spec.ts`).
 *
 * Ele não exercita comportamento: lê o **próprio código-fonte** e afirma duas coisas que
 * nenhum teste de unidade alcança.
 *
 * ## 1. A sessão nunca é persistida (decisão D1 da 0008)
 *
 * O token do admin é um bearer **em memória**. `localStorage` é legível por qualquer script
 * daquela origem, e a origem é a única barreira que sobrou depois que se escolheu bearer em vez
 * de cookie. Recarregar deslogar é o preço, e é o preço certo.
 *
 * ## 2. A tela não alarga a exceção à invariante 1
 *
 * A área administrativa é a única superfície do Aurea que cruza tenants de propósito, e a
 * exceção é uma **lista fechada**. Do lado da api isso é travado pelo `routes.gate.spec.ts`,
 * que lê o stack real do router. Do lado do front não há stack para ler — então a trava é sobre
 * o texto, pelos **dois** lados (ver o `it` correspondente).
 */

const __dirname = dirname(fileURLToPath(import.meta.url));
const RAIZ_SRC = __dirname;
const RAIZ_LIB_API = join(__dirname, "lib", "api");
const ARQUIVO_ROTAS = join(__dirname, "lib", "rotasAdmin.ts");

/**
 * Remove comentários antes de casar.
 *
 * ⚠️ **Sem isto o teste falha no texto que o justifica**: o `SessaoAdminContext` tem, por
 * exigência da spec, um comentário que **menciona `localStorage`** para explicar por que ele
 * não está ali. Mesma razão pela qual `routes.gate.spec.ts:78` tem esta função.
 */
function semComentarios(fonte: string): string {
  return fonte.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
}

/**
 * Todos os fontes de uma raiz.
 *
 * ⚠️ **Lê `.ts` E `.tsx`, e a segunda extensão é o ponto.** O modelo da casa filtra
 * `.endsWith(".ts")` (`routes.gate.spec.ts:89`), porque na api não existe TSX. Aqui, quase
 * tudo é `.tsx` — inclusive o `SessaoAdminContext.tsx`, que é **o arquivo exato** que a
 * decisão D1 existe para proteger. Copiar o filtro daria um guarda que passa verde com um
 * `localStorage.setItem` dentro dele, e um guarda que passa quando a invariante é violada é
 * pior que nenhum: ele compra confiança.
 */
function fontes(raiz: string): Array<{ caminho: string; conteudo: string }> {
  const saida: Array<{ caminho: string; conteudo: string }> = [];
  for (const entrada of readdirSync(raiz, { withFileTypes: true })) {
    const caminho = join(raiz, entrada.name);
    if (entrada.isDirectory()) {
      if (entrada.name === "node_modules" || entrada.name === "dist") continue;
      saida.push(...fontes(caminho));
    } else if (
      (entrada.name.endsWith(".ts") || entrada.name.endsWith(".tsx")) &&
      !entrada.name.includes(".spec.")
    ) {
      saida.push({ caminho, conteudo: semComentarios(readFileSync(caminho, "utf8")) });
    }
  }
  return saida;
}

const curto = (caminho: string) => relative(RAIZ_SRC, caminho).replace(/\\/g, "/");

describe("guardas estruturais do apps/admin", () => {
  describe("a sessão nunca é persistida (D1)", () => {
    const PROIBIDOS = ["localStorage", "sessionStorage", "document.cookie"];

    it.each(PROIBIDOS)("`%s` não aparece em lugar nenhum de src/", (proibido) => {
      const culpados = fontes(RAIZ_SRC)
        .filter(({ conteudo }) => conteudo.includes(proibido))
        .map(({ caminho }) => curto(caminho));

      expect(
        culpados,
        `${proibido} em ${culpados.join(", ")} — a sessão do admin é um bearer em memória ` +
          `(decisão D1, ver spec.md §Decisões herdadas). Persistir desfaz a decisão inteira: ` +
          `storage é legível por qualquer script da origem, e a origem é a única barreira que ` +
          `sobrou depois de trocar cookie por bearer.`
      ).toEqual([]);
    });

    it("o varredor enxerga `.tsx` — senão ele não guarda nada do que importa", () => {
      // Meta-asserção: quase todo o app é TSX. Um varredor que só lê `.ts` daria verde
      // sobre `contexts/SessaoAdminContext.tsx`, o arquivo que a D1 protege.
      const tsx = fontes(RAIZ_SRC).filter(({ caminho }) => caminho.endsWith(".tsx"));
      expect(tsx.length).toBeGreaterThan(0);
    });

    it("o varredor ignora comentários — senão falha no texto que o justifica", () => {
      expect(semComentarios("// usa localStorage\nconst a = 1;")).not.toContain("localStorage");
      expect(semComentarios("/* nada de localStorage */\nconst a = 1;")).not.toContain(
        "localStorage"
      );
      // E não pode ser cego demais: código real continua sendo visto.
      expect(semComentarios("localStorage.setItem('x', y);")).toContain("localStorage");
    });
  });

  describe("a tela conhece exatamente as 16 rotas da área administrativa", () => {
    it("a allowlist tem 16 entradas, e acrescentar uma quebra esta suíte", () => {
      // ⚠️ É para quebrar. Rota nova na superfície que cruza tenants de propósito é decisão de
      // spec, não de tela. Ver `packages/contracts/src/core/admin.ts:15` e o
      // `core/admin/routes.gate.spec.ts` da api, que trava o mesmo número do outro lado.
      expect(Object.keys(ROTAS_ADMIN)).toHaveLength(TOTAL_ROTAS_ADMIN);
    });

    it("as 16 são exatamente estas", () => {
      expect(Object.keys(ROTAS_ADMIN).sort()).toEqual(
        [
          "login",
          "loginTotp",
          "totpAtivar",
          "loginRecuperacao",
          "tenants",
          "tenant",
          "resumo",
          "auditoria",
          "suspender",
          "reativar",
          "ressincronizar",
          // core/0044 — gestão das contas de super-admin
          "admins",
          "criarAdmin",
          "redefinirSenhaAdmin",
          "desativarAdmin",
          "reativarAdmin"
        ].sort()
      );
    });

    it("nenhum caminho `/admin/...` literal existe fora de `lib/rotasAdmin.ts`", () => {
      const culpados = fontes(RAIZ_SRC)
        .filter(({ caminho }) => caminho !== ARQUIVO_ROTAS)
        .filter(({ conteudo }) => /["'`]\/admin\//.test(conteudo))
        .map(({ caminho }) => curto(caminho));

      expect(
        culpados,
        `caminho /admin/ literal em ${culpados.join(", ")} — toda rota sai de lib/rotasAdmin.ts.`
      ).toEqual([]);
    });

    it("⚠️ e todo call-site do cliente usa um identificador de `ROTAS_ADMIN`", () => {
      // A metade que fecha a fuga por concatenação. Sem esta asserção,
      // `api.get("/admin" + caminho)` não casa o padrão do `it` anterior e passa batido —
      // e o teste do outro lado (o da api) não tem como ver o front. Achado A3 do
      // invariantes-guard.
      const chamadas = /\bapi\.(get|post|put|patch|delete)\s*\(\s*([^,)]+)/g;
      const culpados: string[] = [];

      for (const { caminho, conteudo } of fontes(RAIZ_LIB_API)) {
        for (const [, verbo, primeiroArg] of conteudo.matchAll(chamadas)) {
          const arg = (primeiroArg ?? "").trim();
          if (!arg.startsWith("ROTAS_ADMIN.")) {
            culpados.push(`${curto(caminho)}: api.${verbo}(${arg}`);
          }
        }
      }

      expect(
        culpados,
        `call-site sem ROTAS_ADMIN em ${culpados.join(" | ")} — o primeiro argumento tem que ` +
          `ser um identificador da allowlist, nunca um literal nem uma expressão montada.`
      ).toEqual([]);
    });

    it("e há call-site de verdade sendo inspecionado (a asserção acima não é vácua)", () => {
      const total = fontes(RAIZ_LIB_API).reduce(
        (n, { conteudo }) => n + [...conteudo.matchAll(/\bapi\.(get|post|put|patch|delete)\s*\(/g)].length,
        0
      );
      expect(total).toBe(TOTAL_ROTAS_ADMIN);
    });
  });

  describe("o app nunca manda cookie", () => {
    it("`withCredentials: false` no cliente, e nenhum `credentials: \"include\"`", () => {
      const cliente = semComentarios(readFileSync(join(RAIZ_SRC, "lib", "api.ts"), "utf8"));
      expect(cliente).toContain("withCredentials: false");

      // ⚠️ Desde a core/0022 a api não dá credenciais a esta origem — mas uma requisição simples
      // com `credentials: "include"` daqui ainda SAIRIA com a sessão do LOJISTA (o navegador só
      // bloqueia a leitura). Defesa em profundidade: ver a regra 2 do CLAUDE.md.
      const culpados = fontes(RAIZ_SRC)
        .filter(({ conteudo }) => /credentials:\s*["']include["']/.test(conteudo))
        .map(({ caminho }) => curto(caminho));
      expect(culpados).toEqual([]);
    });
  });

  /**
   * core/0049 — duas regras do `CLAUDE.md` do admin que, até aqui, só existiam no texto.
   *
   * ⚠️ Endurecidas pelo invariantes-guard: casar só `setProperty("--cor-primaria` daria uma guarda vazia na prática.
   * O jeito real de tingir a página é `varsDaRampa(cor)` com o nome da variável dinâmico (`TemaTenant.tsx` do agendar),
   * e o jeito mais simples é um `:root { … }` no CSS. Por isso a guarda casa o TOKEN em qualquer lugar do código (o
   * admin não tem uso legítimo nem para ler essas variáveis), varre também `.css`, e prova com casos-controle que acusa
   * cada forma.
   */
  describe("o app nunca tinge a rampa (CR4) nem usa o BottomSheet (N4)", () => {
    const RAMPA = /--cor-primaria|--cor-texto-primaria|\bvarsDaRampa\b|\bVARS_RAMPA\b|\bderivarRampa\b/;
    const FOLHA = /\bBottomSheet\b|\bLIMITE_ARRASTO\b/;

    /** Os `.css` de `src/`, sem comentários de bloco (CSS não tem `//`). */
    function folhasDeEstilo(raiz: string): Array<{ caminho: string; conteudo: string }> {
      const saida: Array<{ caminho: string; conteudo: string }> = [];
      for (const entrada of readdirSync(raiz, { withFileTypes: true })) {
        const caminho = join(raiz, entrada.name);
        if (entrada.isDirectory()) {
          if (entrada.name === "node_modules" || entrada.name === "dist") continue;
          saida.push(...folhasDeEstilo(caminho));
        } else if (entrada.name.endsWith(".css")) {
          saida.push({ caminho, conteudo: readFileSync(caminho, "utf8").replace(/\/\*[\s\S]*?\*\//g, "") });
        }
      }
      return saida;
    }

    it("nenhum código de src/ (ts, tsx e css) toca as variáveis da rampa", () => {
      const culpados = [...fontes(RAIZ_SRC), ...folhasDeEstilo(RAIZ_SRC)]
        .filter(({ conteudo }) => RAMPA.test(conteudo))
        .map(({ caminho }) => curto(caminho));
      expect(
        culpados,
        `${culpados.join(", ")}: o admin não tem tenant, então não tem cor de tenant (CR4). A rampa cai no fallback ` +
          `Aurea do preset; as classes \`primaria-*\` continuam valendo, as variáveis não se setam aqui.`
      ).toEqual([]);
    });

    it("nenhum código de src/ usa o BottomSheet", () => {
      const culpados = fontes(RAIZ_SRC)
        .filter(({ conteudo }) => FOLHA.test(conteudo))
        .map(({ caminho }) => curto(caminho));
      expect(
        culpados,
        `${culpados.join(", ")}: o admin é desktop-first (N4) e o BottomSheet é mobile por construção. Use o Dialogo.`
      ).toEqual([]);
    });

    it("o varredor de CSS existe e lê o index.css — senão a guarda da rampa não vê o lugar mais provável", () => {
      expect(folhasDeEstilo(RAIZ_SRC).map(({ caminho }) => curto(caminho))).toContain("index.css");
    });

    it("casos-controle: o detector acusa cada forma de tingir a rampa", () => {
      const amostras = [
        'root.style.setProperty("--cor-primaria-500", cor);',
        "root.style.setProperty('--cor-primaria-500', cor);",
        "root.style.setProperty(`--cor-primaria-${n}`, cor);",
        'const estilo = { ["--cor-primaria-500"]: cor };',
        ":root { --cor-primaria-500: red; }",
        "Object.entries(varsDaRampa(cor)).forEach(([nome, valor]) => root.style.setProperty(nome, valor));",
        "for (const nome of VARS_RAMPA) aplicar(nome);",
        "const rampa = derivarRampa(cor);",
        'root.style.setProperty("--cor-texto-primaria-600", texto);'
      ];
      for (const amostra of amostras) expect(RAMPA.test(semComentarios(amostra)), amostra).toBe(true);
      // E não acusa o comentário que explica a regra.
      expect(RAMPA.test(semComentarios("// nunca setar --cor-primaria-* aqui\nconst a = 1;"))).toBe(false);
      expect(RAMPA.test(semComentarios("/* varsDaRampa fica no agendar */\nconst a = 1;"))).toBe(false);
    });

    it("casos-controle: o detector acusa cada forma de usar o BottomSheet", () => {
      const amostras = [
        'import { BottomSheet } from "@aurea/ui";',
        'import {\n  Button,\n  BottomSheet\n} from "@aurea/ui";',
        "<UI.BottomSheet aberto />",
        "if (dy > LIMITE_ARRASTO) fechar();"
      ];
      for (const amostra of amostras) expect(FOLHA.test(semComentarios(amostra)), amostra).toBe(true);
      expect(FOLHA.test(semComentarios("// o BottomSheet não serve aqui\nconst a = 1;"))).toBe(false);
    });
  });
});

import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * Guardas estruturais de acabamento visual (core/0042).
 *
 * Duas falhas que não aparecem em typecheck nem em teste de tela, e por isso voltavam por cópia:
 * - **#63** — a alça nativa do `<textarea>` arrasta o rodapé de sheets e cartões para fora da janela.
 *   Todo `<textarea>` do painel e do `@aurea/ui` leva `resize-none`.
 * - **#76** — a rampa `primaria-*` só tem os shades do preset (`packages/config/tailwind/preset.js`). Uma classe com
 *   shade que não existe (`border-primaria-200`, `text-primaria-900`) não gera regra CSS nenhuma: a borda cai no cinza
 *   e o texto herda a cor do pai, em silêncio. Os shades válidos são lidos do próprio preset, para o gate acompanhar se
 *   a rampa crescer.
 */
const RAIZ_SRC = dirname(fileURLToPath(import.meta.url));
const RAIZ_MONOREPO = join(RAIZ_SRC, "..", "..", "..");

function semComentarios(fonte: string): string {
  return fonte.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
}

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

const curto = (caminho: string) => relative(RAIZ_MONOREPO, caminho).split("\\").join("/");

/**
 * As tags de abertura `<textarea …>` de um fonte. O fim da tag é o primeiro `>` FORA de chaves e de aspas —
 * `onChange={(e) => …}` tem um `>` que não fecha nada (M1 da crítica).
 */
export function tagsTextarea(fonte: string): string[] {
  const tags: string[] = [];
  let i = fonte.indexOf("<textarea");
  while (i !== -1) {
    let profundidade = 0;
    let aspas: string | null = null;
    let j = i + "<textarea".length;
    for (; j < fonte.length; j += 1) {
      const c = fonte[j];
      if (aspas) {
        if (c === aspas) aspas = null;
      } else if (c === "{") profundidade += 1;
      else if (c === "}") profundidade -= 1;
      else if (profundidade === 0 && (c === '"' || c === "'")) aspas = c;
      else if (profundidade === 0 && c === ">") break;
    }
    tags.push(fonte.slice(i, j + 1));
    i = fonte.indexOf("<textarea", j);
  }
  return tags;
}

describe("textarea sem alça de redimensionar (#63)", () => {
  it("o leitor de tags acha o fim certo, mesmo com `=>` antes do className", () => {
    const fonte = `<textarea\n value={v}\n onChange={(e) => set(e.target.value)}\n className="a resize-none" />`;
    expect(tagsTextarea(fonte)).toHaveLength(1);
    expect(tagsTextarea(fonte)[0]).toContain("resize-none");
    expect(tagsTextarea(`<textarea onChange={(e) => x} className="a" />`)[0]).not.toContain("resize-none");
  });

  it("todo `<textarea>` do painel e do @aurea/ui leva `resize-none`", () => {
    const raizes = [RAIZ_SRC, join(RAIZ_MONOREPO, "packages", "ui", "src")];
    const culpados = raizes
      .flatMap(fontes)
      .flatMap(({ caminho, conteudo }) =>
        tagsTextarea(conteudo)
          .filter((tag) => !/\bresize-none\b/.test(tag))
          .map(() => curto(caminho))
      );
    expect(culpados).toEqual([]);
  });
});

/** Os shades da rampa `primaria` declarados no preset do Tailwind. */
function shadesDoPreset(): Set<string> {
  const preset = readFileSync(join(RAIZ_MONOREPO, "packages", "config", "tailwind", "preset.js"), "utf8");
  const bloco = /\bprimaria:\s*\{([^}]*)\}/.exec(preset)?.[1] ?? "";
  return new Set([...bloco.matchAll(/(\d+)\s*:/g)].map((m) => m[1]!));
}

describe("só shades que existem na rampa primaria (#76)", () => {
  it("o preset declara a rampa completa (50–950, core/0047)", () => {
    expect([...shadesDoPreset()].sort((a, b) => Number(a) - Number(b))).toEqual([
      "50", "100", "200", "300", "400", "500", "600", "700", "800", "900", "950"
    ]);
  });

  it("nenhum app nem o @aurea/ui usa shade inexistente", () => {
    const validos = shadesDoPreset();
    const raizes = [
      RAIZ_SRC,
      join(RAIZ_MONOREPO, "apps", "agendar", "src"),
      join(RAIZ_MONOREPO, "apps", "admin", "src"),
      join(RAIZ_MONOREPO, "packages", "ui", "src")
    ];
    const culpados = raizes.flatMap(fontes).flatMap(({ caminho, conteudo }) =>
      [...conteudo.matchAll(/\bprimaria-(\d+)\b/g)]
        .filter((m) => !validos.has(m[1]!))
        .map((m) => `${curto(caminho)}: primaria-${m[1]}`)
    );
    expect(culpados).toEqual([]);
  });
});

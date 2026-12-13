import type { CSSProperties } from "react";

/**
 * Cor tingida pela cor principal do tenant. Usa `color-mix` sobre a CSS var
 * `--cor-primaria-<nivel>` — então acompanha a cor do tenant e cai no aurea (indigo)
 * quando a var não está setada. `pct` é a intensidade do tom sobre transparente.
 */
function tinta(nivel: 200 | 300 | 400 | 500, pct: number): string {
  const fallback = { 200: "#c7d2fe", 300: "#a5b4fc", 400: "#818cf8", 500: "#6366f1" }[nivel];
  return `color-mix(in srgb, var(--cor-primaria-${nivel}, ${fallback}) ${pct}%, transparent)`;
}

/** A base de todos os fundos: um cinza quase branco com um sussurro da cor do tenant. */
const BASE = "color-mix(in srgb, var(--cor-primaria-500, #6366f1) 3%, #f7f7f9)";

/**
 * Textura de grão da Malha (core/0048): ruído fractal em tons de cinza com alfa baixo, num SVG pequeno que repete.
 * Constante do código (nenhum valor da api entra aqui) e servido como `data:` — sem requisição a terceiros. Aspas
 * simples dentro do SVG e `encodeURIComponent` no todo: um `#` ou uma aspa dupla crua dentro do `url("…")` faria o
 * navegador descartar a declaração INTEIRA de `backgroundImage`, em silêncio.
 */
const SVG_GRAO =
  "<svg xmlns='http://www.w3.org/2000/svg' width='160' height='160'>" +
  "<filter id='g'><feTurbulence type='fractalNoise' baseFrequency='.85' numOctaves='3' stitchTiles='stitch'/>" +
  "<feColorMatrix values='0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 .07 0'/></filter>" +
  "<rect width='100%' height='100%' filter='url(#g)'/></svg>";
const GRAO = `url("data:image/svg+xml,${encodeURIComponent(SVG_GRAO)}")`;

/** Altura da faixa da Capa, em px (core/0048). O cabeçalho do fluxo, sobre ela, cabe nesse espaço. */
export const ALTURA_CAPA = 196;

/**
 * A chave é a da Capa? (core/0048). Só a comparação com o literal — nenhum valor recebido chega ao CSS. A Capa usa a
 * chave `ondas` do contrato (as chaves não mudaram; só o desenho e o nome na tela).
 */
export function fundoEhCapa(preset: unknown): boolean {
  return preset === "ondas";
}

/**
 * Padrão de fundo da tela pública (white-label, 0008; redesenhado na core/0047 e de novo na core/0048), por preset.
 * Só gradientes CSS, tingidos pela cor do tenant, e **ancorados no topo com tamanho fixo em px**: a decoração vive
 * atrás do cabeçalho e se dissolve na base — não estica com a altura da página nem compete com os cartões, onde fica o
 * texto. Nenhuma coordenada vertical em %. Nada anima e nada usa `background-attachment: fixed` (engasga no iOS).
 *
 * As chaves continuam as do contrato (`IconePreset`); os nomes na tela do painel mudaram na core/0048:
 * - `bolhas` ⇒ **Malha com grão**: três tons da rampa misturados no topo e um grão bem fraco por cima;
 * - `grade` ⇒ **Arcos**: círculos concêntricos de traço fino saindo de fora do canto de cima à direita;
 * - `ondas` ⇒ **Capa**: uma faixa sólida no 600 da cor da loja. Sólida e no 600 de propósito: o texto sobre ela usa a
 *   cor calculada para o 600 (`--cor-texto-primaria-600`), AA para qualquer cor. Sem `color-mix` (se o navegador não o
 *   tiver, só a base cai — a faixa atrás do texto claro continua). `semCapa` (as páginas que põem texto direto sobre o
 *   fundo) troca a faixa pela base lisa.
 * - qualquer outra chave (inclusive `aurea`, o Limpo) ⇒ `{}`.
 */
export function fundoPreset(preset: string, opcoes: { semCapa?: boolean } = {}): CSSProperties {
  switch (preset) {
    case "bolhas":
      return {
        backgroundColor: BASE,
        backgroundImage: [
          GRAO,
          `linear-gradient(to bottom, transparent 0, transparent 220px, ${BASE} 470px)`,
          `radial-gradient(380px 320px at 0px 0px, ${tinta(400, 60)}, transparent 70%)`,
          `radial-gradient(360px 340px at 100% 40px, ${tinta(300, 70)}, transparent 70%)`,
          `radial-gradient(320px 260px at 55% 200px, ${tinta(200, 85)}, transparent 70%)`
        ].join(", "),
        backgroundRepeat: "repeat, no-repeat, no-repeat, no-repeat, no-repeat",
        backgroundSize: "160px 160px, 100% 100%, 100% 100%, 100% 100%, 100% 100%"
      };
    case "grade":
      return {
        backgroundColor: BASE,
        backgroundImage: [
          `linear-gradient(to bottom, transparent 0, transparent 150px, ${BASE} 460px)`,
          `repeating-radial-gradient(circle at calc(100% + 30px) -30px, transparent 0, transparent 26px, ${tinta(400, 34)} 26px, ${tinta(400, 34)} 28px)`,
          `radial-gradient(340px 300px at 100% 0px, ${tinta(200, 55)}, transparent 70%)`
        ].join(", "),
        backgroundRepeat: "no-repeat"
      };
    case "ondas":
      if (opcoes.semCapa) return { backgroundColor: BASE };
      return {
        backgroundColor: BASE,
        backgroundImage: "linear-gradient(var(--cor-primaria-600, #4f46e5), var(--cor-primaria-600, #4f46e5))",
        backgroundSize: `100% ${ALTURA_CAPA}px`,
        backgroundRepeat: "no-repeat"
      };
    default:
      // "aurea" (ou desconhecido) = limpo: a base sem decoração.
      return {};
  }
}

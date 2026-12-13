/**
 * Derivação da rampa de cor principal (white-label, 0008 → 0003). A partir de UMA cor-base
 * (o shade 500 escolhido pelo tenant) gera os shades que o token `primaria` consome, por
 * deslocamento de luminosidade no espaço HSL, MAIS as duas cores de texto que sobrevivem
 * por cima dela. `varsDaRampa` entrega tudo pronto como CSS vars; painel e agendar só setam.
 *
 * O formato da cor, o padrão da casa e a matemática de contraste vêm de `@aurea/contracts`
 * (fonte única — item #23): aqui fica só o que é design system, isto é, a rampa em si.
 *
 * Contraste é requisito, não enfeite: a cor é escolhida pelo lojista e pode ser qualquer
 * hex. Um amarelo com texto branco dá 1.40:1 (o mínimo AA é 4.5:1). Por isso o texto é
 * ESCOLHIDO por contraste (`corTextoSobre`) e o shade 600 é ESCURECIDO até ser legível
 * como texto (`c600Legivel`).
 */
import {
  CorHex,
  COR_PRIMARIA_MONOCROMATICA,
  COR_PRIMARIA_PADRAO,
  contrasteEntre,
  corTextoSobre,
  ehBrancoNeutro
} from "@aurea/contracts";

// A regra do branco mora no contracts desde a agendamento/0031 (o e-mail da api usa a mesma).
// Reexportada para quem já importava daqui.
export { ehBrancoNeutro };

export interface RampaCor {
  c50: string;
  c100: string;
  /** core/0047: entre o 100 e o 400 (bordas e fundos sutis). */
  c200: string;
  c300: string;
  c400: string;
  c500: string;
  c600: string;
  /** core/0047: do 600 legível para o escuro (texto forte, fundos escuros). */
  c700: string;
  c800: string;
  c900: string;
  c950: string;
  /** Cor de texto legível sobre o `c500` (fundo em repouso). */
  textoSobre500: string;
  /** Cor de texto legível sobre o `c600` (fundo em hover) — pode diferir da do 500. */
  textoSobre600: string;
}

/** Mínimo do nível AA da WCAG para texto normal. */
const CONTRASTE_MINIMO_AA = 4.5;

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function hexParaRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgbParaHex(r: number, g: number, b: number): string {
  const p = (v: number) =>
    Math.round(clamp(v, 0, 255)).toString(16).padStart(2, "0");
  return `#${p(r)}${p(g)}${p(b)}`;
}

function rgbParaHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;
  const d = max - min;
  if (d !== 0) {
    s = d / (1 - Math.abs(2 * l - 1));
    switch (max) {
      case rn:
        h = ((gn - bn) / d) % 6;
        break;
      case gn:
        h = (bn - rn) / d + 2;
        break;
      default:
        h = (rn - gn) / d + 4;
    }
    h *= 60;
    if (h < 0) h += 360;
  }
  return [h, s, l];
}

function hslParaRgb(h: number, s: number, l: number): [number, number, number] {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  let r = 0;
  let g = 0;
  let b = 0;
  if (h < 60) [r, g, b] = [c, x, 0];
  else if (h < 120) [r, g, b] = [x, c, 0];
  else if (h < 180) [r, g, b] = [0, c, x];
  else if (h < 240) [r, g, b] = [0, x, c];
  else if (h < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  return [(r + m) * 255, (g + m) * 255, (b + m) * 255];
}

/** Recolore o hex base com uma luminosidade-alvo (e fator de saturação opcional). */
function comLuminosidade(hex: string, lAlvo: number, sFator = 1): string {
  const [h, s] = rgbParaHsl(...hexParaRgb(hex));
  const [r, g, b] = hslParaRgb(h, clamp(s * sFator, 0, 1), clamp(lAlvo, 0, 1));
  return rgbParaHex(r, g, b);
}

/**
 * Escurece o shade 600 até ele ser LEGÍVEL como texto (0003). O clamp antigo era em
 * luminosidade HSL (`L <= 0.42`), que não é luminância percebida: um `#FFD700` parava em
 * `#D1B000`, que dá 2.12:1 sobre branco — texto ilegível nas variantes `outline`/`ghost`
 * e em todo `text-primaria-600`.
 *
 * A referência é o `c100`, e não o branco, porque é o fundo MAIS ESCURO sobre o qual o 600
 * é desenhado (`bg-primaria-100` em GuiaAgendamento, `bg-primaria-50` na grade de horários,
 * branco no resto). Passar no `c100` implica passar nos outros dois — uma condição cobre os
 * três. Medir só contra o branco deixaria o `#FFD700` em 4.11:1 sobre o tint.
 *
 * Cores que já passam (o padrão aurea, qualquer cor escura) saem INALTERADAS: a busca só
 * roda quando o valor de sempre reprova.
 */
function c600Legivel(base: string, lBase: number, tint: string): string {
  const lInicial = Math.min(clamp(lBase - 0.09, 0, 1), 0.42);
  const inicial = comLuminosidade(base, lInicial);
  if (contrasteEntre(inicial, tint) >= CONTRASTE_MINIMO_AA) return inicial;

  // Busca binária pela luminosidade MAIS ALTA que ainda passa em AA — escurecer só o
  // necessário preserva ao máximo a cor da marca. Contraste cresce monotonicamente
  // conforme L cai (o tint é sempre claro), então a bissecção é válida.
  let passa = 0;
  let reprova = lInicial;
  for (let i = 0; i < 24; i += 1) {
    const meio = (passa + reprova) / 2;
    if (contrasteEntre(comLuminosidade(base, meio), tint) >= CONTRASTE_MINIMO_AA) passa = meio;
    else reprova = meio;
  }
  return comLuminosidade(base, passa);
}

/**
 * Rampa do BRANCO (core/0015): monocromática, "estilo iPhone" — preenchimento, contorno e
 * texto pretos. São constantes, nunca derivadas da entrada.
 *
 * ⚠️ É a ÚNICA exceção a `c500 = base`. O branco como preenchimento é justamente o defeito:
 * botão branco sobre página branca, contorno branco invisível e, no 600, um cinza (o branco não
 * tem matiz para o `c600Legivel` preservar — ele só escurece até passar em AA).
 *
 * O 400 é tão escuro quanto o 600 de propósito: ele pinta as bordas de horário disponível e de
 * plano em destaque, e um `#404040` lia como cinza nelas (achado 6 da crítica).
 */
const RAMPA_BRANCO = {
  c500: COR_PRIMARIA_MONOCROMATICA,
  c600: "#1F1F1F",
  c400: "#1F1F1F",
  c100: "#E5E5E5",
  c50: "#F5F5F5",
  // core/0047: os tons novos, também constantes. 700–950 são PRETOS: o 500 do branco já é `#000000`, e um cinza
  // ali seria mais claro que ele.
  c200: "#D4D4D4",
  c300: "#A3A3A3",
  c700: "#000000",
  c800: "#000000",
  c900: "#000000",
  c950: "#000000"
} as const;

/** Luminosidade HSL de um hex (0–1). */
function luminosidade(hex: string): number {
  return rgbParaHsl(...hexParaRgb(hex))[2];
}

/**
 * Os tons da rampa que a core/0047 acrescentou. 200 e 300 INTERPOLAM a luminosidade entre o 100 e o 400 já calculados
 * (1/3 e 2/3 do caminho): alvos fixos ficariam mais claros que o 400 numa base clara. 700–950 escurecem a partir do 600
 * LEGÍVEL (que já passou em AA), multiplicando a luminosidade dele — numa base quase preta, colapsam no preto.
 */
function tonsNovos(
  base: string,
  c100: string,
  c400: string,
  c600: string
): Pick<RampaCor, "c200" | "c300" | "c700" | "c800" | "c900" | "c950"> {
  const l100 = luminosidade(c100);
  const l400 = luminosidade(c400);
  const l600 = luminosidade(c600);
  return {
    c200: comLuminosidade(base, l100 + (l400 - l100) / 3, 0.9),
    c300: comLuminosidade(base, l100 + ((l400 - l100) * 2) / 3, 0.95),
    c700: comLuminosidade(c600, l600 * 0.82),
    c800: comLuminosidade(c600, l600 * 0.66),
    c900: comLuminosidade(c600, l600 * 0.52),
    c950: comLuminosidade(c600, l600 * 0.38)
  };
}

/**
 * Deriva a rampa a partir da cor-base (shade 500). 600 escurece, 400 clareia, 50 é um
 * tint bem claro. Clamps garantem contraste mesmo para cores muito claras/escuras.
 *
 * Defensiva: cor inválida vira o padrão aurea. Isto é barreira de segurança, não conveniência
 * — o que sai daqui é escrito em `document.documentElement.style` pelas apps, e a validação
 * estrita de `CorHex` é o que impede CSS arbitrário de chegar lá (invariante 3).
 */
export function derivarRampa(corBase: string): RampaCor {
  const analise = CorHex.safeParse(corBase);
  const base = analise.success ? analise.data.toUpperCase() : COR_PRIMARIA_PADRAO;
  // Branco ⇒ tema monocromático (core/0015). Depois da validação: `base` já é `#RRGGBB`.
  if (ehBrancoNeutro(base)) {
    return {
      ...RAMPA_BRANCO,
      textoSobre500: corTextoSobre(RAMPA_BRANCO.c500),
      textoSobre600: corTextoSobre(RAMPA_BRANCO.c600)
    };
  }
  const [, , l] = rgbParaHsl(...hexParaRgb(base));
  // 100: tint claro (fundos de destaque, ex.: badge/etapa). Vem ANTES do 600, que o usa
  // como referência de contraste.
  const c100 = comLuminosidade(base, 0.9, 0.9);
  const c600 = c600Legivel(base, l, c100);
  // 400: ~11% mais claro (nunca abaixo do próprio 500).
  const c400 = comLuminosidade(base, clamp(Math.max(l + 0.11, l), 0, 0.85));
  return {
    c500: base,
    c600,
    c400,
    c100,
    ...tonsNovos(base, c100, c400, c600),
    // 50: tint bem claro e menos saturado (fundo de hover suave).
    c50: comLuminosidade(base, 0.96, 0.9),
    // As duas cores de texto que sobrevivem por cima dos shades usados como FUNDO. São duas
    // porque podem divergir: num índigo as duas são brancas, num amarelo as duas são escuras,
    // e no meio do caminho o repouso e o hover pedem cores opostas.
    textoSobre500: corTextoSobre(base),
    textoSobre600: corTextoSobre(c600)
  };
}

/**
 * As CSS vars que a rampa ocupa. É a MESMA lista que `varsDaRampa` preenche — quem seta usa
 * o objeto, quem limpa usa esta lista, e as duas não têm como divergir. Antes da 0003 cada
 * app mantinha a sua cópia à mão, e uma delas já tinha esquecido `--cor-primaria-100`.
 */
export const VARS_RAMPA = [
  "--cor-primaria-50",
  "--cor-primaria-100",
  "--cor-primaria-200",
  "--cor-primaria-300",
  "--cor-primaria-400",
  "--cor-primaria-500",
  "--cor-primaria-600",
  "--cor-primaria-700",
  "--cor-primaria-800",
  "--cor-primaria-900",
  "--cor-primaria-950",
  "--cor-texto-primaria-500",
  "--cor-texto-primaria-600"
] as const;

/**
 * A rampa pronta para virar CSS: nome da var → valor. Serve tanto para `style.setProperty`
 * no root (painel e agendar, tema do tenant inteiro) quanto para o `style` de um container
 * (a prévia da personalização, que tematiza só um pedaço da tela).
 *
 * Todo valor devolvido é `#RRGGBB` por construção — ou a cor já validada por `CorHex`, ou
 * saída de `rgbParaHex`, ou uma das duas constantes de texto do contrato. Nada que venha da
 * API chega cru ao CSS.
 */
export function varsDaRampa(cor: string): Record<string, string> {
  const r = derivarRampa(cor);
  return {
    "--cor-primaria-50": r.c50,
    "--cor-primaria-100": r.c100,
    "--cor-primaria-200": r.c200,
    "--cor-primaria-300": r.c300,
    "--cor-primaria-400": r.c400,
    "--cor-primaria-500": r.c500,
    "--cor-primaria-600": r.c600,
    "--cor-primaria-700": r.c700,
    "--cor-primaria-800": r.c800,
    "--cor-primaria-900": r.c900,
    "--cor-primaria-950": r.c950,
    "--cor-texto-primaria-500": r.textoSobre500,
    "--cor-texto-primaria-600": r.textoSobre600
  };
}

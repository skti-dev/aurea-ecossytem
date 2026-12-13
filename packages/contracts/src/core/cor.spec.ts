import { describe, it, expect } from "vitest";
import {
  COR_PRIMARIA_PADRAO,
  COR_TEXTO_CLARO,
  COR_TEXTO_ESCURO,
  CorHex,
  COR_PRIMARIA_MONOCROMATICA,
  contrasteEntre,
  corTextoSobre,
  ehBrancoNeutro
} from "./cor.js";

/**
 * Contraste do texto sobre a cor do tenant (0015 → 0003). A garantia central: o texto
 * desenhado por cima da cor principal nunca é fixo. O branco é o padrão e só cede quando fica
 * genuinamente ilegível (abaixo de 3:1) — o caso que motivou o helper é a cor CLARA. Não é
 * "o maior contraste": isso trocaria o branco por preto em cima de vermelho, por uma margem
 * de 1.18× (ver o teste de regressão abaixo).
 */
describe("corTextoSobre (0015)", () => {
  it("cor padrão aurea (#6366F1) → texto claro (não-regressão do e-mail de hoje)", () => {
    // O template da 0006 usava `color:#fff` fixo sobre `#6366F1`; o helper precisa concordar,
    // senão todo tenant sem personalização veria uma mudança de cor de texto.
    expect(corTextoSobre(COR_PRIMARIA_PADRAO)).toBe(COR_TEXTO_CLARO);
  });

  it("cor CLARA (amarelo #FFD700) → texto escuro", () => {
    expect(corTextoSobre("#FFD700")).toBe(COR_TEXTO_ESCURO);
  });

  it("VERMELHO mantém texto branco (o branco só cede quando fica ilegível)", () => {
    // Regressão: a regra "maior contraste" trocava por 1.18x de margem e punha preto sobre
    // vermelho. O ponto de virada matemático (luminância ~0.19) cai justo no meio da faixa
    // dos vermelhos — `#FF0000` dá 4.00:1 com branco e 4.72:1 com escuro.
    for (const vermelho of ["#FF0000", "#EF4444", "#DC2626", "#B91C1C", "#E11D48"]) {
      expect(corTextoSobre(vermelho)).toBe(COR_TEXTO_CLARO);
    }
    // Rosa e roxo, mesma faixa, mesma resposta.
    expect(corTextoSobre("#EC4899")).toBe(COR_TEXTO_CLARO);
  });

  it("só troca quando o branco fica abaixo de 3:1", () => {
    // Fronteira: acima do piso o branco fica; abaixo dele, o escuro entra.
    expect(contrasteEntre("#EC4899", COR_TEXTO_CLARO)).toBeGreaterThan(3);
    expect(corTextoSobre("#EC4899")).toBe(COR_TEXTO_CLARO);
    expect(contrasteEntre("#F97316", COR_TEXTO_CLARO)).toBeLessThan(3);
    expect(corTextoSobre("#F97316")).toBe(COR_TEXTO_ESCURO);
  });

  it("branco puro → texto escuro; preto puro → texto claro", () => {
    expect(corTextoSobre("#FFFFFF")).toBe(COR_TEXTO_ESCURO);
    expect(corTextoSobre("#000000")).toBe(COR_TEXTO_CLARO);
  });

  it("aceita hex em minúsculas (CorHex permite a-f)", () => {
    expect(corTextoSobre("#6366f1")).toBe(COR_TEXTO_CLARO);
    expect(corTextoSobre("#ffd700")).toBe(COR_TEXTO_ESCURO);
  });

  it("respeita a LUMINÂNCIA, não o brilho ingênuo: verde claro e azul escuro divergem", () => {
    // O olho é ~7× mais sensível ao verde que ao azul. Uma média simples de RGB erraria aqui:
    // ambos têm a mesma soma de canais, mas contrastam de formas opostas.
    expect(corTextoSobre("#00FF00")).toBe(COR_TEXTO_ESCURO);
    expect(corTextoSobre("#0000FF")).toBe(COR_TEXTO_CLARO);
  });

  it("entrada INVÁLIDA cai no padrão aurea (defensivo — é superfície pública)", () => {
    // Não lança e não devolve `undefined`: quem chama sempre recebe uma cor usável.
    for (const lixo of ["red", "", "#GGGGGG", "#6366F", "6366F1", "javascript:alert(1)"]) {
      expect(corTextoSobre(lixo)).toBe(corTextoSobre(COR_PRIMARIA_PADRAO));
    }
  });

  it("devolve SEMPRE um dos dois tokens (nunca uma cor derivada)", () => {
    const amostras = ["#123456", "#ABCDEF", "#7F7F7F", "#808080", "#FF00FF"];
    for (const cor of amostras) {
      expect([COR_TEXTO_CLARO, COR_TEXTO_ESCURO]).toContain(corTextoSobre(cor));
    }
  });
});

/**
 * `CorHex` é a ÚLTIMA barreira antes de a cor do lojista virar CSS: o `@aurea/ui` escreve o
 * que sai daqui em `document.documentElement.style` (invariante 3 — superfície pública).
 * Estes casos existem para QUEBRAR se alguém afrouxar o regex.
 */
describe("CorHex — barreira anti-injeção (0003)", () => {
  const injecoes = [
    "#fff; background:url(//evil)",
    "#6366F1;}body{display:none",
    "var(--x)",
    "url(javascript:alert(1))",
    "expression(alert(1))",
    "#6366F1 ",
    " #6366F1",
    // Quebra de linha ao final: `$` do regex casaria com ela se não fosse o `\n` proibido
    // por padrão no zod — este caso trava justamente essa regressão.
    `#6366F1${String.fromCharCode(10)}`
  ];

  it("recusa CSS arbitrário disfarçado de cor", () => {
    for (const tentativa of injecoes) {
      expect(CorHex.safeParse(tentativa).success).toBe(false);
    }
  });

  it("recusa hex de 3 dígitos e nomes de cor (só `#RRGGBB` passa)", () => {
    for (const quase of ["#fff", "#FFF", "red", "rgb(255,0,0)", "#12345", "#1234567"]) {
      expect(CorHex.safeParse(quase).success).toBe(false);
    }
    expect(CorHex.safeParse("#FFD700").success).toBe(true);
    expect(CorHex.safeParse("#ffd700").success).toBe(true);
  });

  it("nenhuma injeção sobrevive ao `corTextoSobre` (vira o padrão aurea)", () => {
    for (const tentativa of injecoes) {
      expect(corTextoSobre(tentativa)).toBe(COR_TEXTO_CLARO);
    }
  });
});

/**
 * `contrasteEntre` (0003) — a razão WCAG que o `derivarRampa` de `@aurea/ui` usa para
 * escurecer o shade 600 até virar texto legível. Os números abaixo são os da tabela D6 do
 * plano da 0003: se a fórmula mudar, o plano deixa de valer e o teste avisa.
 */
describe("contrasteEntre (0003)", () => {
  it("extremos: branco/preto = 21:1 e cor consigo mesma = 1:1", () => {
    expect(contrasteEntre("#FFFFFF", "#000000")).toBeCloseTo(21, 2);
    expect(contrasteEntre("#6366F1", "#6366F1")).toBeCloseTo(1, 5);
  });

  it("é simétrica (a ordem dos argumentos não importa)", () => {
    expect(contrasteEntre("#FFD700", "#111111")).toBeCloseTo(
      contrasteEntre("#111111", "#FFD700"),
      6
    );
  });

  it("mede o shade 600 de HOJE contra o branco — o bug do #22 em números", () => {
    // Valores da tabela D6: só o padrão aurea passa em AA; as cores claras reprovam.
    expect(contrasteEntre("#1215C5", "#FFFFFF")).toBeCloseTo(10.83, 1); // base #6366F1
    expect(contrasteEntre("#D15905", "#FFFFFF")).toBeCloseTo(4.08, 1); // base #F97316
    expect(contrasteEntre("#1B9E4B", "#FFFFFF")).toBeCloseTo(3.48, 1); // base #22C55E
    expect(contrasteEntre("#D1B000", "#FFFFFF")).toBeCloseTo(2.12, 1); // base #FFD700
  });

  it("mede contra o TINT `c100`, que é o fundo mais exigente (ajuste A1 do critique)", () => {
    // `text-primaria-600` também é desenhado sobre `bg-primaria-100`
    // (GuiaAgendamento.tsx:94) — mais escuro que o branco, logo mais difícil.
    expect(contrasteEntre("#1215C5", "#D2D3F9")).toBeCloseTo(7.44, 1);
    expect(contrasteEntre("#1B9E4B", "#D5F6E1")).toBeCloseTo(3.0, 1);
    expect(contrasteEntre("#D1B000", "#FCF5CF")).toBeCloseTo(1.93, 1);
  });

  it("entrada inválida vira o padrão aurea (defensiva como o resto do arquivo)", () => {
    expect(contrasteEntre("lixo", "#FFFFFF")).toBeCloseTo(
      contrasteEntre(COR_PRIMARIA_PADRAO, "#FFFFFF"),
      6
    );
  });
});

/**
 * Branco neutro (core/0015 → agendamento/0031). A regra subiu de `@aurea/ui` para cá porque o
 * e-mail (api) precisa da mesma fronteira da web. Os casos replicam os da 0015 na ui, que
 * continuam lá passando pelo reexport.
 */
describe("ehBrancoNeutro (0031)", () => {
  it.each(["#FFFFFF", "#ffffff", "#FEFEFE", "#F0F0F0", "#F5F5F0"])("%s é branco", (cor) => {
    expect(ehBrancoNeutro(cor)).toBe(true);
  });

  it.each([
    ["#EFEFEF", "canal abaixo de 0xF0"],
    ["#FFFFF4", "diferença 0x0B, logo depois do limite"],
    ["#FFF8E7", "creme"],
    ["#F0FFF0", "verde-claro"],
    ["#FFD700", "amarelo"],
    ["#000000", "preto"]
  ])("%s (%s) NÃO é branco", (cor) => {
    expect(ehBrancoNeutro(cor)).toBe(false);
  });

  it.each(["#FFFFFF;x", "#FFF", "white", "", "#FFFFFFFF"])(
    "entrada inválida %j não é branco",
    (cor) => {
      expect(ehBrancoNeutro(cor)).toBe(false);
    }
  );

  it("o preenchimento monocromático é preto, com texto claro por cima", () => {
    expect(COR_PRIMARIA_MONOCROMATICA).toBe("#000000");
    expect(corTextoSobre(COR_PRIMARIA_MONOCROMATICA)).toBe(COR_TEXTO_CLARO);
  });
});

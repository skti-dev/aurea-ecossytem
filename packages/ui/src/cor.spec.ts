import { describe, it, expect } from "vitest";
import { COR_TEXTO_CLARO, COR_TEXTO_ESCURO, contrasteEntre } from "@aurea/contracts";
import { derivarRampa, ehBrancoNeutro, varsDaRampa, VARS_RAMPA } from "./cor.js";

/**
 * A rampa do tenant (0008 → 0003). Duas garantias importam aqui e nenhuma delas era testada
 * antes: (a) o que sai daqui é escrito em `document.documentElement.style` pelas apps, então
 * NADA que venha da API pode chegar cru ao CSS (invariante 3); (b) todo texto desenhado sobre
 * a cor do tenant tem que ser legível, inclusive quando o lojista escolhe um amarelo.
 */

const HEX_ESTRITO = /^#[0-9a-fA-F]{6}$/;
const AA = 4.5;

describe("derivarRampa — barreira anti-injeção (invariante 3)", () => {
  const lixo = [
    "#fff; background:url(//evil)",
    "#6366F1;}body{display:none",
    "var(--x)",
    "url(javascript:alert(1))",
    "red",
    "",
    "#GGGGGG",
    "#fff",
    "6366F1"
  ];

  it("entrada inválida vira a rampa do padrão aurea (nunca vaza para o CSS)", () => {
    const padrao = derivarRampa("#6366F1");
    for (const entrada of lixo) {
      expect(derivarRampa(entrada)).toEqual(padrao);
    }
  });

  it("TODO valor de varsDaRampa é `#RRGGBB`, mesmo para entrada hostil", () => {
    for (const entrada of [...lixo, "#FFD700", "#000000", "#FFFFFF", "#FEFEFE"]) {
      for (const valor of Object.values(varsDaRampa(entrada))) {
        expect(valor).toMatch(HEX_ESTRITO);
      }
    }
  });

  it("aceita hex válido em minúsculas (o regex do contrato permite a-f)", () => {
    expect(derivarRampa("#ffd700")).toEqual(derivarRampa("#FFD700"));
  });
});

describe("varsDaRampa — fonte única das CSS vars", () => {
  it("preenche exatamente as chaves de VARS_RAMPA (quem seta e quem limpa não divergem)", () => {
    // Esta é a regressão que motivou o helper: a cópia da PersonalizacaoPage setava 4 das 5
    // vars — `--cor-primaria-100` ficava para trás e o tint saía errado na prévia.
    expect(Object.keys(varsDaRampa("#FFD700")).sort()).toEqual([...VARS_RAMPA].sort());
  });
});

describe("cor do texto sobre a cor do tenant (#22)", () => {
  it("padrão aurea → texto claro nos dois shades (nada muda para quem não personalizou)", () => {
    const r = derivarRampa("#6366F1");
    expect(r.textoSobre500).toBe(COR_TEXTO_CLARO);
    expect(r.textoSobre600).toBe(COR_TEXTO_CLARO);
  });

  it("amarelo → texto ESCURO sobre o 500 (o bug do #22: hoje sai branco em 1.40:1)", () => {
    expect(derivarRampa("#FFD700").textoSobre500).toBe(COR_TEXTO_ESCURO);
  });

  it("os dois shades podem pedir cores OPOSTAS — por isso são duas vars", () => {
    // Num amarelo, o 500 continua o amarelo do lojista (texto escuro), mas o 600 foi
    // escurecido até virar texto legível (critério 3) e agora pede branco. O botão fica
    // amarelo/escuro em repouso e escuro/branco no hover — os dois legíveis.
    const r = derivarRampa("#FFD700");
    expect(r.textoSobre500).toBe(COR_TEXTO_ESCURO);
    expect(r.textoSobre600).toBe(COR_TEXTO_CLARO);
  });

  it("vermelho continua com texto BRANCO (regressão: preto sobre vermelho)", () => {
    // O branco só cede abaixo de 3:1. Vermelho dá 4.00:1 com branco — fica.
    for (const vermelho of ["#FF0000", "#EF4444", "#DC2626", "#E11D48"]) {
      expect(derivarRampa(vermelho).textoSobre500).toBe(COR_TEXTO_CLARO);
      expect(derivarRampa(vermelho).textoSobre600).toBe(COR_TEXTO_CLARO);
    }
  });

  it("o texto claro só sai de cena quando fica abaixo de 3:1", () => {
    const amostras = ["#6366F1", "#FFD700", "#22C55E", "#F97316", "#00FF00", "#111827", "#FFFFFF", "#000000", "#FF0000", "#EC4899"];
    for (const cor of amostras) {
      const r = derivarRampa(cor);
      const pares: Array<[string, string]> = [
        [r.c500, r.textoSobre500],
        [r.c600, r.textoSobre600]
      ];
      for (const [fundo, texto] of pares) {
        if (texto === COR_TEXTO_CLARO) {
          // Escolheu claro ⇒ o claro tem que estar acima do piso.
          expect(contrasteEntre(fundo, COR_TEXTO_CLARO)).toBeGreaterThanOrEqual(3);
        } else {
          // Escolheu escuro ⇒ o claro reprovou E o escuro é melhor.
          expect(contrasteEntre(fundo, COR_TEXTO_CLARO)).toBeLessThan(3);
          expect(contrasteEntre(fundo, COR_TEXTO_ESCURO)).toBeGreaterThan(
            contrasteEntre(fundo, COR_TEXTO_CLARO)
          );
        }
      }
    }
  });

  it("atinge AA sobre a cor do tenant, onde o AA é alcançável", () => {
    // Ficam de fora, de propósito, as cores da faixa em que o branco fica entre 3:1 e 4.5:1
    // (o padrão aurea em 4.47:1, os vermelhos em ~4.00:1): ali o branco é mantido por
    // convenção e identidade, mesmo havendo opção melhor no papel. Decisão registrada no
    // JSDoc de `corTextoSobre` e no risco 4 da spec.
    const amostras = ["#FFD700", "#22C55E", "#F97316", "#00FF00", "#111827", "#FFFFFF", "#000000"];
    for (const cor of amostras) {
      const r = derivarRampa(cor);
      expect(contrasteEntre(r.c500, r.textoSobre500)).toBeGreaterThanOrEqual(AA);
      expect(contrasteEntre(r.c600, r.textoSobre600)).toBeGreaterThanOrEqual(AA);
    }
  });
});

describe("shade 600 legível como TEXTO (#22, critério 3)", () => {
  it("passa em AA sobre o c100 — e, por consequência, sobre o c50 e o branco", () => {
    const amostras = ["#6366F1", "#FFD700", "#22C55E", "#F97316", "#00FF00", "#111827", "#FFFFFF"];
    for (const cor of amostras) {
      const r = derivarRampa(cor);
      expect(contrasteEntre(r.c600, r.c100)).toBeGreaterThanOrEqual(AA);
      expect(contrasteEntre(r.c600, r.c50)).toBeGreaterThanOrEqual(AA);
      expect(contrasteEntre(r.c600, "#FFFFFF")).toBeGreaterThanOrEqual(AA);
    }
  });

  it("bate a tabela D6 do plano — e deixa inalteradas as cores que já passavam", () => {
    expect(derivarRampa("#6366F1").c600.toUpperCase()).toBe("#1215C5");
    expect(derivarRampa("#111827").c600.toUpperCase()).toBe("#030407");
    expect(derivarRampa("#F97316").c600.toUpperCase()).toBe("#AD4904");
    expect(derivarRampa("#22C55E").c600.toUpperCase()).toBe("#157C3B");
    expect(derivarRampa("#FFD700").c600.toUpperCase()).toBe("#836F00");
  });

  it("escurece só o necessário (mantém o máximo da cor da marca)", () => {
    // Uma casa decimal acima do mínimo já seria escurecer demais: o valor devolvido tem que
    // ficar colado no limite de AA, não folgado.
    for (const cor of ["#FFD700", "#22C55E", "#F97316"]) {
      const r = derivarRampa(cor);
      expect(contrasteEntre(r.c600, r.c100)).toBeLessThan(AA + 0.15);
    }
  });
});

describe("branco ⇒ tema monocromático, estilo iPhone (core/0015)", () => {
  const MONOCROMATICA = {
    c500: "#000000",
    c600: "#1F1F1F",
    c400: "#1F1F1F",
    c100: "#E5E5E5",
    c50: "#F5F5F5",
    // core/0047: tons novos, constantes; 700–950 pretos (o 500 do branco já é preto).
    c200: "#D4D4D4",
    c300: "#A3A3A3",
    c700: "#000000",
    c800: "#000000",
    c900: "#000000",
    c950: "#000000",
    textoSobre500: COR_TEXTO_CLARO,
    textoSobre600: COR_TEXTO_CLARO
  };

  // T1 — `#FFFFF5` é o limite exato de matiz (diferença 0x0A) e ainda conta como branco.
  it.each(["#FFFFFF", "#FEFEFE", "#F0F0F0", "#FFFFF5", "#ffffff"])(
    "T1: %s ⇒ preenchimento, contorno e texto PRETOS, texto branco sobre eles",
    (cor) => {
      expect(derivarRampa(cor)).toEqual(MONOCROMATICA);
    }
  );

  // T2 — a fronteira. Cada um destes é a marca de alguém, e não é branco.
  it.each([
    ["#EFEFEF", "canal abaixo de 0xF0"],
    ["#FFFFF4", "diferença 0x0B, logo depois do limite"],
    ["#FFF8E7", "creme"],
    ["#F0FFF0", "verde-claro"]
  ])("T2: %s (%s) NÃO é branco — continua sendo a própria cor", (cor) => {
    expect(ehBrancoNeutro(cor)).toBe(false);
    expect(derivarRampa(cor).c500).toBe(cor);
  });

  // T2 — a guarda de `CorHex` dentro da função (recomendação do invariantes-guard): sem ela,
  // `parseInt` leria só os dígitos de "#FFFFFF;x" e diria "branco".
  it.each(["#FFFFFF;x", "#FFF", "white", "", "#FFFFFFFF"])(
    "T2: entrada inválida %j não é branco",
    (cor) => {
      expect(ehBrancoNeutro(cor)).toBe(false);
    }
  );

  // T3 — "nenhuma outra cor muda" (C3) travado na rampa INTEIRA, contra um gabarito gerado com
  // o `derivarRampa` de ANTES da 0015. Conferir só o 500 deixaria passar um 600/400/tint mudado.
  const GABARITO_ANTES_DA_0015: Record<string, Partial<ReturnType<typeof derivarRampa>>> = {
  "#6366F1": {"c500":"#6366F1","c600":"#1215c5","c400":"#9698f6","c100":"#d2d3f9","c50":"#ededfc","textoSobre500":"#FFFFFF","textoSobre600":"#FFFFFF"},
  "#FFD700": {"c500":"#FFD700","c600":"#836f00","c400":"#ffe038","c100":"#fcf5cf","c50":"#fefbec","textoSobre500":"#111111","textoSobre600":"#FFFFFF"},
  "#22C55E": {"c500":"#22C55E","c600":"#157c3b","c400":"#41de7b","c100":"#d5f6e1","c50":"#eefbf3","textoSobre500":"#111111","textoSobre600":"#FFFFFF"},
  "#F97316": {"c500":"#F97316","c600":"#ad4904","c400":"#fa944d","c100":"#fbe2d0","c50":"#fef3ec","textoSobre500":"#111111","textoSobre600":"#FFFFFF"},
  "#00FF00": {"c500":"#00FF00","c600":"#008000","c400":"#38ff38","c100":"#cffccf","c50":"#ecfeec","textoSobre500":"#111111","textoSobre600":"#FFFFFF"},
  "#111827": {"c500":"#111827","c600":"#030407","c400":"#22304e","c100":"#dce2ef","c50":"#f1f3f8","textoSobre500":"#FFFFFF","textoSobre600":"#FFFFFF"},
  "#000000": {"c500":"#000000","c600":"#000000","c400":"#1c1c1c","c100":"#e6e6e6","c50":"#f5f5f5","textoSobre500":"#FFFFFF","textoSobre600":"#FFFFFF"},
  "#FF0000": {"c500":"#FF0000","c600":"#c30000","c400":"#ff3838","c100":"#fccfcf","c50":"#feecec","textoSobre500":"#FFFFFF","textoSobre600":"#FFFFFF"},
  "#EC4899": {"c500":"#EC4899","c600":"#bc1367","c400":"#f17bb5","c100":"#f8d3e5","c50":"#fcedf5","textoSobre500":"#FFFFFF","textoSobre600":"#FFFFFF"},
  "#EFEFEF": {"c500":"#EFEFEF","c600":"#676767","c400":"#d9d9d9","c100":"#e6e6e6","c50":"#f5f5f5","textoSobre500":"#111111","textoSobre600":"#FFFFFF"},
  "#FFFFF4": {"c500":"#FFFFF4","c600":"#777700","c400":"#ffffb3","c100":"#fcfccf","c50":"#fefeec","textoSobre500":"#111111","textoSobre600":"#FFFFFF"},
  "#FFF8E7": {"c500":"#FFF8E7","c600":"#8f6600","c400":"#ffe9b3","c100":"#fcefcf","c50":"#fef9ec","textoSobre500":"#111111","textoSobre600":"#FFFFFF"},
  };

  // core/0047 acrescentou tons à rampa: o gabarito continua travando os 7 campos de antes (toMatchObject), e a
  // suíte da 0047 abaixo trava os novos.
  it.each(Object.keys(GABARITO_ANTES_DA_0015))("T3: %s sai idêntica à de antes", (cor) => {
    expect(derivarRampa(cor)).toMatchObject(GABARITO_ANTES_DA_0015[cor]!);
  });

  it("T1: o texto de destaque (600) é legível sobre o tint e o branco — preto, não cinza", () => {
    const r = derivarRampa("#FFFFFF");
    expect(contrasteEntre(r.c600, r.c100)).toBeGreaterThanOrEqual(12);
    expect(contrasteEntre(r.c500, r.textoSobre500)).toBe(21);
  });
});

describe("rampa completa 50–950 (core/0047)", () => {
  const GABARITO = [
    "#6366F1", "#FFD700", "#22C55E", "#F97316", "#00FF00", "#111827", "#000000", "#111111",
    "#FF0000", "#EC4899", "#EFEFEF", "#FFFFF4", "#FFF8E7"
  ];
  const lum = (hex: string) => {
    const n = parseInt(hex.slice(1), 16);
    const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => v / 255);
    return (Math.max(r!, g!, b!) + Math.min(r!, g!, b!)) / 2;
  };
  const EPS = 0.005; // arredondamento de hex

  it.each(GABARITO)("%s: 200 e 300 ficam entre o 100 e o 400", (cor) => {
    const r = derivarRampa(cor);
    const [a, b] = [lum(r.c100), lum(r.c400)].sort((x, y) => x - y) as [number, number];
    for (const t of [r.c200, r.c300]) {
      expect(lum(t)).toBeGreaterThanOrEqual(a - EPS);
      expect(lum(t)).toBeLessThanOrEqual(b + EPS);
    }
  });

  it.each(GABARITO)("%s: 600 → 950 nunca clareia (não estrito: base quase preta colapsa)", (cor) => {
    const r = derivarRampa(cor);
    const escuros = [r.c600, r.c700, r.c800, r.c900, r.c950].map(lum);
    for (let i = 1; i < escuros.length; i += 1) {
      expect(escuros[i]!).toBeLessThanOrEqual(escuros[i - 1]! + EPS);
    }
  });

  it.each([...GABARITO, "#FFFFFF", "lixo", "#FFFFFF;x"])("%s: todo valor é #RRGGBB", (cor) => {
    for (const v of Object.values(derivarRampa(cor))) expect(v).toMatch(/^#[0-9A-Fa-f]{6}$/);
  });

  it("varsDaRampa preenche os 11 tons + 2 textos, a mesma lista que VARS_RAMPA", () => {
    expect(VARS_RAMPA).toHaveLength(13);
    expect(Object.keys(varsDaRampa("#6366F1")).sort()).toEqual([...VARS_RAMPA].sort());
  });
});

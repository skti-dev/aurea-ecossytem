import { describe, expect, it } from "vitest";

import { ehReservado, gerarSlug, RESERVADOS, SLUG_FALLBACK } from "./slug.js";

describe("gerarSlug", () => {
  it("passa nome simples para caixa baixa com hífens", () => {
    expect(gerarSlug("Barbearia do Zé")).toBe("barbearia-do-ze");
  });

  describe("acentos e diacríticos", () => {
    it("remove acentos comuns preservando a letra base", () => {
      expect(gerarSlug("Salão")).toBe("salao");
      expect(gerarSlug("Café com Pão")).toBe("cafe-com-pao");
      expect(gerarSlug("órgão")).toBe("orgao");
      expect(gerarSlug("crânio ïüâô")).toBe("cranio-iuao");
    });

    it("converte ç em c", () => {
      expect(gerarSlug("Maçã")).toBe("maca");
      expect(gerarSlug("Coração")).toBe("coracao");
      expect(gerarSlug("AÇÃO")).toBe("acao");
    });
  });

  describe("espaços e underscores", () => {
    it("troca espaços por hífen", () => {
      expect(gerarSlug("dois nomes")).toBe("dois-nomes");
    });

    it("troca underscores por hífen", () => {
      expect(gerarSlug("nome_com_underscore")).toBe("nome-com-underscore");
    });

    it("trata mistura de espaços e underscores como um único hífen", () => {
      expect(gerarSlug("a _ b")).toBe("a-b");
      expect(gerarSlug("a\tb")).toBe("a-b");
    });
  });

  describe("descarte de caracteres inválidos", () => {
    it("remove pontuação e símbolos", () => {
      expect(gerarSlug("Loja!!! & Cia.")).toBe("loja-cia");
      expect(gerarSlug("R$ 100% top")).toBe("r-100-top");
    });

    it("preserva números", () => {
      expect(gerarSlug("Studio 42")).toBe("studio-42");
    });

    it("descarta emojis e caracteres fora do alfabeto latino", () => {
      expect(gerarSlug("Pizza 🍕 Place")).toBe("pizza-place");
      expect(gerarSlug("寿司 sushi")).toBe("sushi");
    });

    it("remove todo caractere que quebra/escapa uma URL", () => {
      // Whitelist [a-z0-9-]: separadores de URL somem (não viram hífen — decisão
      // travada: só espaço e _ separam). O importante é o slug ser sempre seguro.
      expect(gerarSlug("Bar & Grill")).toBe("bar-grill");
      expect(gerarSlug("query&foo=bar#hash")).toBe("queryfoobarhash");
      expect(gerarSlug("Loja ? Dúvida")).toBe("loja-duvida");
      expect(gerarSlug("Ana/João Studio")).toBe("anajoao-studio");
      expect(gerarSlug("a+b=c")).toBe("abc");
      expect(gerarSlug("Salão @ Centro")).toBe("salao-centro");
      expect(gerarSlug("lista; item, outro")).toBe("lista-item-outro");
      expect(gerarSlug("<script>alert(1)</script>")).toBe("scriptalert1script");
    });

    it("todo slug gerado casa o padrão seguro de URL", () => {
      const seguro = /^[a-z0-9-]+$/;
      const entradas = [
        "Bar & Grill",
        "100% Fitness",
        "Preço: R$ 50",
        `aspas "duplas" e 'simples'`,
        "tab\there | pipe",
        "  Borda com Espaço  ",
        "ÁÉÍÓÚ Çção"
      ];
      for (const e of entradas) {
        expect(gerarSlug(e)).toMatch(seguro);
      }
    });
  });

  describe("colapso de hífens", () => {
    it("colapsa hifens repetidos vindos do próprio nome", () => {
      expect(gerarSlug("a---b")).toBe("a-b");
    });

    it("colapsa hifens gerados por pontuação entre espaços", () => {
      expect(gerarSlug("a - b")).toBe("a-b");
    });
  });

  describe("trim das pontas", () => {
    it("remove hífens do início e do fim", () => {
      expect(gerarSlug("-nome-")).toBe("nome");
      expect(gerarSlug("  espaços nas pontas  ")).toBe("espacos-nas-pontas");
      expect(gerarSlug("!!!borda!!!")).toBe("borda");
    });
  });

  describe("vazio → fallback", () => {
    it("usa o fallback para string vazia", () => {
      expect(gerarSlug("")).toBe(SLUG_FALLBACK);
    });

    it("usa o fallback quando sobra só espaço/pontuação", () => {
      expect(gerarSlug("   ")).toBe(SLUG_FALLBACK);
      expect(gerarSlug("___")).toBe(SLUG_FALLBACK);
      expect(gerarSlug("!@#$%")).toBe(SLUG_FALLBACK);
      expect(gerarSlug("🍕")).toBe(SLUG_FALLBACK);
    });

    it("é resiliente a valores nulos/indefinidos", () => {
      expect(gerarSlug(undefined as unknown as string)).toBe(SLUG_FALLBACK);
      expect(gerarSlug(null as unknown as string)).toBe(SLUG_FALLBACK);
    });
  });

  describe("caixa alta", () => {
    it("normaliza tudo para minúsculo", () => {
      expect(gerarSlug("MINHA LOJA")).toBe("minha-loja");
      expect(gerarSlug("CamelCase")).toBe("camelcase");
    });
  });

  it("é determinística (idempotente sobre o próprio resultado)", () => {
    const slug = gerarSlug("Barbearia do Zé");
    expect(gerarSlug(slug)).toBe(slug);
  });
});

describe("RESERVADOS", () => {
  it("contém as palavras reservadas do sistema", () => {
    expect(RESERVADOS).toEqual([
      "onboarding",
      "api",
      "public",
      "admin",
      "painel",
      "agendar"
    ]);
  });

  it("um nome legítimo pode slugificar para um reservado (por isso a lista existe)", () => {
    // Ex.: alguém chama o estabelecimento de "Admin" ou "API" — o slug colide
    // com uma rota do sistema e precisa ser sufixado pelo servidor.
    expect(RESERVADOS).toContain(gerarSlug("Admin"));
    expect(RESERVADOS).toContain(gerarSlug("A.P.I."));
    expect(ehReservado(gerarSlug("Painel"))).toBe(true);
  });

  it("ehReservado é falso para slugs comuns", () => {
    expect(ehReservado("barbearia-do-ze")).toBe(false);
    expect(ehReservado(SLUG_FALLBACK)).toBe(false);
  });
});

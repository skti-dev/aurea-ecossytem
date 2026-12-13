import { describe, it, expect } from "vitest";
import {
  artigoDefinido,
  possessivo,
  outro,
  nenhum,
  porQuantidade
} from "./index.js";

/**
 * Helpers de concordância PT-BR (0013). A garantia central: o determinante concorda pela
 * FLAG de gênero (m|f), não pela grafia do rótulo — e o masculino permanece idêntico ao
 * comportamento pré-0013 (não-regressão).
 */
describe("concordância de gênero/número", () => {
  describe("artigoDefinido (0008 — não-regressão)", () => {
    it("masculino: o/os", () => {
      expect(artigoDefinido("m")).toBe("o");
      expect(artigoDefinido("m", true)).toBe("os");
    });
    it("feminino: a/as", () => {
      expect(artigoDefinido("f")).toBe("a");
      expect(artigoDefinido("f", true)).toBe("as");
    });
  });

  describe("possessivo (seu/sua/seus/suas)", () => {
    it("masculino: seu/seus (idêntico ao texto atual)", () => {
      expect(possessivo("m")).toBe("seu");
      expect(possessivo("m", true)).toBe("seus");
    });
    it("feminino: sua/suas", () => {
      expect(possessivo("f")).toBe("sua");
      expect(possessivo("f", true)).toBe("suas");
    });
  });

  describe("outro (outro/outra/outros/outras)", () => {
    it("masculino: outro/outros", () => {
      expect(outro("m")).toBe("outro");
      expect(outro("m", true)).toBe("outros");
    });
    it("feminino: outra/outras", () => {
      expect(outro("f")).toBe("outra");
      expect(outro("f", true)).toBe("outras");
    });
  });

  describe("nenhum (nenhum/nenhuma)", () => {
    it("masculino: nenhum", () => {
      expect(nenhum("m")).toBe("nenhum");
    });
    it("feminino: nenhuma", () => {
      expect(nenhum("f")).toBe("nenhuma");
    });
  });

  describe("porQuantidade (singular quando |n| === 1)", () => {
    it("1 → singular; 0 e ≥2 → plural", () => {
      expect(porQuantidade(1, "sessão", "sessões")).toBe("sessão");
      expect(porQuantidade(0, "sessão", "sessões")).toBe("sessões");
      expect(porQuantidade(2, "sessão", "sessões")).toBe("sessões");
      expect(porQuantidade(5, "serviço", "serviços")).toBe("serviços");
    });
    it("negativos: usa o módulo (|n| === 1 → singular)", () => {
      expect(porQuantidade(-1, "item", "itens")).toBe("item");
      expect(porQuantidade(-3, "item", "itens")).toBe("itens");
    });
  });
});

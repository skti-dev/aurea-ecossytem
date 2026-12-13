import { describe, it, expect } from "vitest";
import { AgendamentoConfigInput, atendimentosConflitam, DetalhesErroItem, PersonalizacaoPublica } from "./index.js";

/**
 * A regra única de conflito entre atendimentos do mesmo cliente (0022 + 0049).
 */
const MIN = 60_000;
const ANA = "6f1c2b7e-0000-4000-8000-000000000001";
const BIA = "6f1c2b7e-0000-4000-8000-000000000002";
const at = (iniMin: number, fimMin: number, profissionalId: string) => ({
  inicioMs: iniMin * MIN,
  fimMs: fimMin * MIN,
  profissionalId
});

describe("atendimentosConflitam (0022 + 0049)", () => {
  describe("sem a opção (regra da 0022)", () => {
    it("sobrepor com outro profissional conflita", () => {
      expect(atendimentosConflitam(at(0, 30, ANA), at(15, 45, BIA), false)).toBe(true);
    });
    it("sobrepor com o mesmo profissional conflita", () => {
      expect(atendimentosConflitam(at(0, 30, ANA), at(15, 45, ANA), false)).toBe(true);
    });
    it("encostar não conflita", () => {
      expect(atendimentosConflitam(at(0, 30, ANA), at(30, 60, BIA), false)).toBe(false);
      expect(atendimentosConflitam(at(30, 60, ANA), at(0, 30, ANA), false)).toBe(false);
    });
    it("contido e idêntico conflitam", () => {
      expect(atendimentosConflitam(at(0, 60, ANA), at(15, 30, BIA), false)).toBe(true);
      expect(atendimentosConflitam(at(0, 30, ANA), at(0, 30, BIA), false)).toBe(true);
    });
  });

  describe("com a opção (0049)", () => {
    it("sobrepor com outro profissional NÃO conflita", () => {
      expect(atendimentosConflitam(at(0, 30, ANA), at(0, 30, BIA), true)).toBe(false);
      expect(atendimentosConflitam(at(0, 60, ANA), at(15, 30, BIA), true)).toBe(false);
    });
    it("sobrepor com o mesmo profissional conflita", () => {
      expect(atendimentosConflitam(at(0, 30, ANA), at(15, 45, ANA), true)).toBe(true);
    });
    it("o mesmo profissional com o id em outra caixa conflita (A1 do guard)", () => {
      expect(atendimentosConflitam(at(0, 30, ANA), at(0, 30, ANA.toUpperCase()), true)).toBe(true);
    });
    it("encostar não conflita, nem com o mesmo profissional", () => {
      expect(atendimentosConflitam(at(0, 30, ANA), at(30, 60, ANA), true)).toBe(false);
    });
  });
});

describe("contratos da opção (0049)", () => {
  it("a config sem o campo vale `false`", () => {
    expect(AgendamentoConfigInput.parse({}).permiteAtendimentoSimultaneo).toBe(false);
  });
  it("a personalização pública ganha só o booleano além do nome", () => {
    const publicas = Object.keys(PersonalizacaoPublica.shape).sort();
    expect(publicas).toEqual(
      [
        "corPrimaria",
        "iconePreset",
        "servicoGenero",
        "profissionalGenero",
        "rotulos",
        "logoUrl",
        "iconeFundoUrl",
        "forma",
        "nome",
        "permiteAtendimentoSimultaneo"
      ].sort()
    );
    expect(PersonalizacaoPublica.shape.permiteAtendimentoSimultaneo.safeParse(undefined).success).toBe(false);
  });
});

describe("DetalhesErroItem (0052, #125)", () => {
  it("aceita as posições de um carrinho cheio (0 a 4)", () => {
    expect(DetalhesErroItem.safeParse({ item: 0 }).success).toBe(true);
    expect(DetalhesErroItem.safeParse({ item: 4 }).success).toBe(true);
  });
  it.each([-1, 1.5, 5, "0", null])("recusa %s", (item) => {
    expect(DetalhesErroItem.safeParse({ item }).success).toBe(false);
  });
  it("recusa sem o campo", () => {
    expect(DetalhesErroItem.safeParse({}).success).toBe(false);
  });
});

import { describe, expect, it } from "vitest";
import { Forma, FORMA_PADRAO, Personalizacao, PersonalizacaoInput } from "./index.js";

/** core/0047 — a forma da interface do estabelecimento. */
const BASE = {
  corPrimaria: "#6366F1",
  iconePreset: "aurea",
  rotulos: {}
};

describe("Forma (core/0047)", () => {
  it("é um conjunto fechado de três, com suave como padrão", () => {
    expect(Forma.options).toEqual(["reta", "suave", "redonda"]);
    expect(FORMA_PADRAO).toBe("suave");
  });

  it("é opcional na entrada e, ausente, não ganha valor (a api não mexe na gravada)", () => {
    const sem = PersonalizacaoInput.parse(BASE);
    expect("forma" in sem).toBe(false);
    expect(PersonalizacaoInput.parse({ ...BASE, forma: "redonda" }).forma).toBe("redonda");
  });

  it("recusa valor fora do conjunto, inclusive CSS", () => {
    for (const forma of ["quadrada", "", "SUAVE", "10px; color: red", 3, null]) {
      expect(PersonalizacaoInput.safeParse({ ...BASE, forma }).success).toBe(false);
    }
  });

  it("a entrada continua estrita", () => {
    expect(PersonalizacaoInput.safeParse({ ...BASE, forma: "reta", raio: "4px" }).success).toBe(false);
  });

  it("é obrigatória na saída", () => {
    expect(Personalizacao.shape.forma.safeParse(undefined).success).toBe(false);
  });
});

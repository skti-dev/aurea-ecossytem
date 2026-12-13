import { describe, expect, it } from "vitest";
import { ehPassoDeEscolha, segmentoDoPasso, type PassoFluxo } from "./fluxo";

describe("segmentoDoPasso (core/0047)", () => {
  it.each<[PassoFluxo, number]>([
    ["servico", 0],
    ["opcoes", 0],
    ["profissional", 1],
    ["horario", 2],
    ["carrinho", 3],
    ["dados", 3]
  ])("%s ⇒ segmento %i", (passo, segmento) => {
    expect(segmentoDoPasso(passo)).toBe(segmento);
  });

  it("os segmentos nunca voltam ao avançar no fluxo", () => {
    const ordem: PassoFluxo[] = ["servico", "opcoes", "profissional", "horario", "carrinho", "dados"];
    const segs = ordem.map(segmentoDoPasso);
    for (let i = 1; i < segs.length; i += 1) expect(segs[i]!).toBeGreaterThanOrEqual(segs[i - 1]!);
  });
});

describe("ehPassoDeEscolha", () => {
  it("só os passos de montar um item", () => {
    expect(["servico", "opcoes", "profissional", "horario"].every((p) => ehPassoDeEscolha(p as PassoFluxo))).toBe(true);
    expect(ehPassoDeEscolha("carrinho")).toBe(false);
    expect(ehPassoDeEscolha("dados")).toBe(false);
  });
});

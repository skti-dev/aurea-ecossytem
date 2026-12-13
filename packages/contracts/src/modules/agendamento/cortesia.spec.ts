import { describe, it, expect } from "vitest";
// Pelo BARRIL RAIZ: prova que os schemas da 0050 chegam lá.
import {
  DevolverCortesiaInput,
  ItemPagamento,
  MAX_REEMBOLSO_ESPERADO_CENTAVOS,
  MotivoReembolsoPagamento
} from "../../index.js";

describe("0050 — devolução de cortesia", () => {
  it("o valor é inteiro, de 1 centavo ao teto técnico", () => {
    expect(DevolverCortesiaInput.parse({ valorCentavos: 1 })).toEqual({ valorCentavos: 1 });
    expect(DevolverCortesiaInput.parse({ valorCentavos: MAX_REEMBOLSO_ESPERADO_CENTAVOS }).valorCentavos).toBe(
      MAX_REEMBOLSO_ESPERADO_CENTAVOS
    );
    for (const ruim of [0, -1, 1.5, "100", null, MAX_REEMBOLSO_ESPERADO_CENTAVOS + 1]) {
      expect(DevolverCortesiaInput.safeParse({ valorCentavos: ruim }).success).toBe(false);
    }
    expect(DevolverCortesiaInput.safeParse({}).success).toBe(false);
  });

  it("o corpo é estrito (sem chave extra)", () => {
    expect(DevolverCortesiaInput.safeParse({ valorCentavos: 100, sessaoId: "x" }).success).toBe(false);
  });

  it("o motivo `cortesia` está no espelho do enum do banco", () => {
    expect(MotivoReembolsoPagamento.parse("cortesia")).toBe("cortesia");
  });

  it("o item da lista de pagamentos traz o preço dos serviços", () => {
    const base = {
      reservaId: "00000000-0000-4000-8000-000000000001",
      consumidorNome: "Ana",
      inicio: null,
      meio: "cartao",
      totalCentavos: 10561,
      valorDevolvidoCentavos: null,
      situacao: "sem_devolucao",
      contestacao: null
    };
    expect(ItemPagamento.safeParse(base).success).toBe(false);
    expect(ItemPagamento.parse({ ...base, valorServicosCentavos: 10000 }).valorServicosCentavos).toBe(10000);
  });
});

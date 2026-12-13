import { describe, it, expect } from "vitest";
import { MotivoBloqueioEliminacao } from "@aurea/contracts";
import { confirmacaoValida, motivosDoErro, textoDoMotivo } from "./eliminacaoCliente";

describe("eliminar os dados do cliente (0046) — lógica da tela", () => {
  it("a confirmação é exatamente ELIMINAR (aparada), sem mudar a caixa", () => {
    expect(confirmacaoValida("ELIMINAR")).toBe(true);
    expect(confirmacaoValida("  ELIMINAR ")).toBe(true);
    expect(confirmacaoValida("eliminar")).toBe(false);
    expect(confirmacaoValida("ELIMINA")).toBe(false);
    expect(confirmacaoValida("")).toBe(false);
  });

  it("lê os motivos de um 409 da eliminação; outro erro ⇒ null", () => {
    const e409 = {
      response: {
        status: 409,
        data: {
          status: "error",
          message: "x",
          code: "ELIMINACAO_COM_PENDENCIAS",
          motivos: ["reserva_futura", "devolucao_pendente"]
        }
      }
    };
    expect(motivosDoErro(e409)).toEqual(["reserva_futura", "devolucao_pendente"]);
    expect(motivosDoErro({ response: { status: 409, data: { code: "CLIENTE_EM_ALTERACAO", message: "x" } } })).toBeNull();
    expect(motivosDoErro({ response: { status: 404, data: e409.response.data } })).toBeNull();
    expect(motivosDoErro(new Error("rede"))).toBeNull();
    expect(motivosDoErro(undefined)).toBeNull();
  });

  it("todo motivo do contrato tem texto leigo", () => {
    for (const m of MotivoBloqueioEliminacao.options) {
      expect(textoDoMotivo(m).length).toBeGreaterThan(10);
    }
    expect(textoDoMotivo("reserva_futura")).toMatch(/agenda/);
  });
});

import { describe, expect, it, vi } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import { acaoDoConvite } from "./recursoTravado";
import { aoErroDePlano, ehPlanoInsuficiente } from "./planoInsuficiente";

/** Recurso por plano no painel (core/0039). */

describe("acaoDoConvite", () => {
  it("assinatura ainda não paga (teste, tolerância) ⇒ a vitrine de planos", () => {
    expect(acaoDoConvite({ status: "trial", podeGerenciarCobranca: false })).toBe("ver_planos");
    // Teste com cartão já coletado (0036) ainda é `ativa` no nosso banco; o caso aqui é o `trial` cru.
    expect(acaoDoConvite({ status: "trial", podeGerenciarCobranca: true })).toBe("ver_planos");
  });

  it("paga e com cobrança no Stripe ⇒ o portal direto na troca de plano", () => {
    expect(acaoDoConvite({ status: "ativa", podeGerenciarCobranca: true })).toBe("trocar_plano");
  });

  it("paga sem cobrança no Stripe (não há o que trocar lá) ⇒ a vitrine", () => {
    expect(acaoDoConvite({ status: "ativa", podeGerenciarCobranca: false })).toBe("ver_planos");
  });

  it("encerrada ⇒ a vitrine (nunca o portal de troca)", () => {
    expect(acaoDoConvite({ status: "cancelada", podeGerenciarCobranca: true })).toBe("ver_planos");
  });
});

function erroDaApi(status: number, code?: string) {
  return { response: { status, data: { code } } };
}

describe("ehPlanoInsuficiente / aoErroDePlano", () => {
  it("só o 402 com PLANO_INSUFICIENTE conta", () => {
    expect(ehPlanoInsuficiente(erroDaApi(402, "PLANO_INSUFICIENTE"))).toBe(true);
    expect(ehPlanoInsuficiente(erroDaApi(402, "ENTITLEMENT_REQUIRED"))).toBe(false);
    expect(ehPlanoInsuficiente(erroDaApi(403, "PLANO_INSUFICIENTE"))).toBe(false);
    expect(ehPlanoInsuficiente(new Error("rede"))).toBe(false);
  });

  it("recarrega SÓ a situação da assinatura (exact), não a vitrine", () => {
    const qc = new QueryClient();
    const invalidar = vi.spyOn(qc, "invalidateQueries").mockResolvedValue();

    aoErroDePlano(qc)(erroDaApi(402, "PLANO_INSUFICIENTE"));

    expect(invalidar).toHaveBeenCalledTimes(1);
    expect(invalidar).toHaveBeenCalledWith({ queryKey: ["assinatura"], exact: true });
  });

  it("outros erros não mexem no cache", () => {
    const qc = new QueryClient();
    const invalidar = vi.spyOn(qc, "invalidateQueries").mockResolvedValue();

    aoErroDePlano(qc)(erroDaApi(402, "ENTITLEMENT_REQUIRED"));
    aoErroDePlano(qc)(erroDaApi(500));

    expect(invalidar).not.toHaveBeenCalled();
  });
});

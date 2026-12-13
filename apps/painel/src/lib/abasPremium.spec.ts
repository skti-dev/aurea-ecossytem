import { describe, expect, it } from "vitest";
import { abaTravadaPorPlano } from "./abasPremium";

/** Ícone do Premium nas abas (core/0053, D1): só para quem NÃO tem o plano. */

const promocoes = { recurso: "promocoes" as const };

describe("abaTravadaPorPlano", () => {
  it("teste (Básico) e Standard ⇒ ícone nas Promoções", () => {
    expect(abaTravadaPorPlano(promocoes, { estado: "em_teste", planoKey: "basico" })).toBe(true);
    expect(abaTravadaPorPlano(promocoes, { estado: "ativa", planoKey: "standard" })).toBe(true);
  });

  it("Premium (inclusive na graça) ⇒ sem ícone", () => {
    expect(abaTravadaPorPlano(promocoes, { estado: "ativa", planoKey: "premium" })).toBe(false);
    expect(abaTravadaPorPlano(promocoes, { estado: "em_graca", planoKey: "premium" })).toBe(false);
  });

  it("sem assinatura (carregando/erro) ⇒ sem ícone, para não piscar", () => {
    expect(abaTravadaPorPlano(promocoes, undefined)).toBe(false);
  });

  it("módulo bloqueado ⇒ sem ícone (a conversa é a do bloqueio)", () => {
    expect(abaTravadaPorPlano(promocoes, { estado: "vencida", planoKey: "basico" })).toBe(false);
  });

  it("aba sem recurso de plano ⇒ nunca", () => {
    expect(abaTravadaPorPlano({}, { estado: "em_teste", planoKey: "basico" })).toBe(false);
  });
});

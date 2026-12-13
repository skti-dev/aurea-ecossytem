import "reflect-metadata";
import { describe, it, expect, vi } from "vitest";
import crypto from "crypto";

/**
 * O verificador compartilhado dos dois webhooks (core/0020). A verificação exercitada é a REAL do
 * SDK (`constructEvent`), com a assinatura montada aqui pelo mesmo algoritmo do Stripe.
 */
vi.hoisted(() => {
  process.env.STRIPE_SECRET_KEY = "sk_test_0020_helper";
});

import { verificarEventoStripe } from "./verificarEventoStripe";
import { AppError } from "../../errors/AppError";

const SEGREDO = "whsec_helper_0020";

function assinar(corpo: string, segredo = SEGREDO) {
  const quando = Math.floor(Date.now() / 1000);
  const hmac = crypto.createHmac("sha256", segredo).update(`${quando}.${corpo}`).digest("hex");
  return `t=${quando},v1=${hmac}`;
}

const corpo = JSON.stringify({ id: "evt_1", type: "account.updated", account: "acct_1", data: { object: {} } });

function erroDe(fn: () => unknown): AppError {
  try {
    fn();
  } catch (e) {
    return e as AppError;
  }
  throw new Error("esperava um erro");
}

describe("verificarEventoStripe", () => {
  it("assinatura válida ⇒ devolve o evento", () => {
    const evento = verificarEventoStripe(Buffer.from(corpo), assinar(corpo), SEGREDO);
    expect(evento.id).toBe("evt_1");
    expect(evento.account).toBe("acct_1");
  });

  it.each([
    ["header ausente", () => verificarEventoStripe(Buffer.from(corpo), undefined, SEGREDO)],
    ["corpo que não é Buffer", () => verificarEventoStripe(corpo, assinar(corpo), SEGREDO)],
    ["assinatura inválida", () => verificarEventoStripe(Buffer.from(corpo), "t=1,v1=lixo", SEGREDO)],
    [
      "assinado com OUTRO segredo (o do outro endpoint)",
      () => verificarEventoStripe(Buffer.from(corpo), assinar(corpo, "whsec_do_billing"), SEGREDO)
    ]
  ])("%s ⇒ o MESMO 400 ASSINATURA_INVALIDA", (_nome, fn) => {
    const erro = erroDe(fn);
    expect(erro).toBeInstanceOf(AppError);
    expect(erro.statusCode).toBe(400);
    expect(erro.code).toBe("ASSINATURA_INVALIDA");
  });
});

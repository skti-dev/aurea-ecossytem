import { describe, it, expect } from "vitest";
import type Stripe from "stripe";
import { traduzirContaStripe } from "./services/traduzirContaStripe";

/** A ÚNICA tradução `Stripe.Account` → colunas (core/0020, plan T3), em tabela. */
function conta(over: Record<string, unknown> = {}): Stripe.Account {
  return {
    id: "acct_1",
    details_submitted: true,
    charges_enabled: true,
    payouts_enabled: true,
    capabilities: { pix_payments: "active", card_payments: "active" },
    requirements: { currently_due: [], past_due: [], current_deadline: null, disabled_reason: null },
    ...over
  } as unknown as Stripe.Account;
}

describe("traduzirContaStripe", () => {
  it("conta completa e ativa", () => {
    expect(traduzirContaStripe(conta())).toEqual({
      cadastroEnviado: true,
      cobrancasHabilitadas: true,
      repassesHabilitados: true,
      pixAtivo: true,
      recusada: false,
      pendenciasAbertas: 0,
      prazoPendencias: null
    });
  });

  it("booleans ausentes viram false (nunca undefined no banco)", () => {
    const t = traduzirContaStripe(
      conta({ details_submitted: undefined, charges_enabled: undefined, payouts_enabled: undefined })
    );
    expect(t.cadastroEnviado).toBe(false);
    expect(t.cobrancasHabilitadas).toBe(false);
    expect(t.repassesHabilitados).toBe(false);
  });

  it("`requirements` ausente ⇒ nenhuma pendência, sem prazo, não recusada", () => {
    const t = traduzirContaStripe(conta({ requirements: undefined }));
    expect(t.pendenciasAbertas).toBe(0);
    expect(t.prazoPendencias).toBeNull();
    expect(t.recusada).toBe(false);
  });

  it("`currently_due`/`past_due` nulos ⇒ zero", () => {
    const t = traduzirContaStripe(
      conta({ requirements: { currently_due: null, past_due: null, current_deadline: null, disabled_reason: null } })
    );
    expect(t.pendenciasAbertas).toBe(0);
  });

  it("pendências repetidas entre as duas listas contam UMA vez", () => {
    const t = traduzirContaStripe(
      conta({
        requirements: {
          currently_due: ["individual.id_number", "external_account"],
          past_due: ["external_account", "individual.verification.document"],
          current_deadline: null,
          disabled_reason: null
        }
      })
    );
    expect(t.pendenciasAbertas).toBe(3);
  });

  it("`current_deadline` em segundos ⇒ Date", () => {
    const t = traduzirContaStripe(
      conta({ requirements: { currently_due: ["x"], past_due: [], current_deadline: 1_790_000_000, disabled_reason: null } })
    );
    expect(t.prazoPendencias).toEqual(new Date(1_790_000_000 * 1000));
  });

  it.each([
    [null, false],
    ["requirements.past_due", false],
    ["requirements.pending_verification", false],
    ["rejected.fraud", true],
    ["rejected.terms_of_service", true]
  ])("disabled_reason %s ⇒ recusada %s", (motivo, esperado) => {
    const t = traduzirContaStripe(
      conta({ requirements: { currently_due: [], past_due: [], current_deadline: null, disabled_reason: motivo } })
    );
    expect(t.recusada).toBe(esperado);
  });

  it.each([
    [undefined, false],
    [{ card_payments: "active" }, false],
    [{ pix_payments: "pending" }, false],
    [{ pix_payments: "inactive" }, false],
    [{ pix_payments: "active" }, true]
  ])("capabilities %j ⇒ pixAtivo %s", (capabilities, esperado) => {
    expect(traduzirContaStripe(conta({ capabilities })).pixAtivo).toBe(esperado);
  });

  it("não devolve NENHUM código de pendência nem id (exposição mínima)", () => {
    const t = traduzirContaStripe(
      conta({ requirements: { currently_due: ["individual.id_number"], past_due: [], current_deadline: null, disabled_reason: "rejected.fraud" } })
    );
    expect(JSON.stringify(t)).not.toMatch(/individual|rejected|acct_/);
  });
});

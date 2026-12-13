import type Stripe from "stripe";

/** As colunas da `ContaRecebimento` que vêm do Stripe (core/0020, plan T3). */
export interface DadosContaStripe {
  cadastroEnviado: boolean;
  cobrancasHabilitadas: boolean;
  repassesHabilitados: boolean;
  pixAtivo: boolean;
  recusada: boolean;
  pendenciasAbertas: number;
  prazoPendencias: Date | null;
}

/**
 * A ÚNICA tradução `Stripe.Account` → colunas. Pura, com teste de tabela.
 *
 * `requirements`, `currently_due` e `past_due` podem vir ausentes ou `null` nos tipos do SDK, e os
 * três casos são tratados. Os CÓDIGOS de pendência e de recusa não saem daqui: o titular vê o
 * detalhe no próprio Stripe, e o nosso banco não guarda dado de cadastro de ninguém (exposição
 * mínima).
 */
export function traduzirContaStripe(conta: Stripe.Account): DadosContaStripe {
  const requisitos = conta.requirements ?? null;
  const pendencias = new Set([...(requisitos?.currently_due ?? []), ...(requisitos?.past_due ?? [])]);
  const prazo = requisitos?.current_deadline ?? null;

  return {
    cadastroEnviado: conta.details_submitted === true,
    cobrancasHabilitadas: conta.charges_enabled === true,
    repassesHabilitados: conta.payouts_enabled === true,
    pixAtivo: conta.capabilities?.pix_payments === "active",
    recusada: requisitos?.disabled_reason?.startsWith("rejected.") === true,
    pendenciasAbertas: pendencias.size,
    prazoPendencias: prazo === null ? null : new Date(prazo * 1000)
  };
}

/**
 * Porta para os eventos de PAGAMENTO que chegam ao webhook Connect (agendamento/0029, plan T8).
 *
 * O webhook Connect é do core (a conta de recebimento é do estabelecimento), mas cobrança e reembolso são
 * regra do módulo de agendamento. Para o core não importar o módulo, ele declara esta interface e o
 * `container.ts` registra a implementação do agendamento no token `"ProcessadorPagamentoConnect"`.
 */
export const TOKEN_PROCESSADOR_PAGAMENTO_CONNECT = "ProcessadorPagamentoConnect";

export type TipoEventoPagamento =
  | "checkout.session.completed"
  | "checkout.session.async_payment_succeeded"
  | "checkout.session.async_payment_failed"
  | "checkout.session.expired"
  | "refund.updated"
  | "refund.failed"
  | "charge.refunded"
  // agendamento/0030 (#137) — contestação (chargeback/MED). Todos relidos: o status relido decide.
  | "charge.dispute.created"
  | "charge.dispute.updated"
  | "charge.dispute.closed"
  | "charge.dispute.funds_withdrawn"
  | "charge.dispute.funds_reinstated";

export const TIPOS_EVENTO_PAGAMENTO: readonly TipoEventoPagamento[] = [
  "checkout.session.completed",
  "checkout.session.async_payment_succeeded",
  "checkout.session.async_payment_failed",
  "checkout.session.expired",
  "refund.updated",
  "refund.failed",
  "charge.refunded",
  "charge.dispute.created",
  "charge.dispute.updated",
  "charge.dispute.closed",
  "charge.dispute.funds_withdrawn",
  "charge.dispute.funds_reinstated"
];

/** 0030: os tipos de contestação, em que o `payment_intent` do corpo é pré-filtro (como no `charge.refunded`). */
export function ehEventoDeContestacao(tipo: TipoEventoPagamento): boolean {
  return tipo.startsWith("charge.dispute.");
}

export type ResultadoPagamentoConnect =
  | "pagamento_confirmado"
  | "pagamento_pendente"
  | "pagamento_encerrado"
  | "pagamento_devolvido"
  | "pagamento_divergente"
  | "reembolso_atualizado"
  | "contestacao_registrada"
  | "sem_pagamento"
  | "conflito"
  | "ignorado";

export interface EntradaEventoPagamento {
  /** Do NOSSO banco, pela conta do evento (já resolvido pelo core). */
  tenantId: string;
  /** `event.account` — só confiável porque a assinatura Connect foi verificada. */
  stripeContaId: string;
  tipo: TipoEventoPagamento;
  /** O ÚNICO campo lido do `data.object`: o id, para saber o que reler (prefixo já conferido). */
  objetoId: string;
  /**
   * Só no `charge.refunded` e nos `charge.dispute.*` (0030): o `payment_intent` do corpo, usado APENAS como
   * pré-filtro no banco — quem decide é o objeto relido.
   */
  paymentIntentDoCorpo: string | null;
  timeoutMs: number;
}

export interface ProcessadorPagamentoConnect {
  processar(entrada: EntradaEventoPagamento): Promise<ResultadoPagamentoConnect>;
}

/** Prefixo aceito do id do objeto, por tipo (guard 10). Fora dele ⇒ `ignorado`. */
export function objetoIdValido(tipo: TipoEventoPagamento, id: unknown): id is string {
  if (typeof id !== "string" || !/^[A-Za-z0-9_]+$/.test(id)) return false;
  if (tipo.startsWith("checkout.session.")) return id.startsWith("cs_");
  if (tipo === "charge.refunded") return id.startsWith("ch_") || id.startsWith("py_");
  // 0030: ANTES do default de reembolso (guard 8). `du_` em alguns meios — a fumaça F7 confirma.
  if (ehEventoDeContestacao(tipo)) return id.startsWith("dp_") || id.startsWith("du_");
  return id.startsWith("re_") || id.startsWith("pyr_");
}

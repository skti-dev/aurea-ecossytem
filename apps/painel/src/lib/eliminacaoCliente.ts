import {
  CONFIRMACAO_ELIMINAR_CLIENTE,
  EliminacaoBloqueada,
  type MotivoBloqueioEliminacao
} from "@aurea/contracts";

/**
 * Eliminar os dados do cliente (agendamento/0046) — a lógica da tela, pura e testada.
 */

/** O dono digitou exatamente `ELIMINAR` (aparado; sem mudar a caixa — ele digita o que vê). */
export function confirmacaoValida(texto: string): boolean {
  return texto.trim() === CONFIRMACAO_ELIMINAR_CLIENTE;
}

/** Os motivos de um `409 ELIMINACAO_COM_PENDENCIAS`, ou `null` quando o erro é outro. */
export function motivosDoErro(e: unknown): MotivoBloqueioEliminacao[] | null {
  const corpo = (e as { response?: { status?: number; data?: unknown } })?.response;
  if (corpo?.status !== 409) return null;
  const lido = EliminacaoBloqueada.safeParse(corpo.data);
  return lido.success ? lido.data.motivos : null;
}

/** O que resolver antes, em linguagem leiga (lista fechada do contrato). */
export const TEXTO_MOTIVO: Record<MotivoBloqueioEliminacao, string> = {
  reserva_futura: "Tem reservas futuras ou em andamento. Cancele as futuras na agenda ou espere terminarem.",
  pagamento_em_andamento: "Tem um pagamento online em andamento. Espere ele terminar.",
  devolucao_pendente: "Tem uma devolução de pagamento pendente. Resolva-a em Pagamentos antes.",
  contestacao_aberta: "Tem uma contestação de pagamento em aberto. Espere ela ser encerrada."
};

export function textoDoMotivo(m: MotivoBloqueioEliminacao): string {
  return TEXTO_MOTIVO[m];
}

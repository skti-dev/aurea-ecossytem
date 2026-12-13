import type { ReservaPainel } from "@aurea/contracts";
import { codigoErro } from "./erros";

/** `code` do `409` da api quando a reserva já começou (agendamento/0039). */
export const CODIGO_RESERVA_JA_COMECOU = "RESERVA_JA_COMECOU";

/** Texto do conflito de expediente quando cancelar deixou de ser saída (0039, R-6). */
export const TEXTO_JA_COMECOU_CONFLITO = "Já começou — reagende este atendimento ou fale com o cliente.";

/**
 * O painel oferece "Cancelar reserva"? (agendamento/0039)
 *
 * Não cancelada e não começada. O `jaComecou` vem do SERVIDOR (relógio dele, não o do aparelho); uma tela aberta antes
 * do início ainda mostra o botão, e o clique recebe o `409` — por isso `recusadaPorJaComecou` abaixo.
 */
export function cancelavelNoPainel(reserva: Pick<ReservaPainel, "status" | "jaComecou">): boolean {
  return reserva.status !== "cancelada" && !reserva.jaComecou;
}

/**
 * A reserva já começou, na visão do detalhe da agenda (agendamento/0043, A4 da crítica): o `jaComecou` do servidor
 * **ou** o relógio do aparelho já passou do primeiro início. A agenda aberta desde antes do horário guarda um
 * `jaComecou: false` velho; sem isto, o "Marcar falta" não aparecia (e o "Cancelar" aparecia para dar `409`). Quem
 * decide continua sendo o servidor: com o aparelho adiantado, o botão aparece cedo e a api recusa (R6 da spec).
 */
export function comecouNoPainel(
  reserva: Pick<ReservaPainel, "jaComecou" | "itens">,
  agora: Date = new Date()
): boolean {
  return reserva.jaComecou || reserva.itens.some((i) => Date.parse(i.inicio) <= agora.getTime());
}

/** O erro do cancelar é a recusa da 0039? A tela relê em vez de só avisar. */
export function recusadaPorJaComecou(e: unknown): boolean {
  return codigoErro(e) === CODIGO_RESERVA_JA_COMECOU;
}

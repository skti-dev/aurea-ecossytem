import type { StatusReserva } from "@prisma/client";
import type { TipoEventoNotificacao } from "@aurea/contracts";

/**
 * O que o worker precisa saber da reserva para decidir se um e-mail ao CLIENTE ainda faz sentido (0038). Sai da
 * reserva que o `RenderizarNotificacaoService` já lê por `{ id, tenantId }` — nenhuma consulta nova.
 */
export interface SituacaoDoAtendimento {
  status: StatusReserva;
  /** Menor `inicio` dos itens — a âncora do lembrete. `null` = reserva sem itens (não acontece pelo fluxo). */
  primeiroInicio: Date | null;
  /** Maior `fim` dos itens — quando o atendimento terminou. */
  ultimoFim: Date | null;
}

export type MotivoDescarte = "atendimento_passou" | "reserva_nao_confirmada";

/**
 * Decide, NO ENVIO, se o e-mail ao cliente perdeu o sentido (0038, #214, #129). Pura.
 *
 * O lembrete é um job com `delay`; se o worker não consome quando o prazo vence (processo parado, deploy, Redis fora), o
 * BullMQ promove todos os vencidos quando ele volta — sem esta conferência, sairiam e-mails de atendimentos que já
 * aconteceram. Só o worker vê o atraso, seja qual for a causa.
 *
 * | Tipo | Exige `confirmada` | Descarta por tempo |
 * |------|--------------------|--------------------|
 * | lembrete | sim | o atendimento COMEÇOU (`agora >= primeiroInicio`) |
 * | confirmacao, reagendamento | sim | o atendimento TERMINOU (`agora >= ultimoFim`) |
 * | cancelamento | não | o atendimento TERMINOU |
 * | reembolso | não | nunca — é dinheiro devolvido |
 *
 * Confirmação, remarcação e cancelamento olham o FIM, não o início (CR3): com antecedência mínima 0 h e hold de 5 min,
 * quem confirma ou paga com o horário já iniciado ainda precisa da confirmação e do link.
 *
 * ⚠️ PREMISSA DE ORDEM (G2): todo `aoConfirmar`/`aoReagendar` enfileira DEPOIS do commit
 * (`confirmarReservaDoHold.ts`, `FinalizarPagamentoService.aposConfirmar`), então o worker já lê `confirmada`. Um
 * enfileiramento dentro da transação faria a confirmação ler `hold` e ser descartada em silêncio.
 */
export function motivoDescarte(
  tipo: TipoEventoNotificacao,
  situacao: SituacaoDoAtendimento,
  agora: Date
): MotivoDescarte | null {
  const agoraMs = agora.getTime();
  const comecou = situacao.primeiroInicio !== null && agoraMs >= situacao.primeiroInicio.getTime();
  const terminou = situacao.ultimoFim !== null && agoraMs >= situacao.ultimoFim.getTime();
  const confirmada = situacao.status === "confirmada";

  // Sem `default`: um tipo novo de e-mail ao cliente quebra o typecheck aqui até alguém decidir a regra dele.
  switch (tipo) {
    case "lembrete":
      if (!confirmada) return "reserva_nao_confirmada";
      return comecou ? "atendimento_passou" : null;
    case "confirmacao":
    case "reagendamento":
      if (!confirmada) return "reserva_nao_confirmada";
      return terminou ? "atendimento_passou" : null;
    case "cancelamento":
      return terminou ? "atendimento_passou" : null;
    case "reembolso":
      return null;
  }
}

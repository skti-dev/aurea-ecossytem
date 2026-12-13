import { inject, injectable } from "tsyringe";
import type { SituacaoContestacao } from "@prisma/client";
import { MotivoContestacao } from "@aurea/contracts";
import { obterStripe } from "../../../../shared/infra/stripe/StripeClient";
import type { Relogio } from "../../motor/Relogio";
import { EscritorPagamentoReserva } from "./EscritorPagamentoReserva";

/**
 * Mapeia o `status` da disputa no Stripe para a nossa situação (agendamento/0030, T6). Pura.
 *
 * - `warning_needs_response|warning_under_review` ⇒ `consulta`: pré-disputa do banco; não bloqueia o reembolso
 *   INTEGRAL (que a encerra sem tarifa), só o parcial (rev. 2, I3 do Stripe; rodada 2 do guard);
 * - `needs_response|under_review` ⇒ `aberta`; `won` ⇒ `ganha`; `lost` ⇒ `perdida`;
 *   `warning_closed|prevented` ⇒ `encerrada`;
 * - desconhecido ⇒ `aberta` (fail-safe: bloqueia o reembolso automático, H7) — o chamador loga.
 */
export function situacaoDaContestacao(status: string): { situacao: SituacaoContestacao; conhecido: boolean } {
  switch (status) {
    case "warning_needs_response":
    case "warning_under_review":
      return { situacao: "consulta", conhecido: true };
    case "needs_response":
    case "under_review":
      return { situacao: "aberta", conhecido: true };
    case "won":
      return { situacao: "ganha", conhecido: true };
    case "lost":
      return { situacao: "perdida", conhecido: true };
    case "warning_closed":
    case "prevented":
      return { situacao: "encerrada", conhecido: true };
    default:
      return { situacao: "aberta", conhecido: false };
  }
}

/** O `reason` do Stripe numa lista fechada; o resto vira `outro`. Nada livre do corpo chega ao banco. */
export function motivoDaContestacao(reason: unknown): MotivoContestacao {
  const lido = MotivoContestacao.safeParse(reason);
  return lido.success ? lido.data : "outro";
}

export type DesfechoContestacao = "registrada" | "ignorada";

/**
 * Relê UMA disputa no Stripe e grava o estado dela (agendamento/0030, #137). Usado pelo webhook Connect e pelo job.
 *
 * INVARIANTE 1: o chamador já achou a sessão NO NOSSO BANCO por `{ tenantId, stripeContaId, paymentIntentId }`; a
 * releitura usa o `acct_` gravado na sessão e só aceita a disputa com o MESMO id e o MESMO `payment_intent` da
 * sessão. A metadata nunca é lida.
 *
 * Depois de gravar: disputa ganha/encerrada ⇒ a devolução que ela travou volta a andar (`reabrirReembolso`);
 * perdida ⇒ a falha sai das pendências (o cliente já recebeu pelo banco).
 */
@injectable()
export class AtualizarContestacaoService {
  constructor(
    @inject(EscritorPagamentoReserva) private readonly escritor: EscritorPagamentoReserva,
    @inject("Relogio") private readonly relogio: Relogio
  ) {}

  async execute(e: {
    tenantId: string;
    sessao: { id: string; stripeContaId: string; paymentIntentId: string | null };
    disputaId: string;
    timeoutMs: number;
  }): Promise<DesfechoContestacao> {
    if (!e.sessao.paymentIntentId) return "ignorada";
    const disputa = await obterStripe().disputes.retrieve(
      e.disputaId,
      {},
      { stripeAccount: e.sessao.stripeContaId, timeout: e.timeoutMs, maxNetworkRetries: 0 }
    );
    const piLido =
      typeof disputa.payment_intent === "string" ? disputa.payment_intent : (disputa.payment_intent?.id ?? null);
    if (disputa.id !== e.disputaId || piLido !== e.sessao.paymentIntentId) {
      console.error(
        `[pagamentos] disputa relida não confere com a sessão ${e.sessao.id} (tenant ${e.tenantId}); ignorada.`
      );
      return "ignorada";
    }

    const { situacao, conhecido } = situacaoDaContestacao(disputa.status);
    if (!conhecido) {
      console.warn(`[pagamentos] status de disputa desconhecido "${String(disputa.status).slice(0, 40)}"; tratado como aberta.`);
    }
    const agora = this.relogio.agora();
    const encerrada = situacao !== "aberta" && situacao !== "consulta";
    const dueBy = disputa.evidence_details?.due_by ?? null;
    await this.escritor.registrarContestacao(
      e.tenantId,
      e.sessao.id,
      {
        stripeContaId: e.sessao.stripeContaId,
        stripeDisputeId: disputa.id,
        situacao,
        statusStripe: String(disputa.status).slice(0, 40),
        motivo: motivoDaContestacao(disputa.reason),
        valorCentavos: disputa.amount,
        prazoRespostaEm: dueBy ? new Date(dueBy * 1000) : null,
        abertaEm: new Date(disputa.created * 1000),
        encerradaEm: encerrada ? agora : null
      },
      agora
    );

    if (situacao === "ganha" || situacao === "encerrada") {
      await this.escritor.reabrirReembolso(e.tenantId, e.sessao.id, agora);
    } else if (situacao === "perdida") {
      await this.escritor.encerrarFalhaPorContestacaoPerdida(e.tenantId, e.sessao.id);
    }
    return "registrada";
  }
}

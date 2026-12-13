import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import { AppError } from "../../../../shared/errors/AppError";
import { obterStripe } from "../../../../shared/infra/stripe/StripeClient";
import type { Relogio } from "../../motor/Relogio";
import { EscritorPagamentoReserva } from "./EscritorPagamentoReserva";
import { erroContaInacessivel, mensagemStripe } from "../../../../shared/infra/stripe/errosStripe";
import { TIMEOUT_REEMBOLSO_PAINEL_MS } from "./constantes";

/**
 * `POST /modules/agendamento/pagamentos/sessoes/:sessaoId/reembolso-manual` (agendamento/0029, T14; rodada 3,
 * R3-5 da api × R3-2 do guard). O dono diz "já devolvi pelo Stripe" num reembolso que falhou.
 *
 * 1. Conta ACESSÍVEL ⇒ confere no Stripe: achou uma devolução do total ⇒ adota (e o 1% volta, porque há
 *    prova); não achou ⇒ `409 REEMBOLSO_NAO_ENCONTRADO`.
 * 2. Conta INACESSÍVEL (desconectada: nenhum evento chega mais) ⇒ registra a declaração (quem e quando), tira
 *    o aviso e NÃO devolve o 1% — declaração sem prova não move dinheiro da plataforma. Senão o lojista
 *    poderia forçar a falha (desconectando) e declarar.
 */
@injectable()
export class ReembolsoManualService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject(EscritorPagamentoReserva) private readonly escritor: EscritorPagamentoReserva,
    @inject("Relogio") private readonly relogio: Relogio
  ) {}

  async execute({
    tenantId,
    sessaoId,
    userId
  }: {
    tenantId: string;
    sessaoId: string;
    userId: string;
  }): Promise<{ reembolsoConferido: boolean }> {
    const sessao = await this.prisma.sessaoPagamento.findFirst({ where: { id: sessaoId, tenantId } });
    if (!sessao) throw new AppError("Pagamento não encontrado.", 404, "PAGAMENTO_NOT_FOUND");
    if (sessao.status !== "reembolso_falhou") {
      throw new AppError("Este reembolso não está pendente.", 409, "REEMBOLSO_NAO_PENDENTE");
    }
    // 0030 (rodada 2 do guard): a falha por CONTESTAÇÃO não se resolve com "já devolvi" — a devolução espera o
    // resultado da disputa (ganha ⇒ volta a andar sozinha; perdida ⇒ o banco já devolveu). Uma devolução manual
    // menor feita no meio não seria adotada, e a reabertura devolveria de novo.
    if (sessao.reembolsoFalha === "contestada" || sessao.reembolsoFalha === "contestacao_perdida") {
      throw new AppError(
        "Este pagamento está em contestação. Aguarde o resultado antes de devolver.",
        409,
        "REEMBOLSO_EM_CONTESTACAO"
      );
    }
    const agora = this.relogio.agora();

    // A conta já é sabidamente inacessível pelo NOSSO banco (desconectada, sem acesso, ou trocada numa
    // reconexão): não há o que conferir no Stripe.
    const conta = await this.prisma.contaRecebimento.findUnique({
      where: { tenantId },
      select: { stripeContaId: true, desconectadaEm: true, semAcessoDesde: true }
    });
    let contaAcessivel =
      !!conta &&
      conta.stripeContaId === sessao.stripeContaId &&
      conta.desconectadaEm === null &&
      conta.semAcessoDesde === null;
    let achou = false;
    if (contaAcessivel && sessao.paymentIntentId) {
      try {
        const lista = await obterStripe().refunds.list(
          { payment_intent: sessao.paymentIntentId, limit: 10 },
          { stripeAccount: sessao.stripeContaId, timeout: TIMEOUT_REEMBOLSO_PAINEL_MS, maxNetworkRetries: 0 }
        );
        const devolvido = lista.data
          .filter((r) => r.status === "succeeded" || r.status === "pending")
          .reduce((s, r) => s + r.amount, 0);
        // 0030: o alvo é o valor DEVIDO — o preço na parcial do cliente, o total nos demais (I3 da api).
        achou = devolvido >= (sessao.reembolsoValorCentavos ?? sessao.totalCentavos);
      } catch (erro) {
        if (!erroContaInacessivel(erro)) {
          console.warn(`[pagamentos] conferência do reembolso manual falhou: ${mensagemStripe(erro)}`);
          throw new AppError(
            "Não conseguimos conferir no Stripe agora. Tente de novo em instantes.",
            503,
            "PAGAMENTO_INDISPONIVEL"
          );
        }
        contaAcessivel = false;
      }
    }

    if (contaAcessivel && sessao.paymentIntentId) {
      if (!achou) {
        throw new AppError(
          "Não achamos a devolução no seu Stripe. Confira lá e tente de novo.",
          409,
          "REEMBOLSO_NAO_ENCONTRADO"
        );
      }
      const n = await this.escritor.reembolsoExterno(tenantId, sessao.id, { reembolsoId: null, agora });
      if (n === 1) await this.escritor.pedirDevolucaoTarifa(tenantId, sessao.id);
      return { reembolsoConferido: true };
    }

    const n = await this.escritor.reembolsoManual(tenantId, sessao.id, { userId, agora });
    if (n !== 1) throw new AppError("Este reembolso não está pendente.", 409, "REEMBOLSO_NAO_PENDENTE");
    return { reembolsoConferido: false };
  }
}

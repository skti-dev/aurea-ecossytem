import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import { obterStripe } from "../../../../shared/infra/stripe/StripeClient";
import type { Relogio } from "../../motor/Relogio";
import { EscritorPagamentoReserva } from "./EscritorPagamentoReserva";
import { mensagemStripe } from "../../../../shared/infra/stripe/errosStripe";

/**
 * Devolve o 1% da plataforma de uma sessão reembolsada (agendamento/0029, T12; rodada 3, R3-5 da api).
 *
 * Em cobrança direta a tarifa da plataforma NÃO volta sozinha num reembolso (docs.stripe.com/connect/
 * direct-charges): o nosso `refunds.create` passa `refund_application_fee: true`, mas um reembolso feito
 * pelo lojista no dashboard dele não. Então: lê a tarifa na conta da PLATAFORMA e devolve o que faltar,
 * com chave `aurea-taxa:<sessaoId>`. Chamado pelo job (que retenta) e, de passagem, pelo reembolso.
 *
 * ⚠️ Só roda com `tarifaPlataformaPendente`, que o escritor só marca com um reembolso LIDO no Stripe — nunca
 * pela declaração manual do dono (guard R3-2).
 */
@injectable()
export class DevolverTarifaPlataformaService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject(EscritorPagamentoReserva) private readonly escritor: EscritorPagamentoReserva,
    @inject("Relogio") private readonly relogio: Relogio
  ) {}

  async execute({
    tenantId,
    sessaoId,
    timeoutMs
  }: {
    tenantId: string;
    sessaoId: string;
    timeoutMs: number;
  }): Promise<"devolvida" | "nada" | "falhou"> {
    const sessao = await this.prisma.sessaoPagamento.findFirst({
      where: { id: sessaoId, tenantId, tarifaPlataformaPendente: true }
    });
    if (!sessao?.paymentIntentId) return "nada";

    const stripe = obterStripe();
    try {
      const pi = await stripe.paymentIntents.retrieve(
        sessao.paymentIntentId,
        { expand: ["latest_charge"] },
        { stripeAccount: sessao.stripeContaId, timeout: timeoutMs, maxNetworkRetries: 0 }
      );
      const cobranca = typeof pi.latest_charge === "object" ? pi.latest_charge : null;
      const tarifa = cobranca?.application_fee;
      const tarifaId = typeof tarifa === "string" ? tarifa : (tarifa?.id ?? null);
      if (!tarifaId) {
        // Sem tarifa na cobrança: não há o que devolver.
        await this.escritor.concluirDevolucaoTarifa(tenantId, sessao.id, this.relogio.agora());
        return "devolvida";
      }

      // A tarifa mora na conta da PLATAFORMA: sem `stripeAccount`.
      const opcoes = { timeout: timeoutMs, maxNetworkRetries: 0 };
      const fee = await stripe.applicationFees.retrieve(tarifaId, {}, opcoes);
      const falta = fee.amount - fee.amount_refunded;
      if (falta > 0) {
        await stripe.applicationFees.createRefund(
          tarifaId,
          { amount: falta },
          { ...opcoes, idempotencyKey: `aurea-taxa:${sessao.id}` }
        );
      }
      await this.escritor.concluirDevolucaoTarifa(tenantId, sessao.id, this.relogio.agora());
      return "devolvida";
    } catch (erro) {
      console.warn(
        `[pagamentos] falha ao devolver a tarifa da plataforma (sessão ${sessao.id}): ${mensagemStripe(erro)}`
      );
      return "falhou";
    }
  }
}

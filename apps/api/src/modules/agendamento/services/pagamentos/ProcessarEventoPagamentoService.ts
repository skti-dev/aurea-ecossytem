import { inject, injectable } from "tsyringe";
import type { PrismaClient, SessaoPagamento } from "@prisma/client";
import { AppError } from "../../../../shared/errors/AppError";
import { obterStripe } from "../../../../shared/infra/stripe/StripeClient";
import {
  ehEventoDeContestacao,
  type EntradaEventoPagamento,
  type ProcessadorPagamentoConnect,
  type ResultadoPagamentoConnect
} from "../../../../core/recebimentos/ProcessadorPagamentoConnect";
import { AtualizarContestacaoService } from "./AtualizarContestacaoService";
import type { Relogio } from "../../motor/Relogio";
import { EscritorPagamentoReserva } from "./EscritorPagamentoReserva";
import { FinalizarPagamentoService, type DesfechoFinalizacao } from "./FinalizarPagamentoService";
import { esperaPorSaldoMs } from "./constantes";

/**
 * A implementação do agendamento para os eventos de PAGAMENTO do webhook Connect (agendamento/0029, T8).
 *
 * INVARIANTE 1: procura no NOSSO banco ANTES de qualquer chamada ao Stripe — sessão por `{ tenantId,
 * stripeContaId: event.account, id }`. Não achou ⇒ `sem_pagamento`, sem escrita e sem chamada (as sessões e
 * reembolsos que o próprio lojista faz no dashboard dele chegam aqui, D1). Achou ⇒ relê no Stripe com o
 * `acct_` gravado e decide pelo objeto relido.
 *
 * O reembolso NÃO é pedido daqui (orçamento de 8 s do webhook): fica para o job.
 */
@injectable()
export class ProcessarEventoPagamentoService implements ProcessadorPagamentoConnect {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject(EscritorPagamentoReserva) private readonly escritor: EscritorPagamentoReserva,
    @inject(FinalizarPagamentoService) private readonly finalizar: FinalizarPagamentoService,
    @inject("Relogio") private readonly relogio: Relogio,
    @inject(AtualizarContestacaoService) private readonly contestacoes: AtualizarContestacaoService
  ) {}

  async processar(e: EntradaEventoPagamento): Promise<ResultadoPagamentoConnect> {
    if (e.tipo.startsWith("checkout.session.")) return this.checkout(e);
    if (e.tipo === "charge.refunded") return this.cobrancaReembolsada(e);
    // 0030: ANTES do ramo final, que manda todo o resto para `reembolso()` (M1 da api).
    if (ehEventoDeContestacao(e.tipo)) return this.contestacao(e);
    return this.reembolso(e);
  }

  /**
   * 0030 (#137): `charge.dispute.*`. O `payment_intent` do corpo é SÓ pré-filtro: não achou sessão nossa daquele
   * tenant e daquela conta ⇒ `sem_pagamento`, zero chamadas (disputa de venda que o lojista faz por fora no mesmo
   * Stripe). Achou ⇒ relê a disputa com o `acct_` da sessão e confere o PI (`AtualizarContestacaoService`).
   */
  private async contestacao(e: EntradaEventoPagamento): Promise<ResultadoPagamentoConnect> {
    if (!e.paymentIntentDoCorpo) return "ignorado";
    const sessao = await this.prisma.sessaoPagamento.findFirst({
      where: { tenantId: e.tenantId, stripeContaId: e.stripeContaId, paymentIntentId: e.paymentIntentDoCorpo },
      select: { id: true, stripeContaId: true, paymentIntentId: true }
    });
    if (!sessao) return "sem_pagamento";
    const d = await this.contestacoes.execute({
      tenantId: e.tenantId,
      sessao,
      disputaId: e.objetoId,
      timeoutMs: e.timeoutMs
    });
    return d === "registrada" ? "contestacao_registrada" : "ignorado";
  }

  private async checkout(e: EntradaEventoPagamento): Promise<ResultadoPagamentoConnect> {
    const sessao = await this.prisma.sessaoPagamento.findFirst({
      where: { tenantId: e.tenantId, stripeContaId: e.stripeContaId, checkoutSessionId: e.objetoId },
      select: { id: true }
    });
    if (!sessao) return "sem_pagamento";
    const d = await this.finalizar.execute({
      tenantId: e.tenantId,
      sessaoId: sessao.id,
      origem: "webhook",
      timeoutMs: e.timeoutMs
    });
    return this.traduzir(d);
  }

  /** `refund.updated` / `refund.failed`: relê o reembolso e fecha a sessão. */
  private async reembolso(e: EntradaEventoPagamento): Promise<ResultadoPagamentoConnect> {
    const sessao = await this.prisma.sessaoPagamento.findFirst({
      where: { tenantId: e.tenantId, stripeContaId: e.stripeContaId, reembolsoId: e.objetoId }
    });
    if (!sessao) return "sem_pagamento";

    const r = await obterStripe().refunds.retrieve(
      e.objetoId,
      {},
      { stripeAccount: sessao.stripeContaId, timeout: e.timeoutMs, maxNetworkRetries: 0 }
    );
    if (r.id !== e.objetoId) return "ignorado";
    const agora = this.relogio.agora();

    if (r.status === "succeeded" && sessao.status === "reembolso_pendente") {
      await this.escritor.concluirReembolso(e.tenantId, sessao.id, { reembolsoId: r.id, externo: false, agora });
      await this.escritor.pedirDevolucaoTarifa(e.tenantId, sessao.id);
    } else if (r.status === "failed" || r.status === "canceled") {
      if (sessao.status === "reembolsada") {
        // Um reembolso `succeeded` pode falhar depois (até 30 dias): volta a pendente, chave nova.
        await this.escritor.reembolsoFalhouDepois(e.tenantId, sessao.id, agora);
      } else if (sessao.status === "reembolso_pendente") {
        if (r.failure_reason === "charge_for_pending_refund_disputed") {
          // 0030: a cobrança foi contestada com o reembolso pendente — a devolução segue pela disputa.
          await this.escritor.falharReembolso(e.tenantId, sessao.id, "contestada");
        } else if (r.failure_reason === "insufficient_funds") {
          await this.escritor.adiarReembolso(e.tenantId, sessao.id, {
            proximaTentativaEm: new Date(agora.getTime() + esperaPorSaldoMs(sessao.reembolsoTentativas)),
            falha: "saldo",
            zerarReembolsoId: true
          });
        } else {
          await this.escritor.falharReembolso(e.tenantId, sessao.id, "recusado_pelo_stripe");
        }
      }
    }
    return "reembolso_atualizado";
  }

  /**
   * `charge.refunded`: o lojista devolveu pelo Stripe dele. O `payment_intent` do corpo é SÓ pré-filtro (não
   * achou ⇒ zero chamadas); a decisão sai da cobrança RELIDA, com o PI da releitura conferido contra o da
   * sessão e `refunded: true` (parcial não marca; guard R2-7 / R3-5).
   */
  private async cobrancaReembolsada(e: EntradaEventoPagamento): Promise<ResultadoPagamentoConnect> {
    if (!e.paymentIntentDoCorpo) return "ignorado";
    const sessao = await this.prisma.sessaoPagamento.findFirst({
      where: { tenantId: e.tenantId, stripeContaId: e.stripeContaId, paymentIntentId: e.paymentIntentDoCorpo }
    });
    if (!sessao) return "sem_pagamento";

    const cobranca = await obterStripe().charges.retrieve(
      e.objetoId,
      {},
      { stripeAccount: sessao.stripeContaId, timeout: e.timeoutMs, maxNetworkRetries: 0 }
    );
    const piLido =
      typeof cobranca.payment_intent === "string" ? cobranca.payment_intent : (cobranca.payment_intent?.id ?? null);
    if (piLido !== sessao.paymentIntentId || !cobranca.refunded) return "ignorado";
    if (!podeMarcarExterno(sessao)) return "reembolso_atualizado";

    const tinhaMotivo = sessao.motivoReembolso !== null;
    const n = await this.escritor.reembolsoExterno(e.tenantId, sessao.id, {
      reembolsoId: null,
      agora: this.relogio.agora(),
      // 0030 (M7 da api): devolveu TUDO sobre um pedido parcial ⇒ o resumo e o e-mail dizem integral.
      integral: cobranca.amount_refunded >= sessao.totalCentavos
    });
    // O 1% volta quando a devolução era DEVIDA por nós (G1 e falhas); a devolução espontânea do lojista numa
    // reserva confirmada é decisão dele, e a tarifa fica.
    if (n === 1 && tinhaMotivo) {
      await this.escritor.pedirDevolucaoTarifa(e.tenantId, sessao.id);
    }
    return "reembolso_atualizado";
  }

  private traduzir(d: DesfechoFinalizacao): ResultadoPagamentoConnect {
    switch (d) {
      case "ocupado":
        // Outra finalização segura a trava: a rota devolve a reivindicação do ledger e o Stripe reentrega.
        throw new AppError("Pagamento em processamento.", 503, "PAGAMENTO_OCUPADO");
      case "conta_inacessivel":
      case "nada":
        return "ignorado";
      default:
        return d;
    }
  }
}

function podeMarcarExterno(sessao: SessaoPagamento): boolean {
  return (
    sessao.reembolsoId === null &&
    ["paga", "reembolso_pendente", "reembolso_falhou"].includes(sessao.status)
  );
}

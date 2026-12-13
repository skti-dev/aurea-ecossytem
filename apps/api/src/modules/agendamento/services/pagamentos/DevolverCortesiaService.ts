import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import type { PagamentoResumo } from "@aurea/contracts";
import { AppError } from "../../../../shared/errors/AppError";
import { obterStripe } from "../../../../shared/infra/stripe/StripeClient";
import { erroContaInacessivel, mensagemStripe } from "../../../../shared/infra/stripe/errosStripe";
import type { Relogio } from "../../motor/Relogio";
import { ObterConfigService } from "../config/ObterConfigService";
import { EscritorPagamentoReserva } from "./EscritorPagamentoReserva";
import { ReembolsarSessaoService } from "./ReembolsarSessaoService";
import { lerPagamentoResumo } from "./montarPagamentoResumo";
import { TIMEOUT_REEMBOLSO_PAINEL_MS } from "./constantes";

/** Reembolsos que devolveram (ou ainda vão devolver) dinheiro: um `failed`/`canceled` não devolveu nada. */
const REEMBOLSO_VIVO = new Set(["succeeded", "pending", "requires_action"]);

const SEM_DEVOLUCAO = "Este pagamento não pode mais receber devolução pelo Aurea.";

function indisponivel(mensagem: string): AppError {
  return new AppError(mensagem, 409, "DEVOLUCAO_INDISPONIVEL");
}

function emContestacao(): AppError {
  return new AppError(
    "Este pagamento teve contestação no banco ou cartão do cliente; a devolução segue por lá.",
    409,
    "REEMBOLSO_EM_CONTESTACAO"
  );
}

function contaInacessivel(): AppError {
  return indisponivel("Sua conta do Stripe não está acessível pelo Aurea. Faça a devolução pelo painel do Stripe.");
}

/**
 * `POST /modules/agendamento/reservas/:reservaId/pagamento/devolver` (agendamento/0050, #141) — a devolução de
 * CORTESIA: o dono devolve, com o valor que escolher (até o preço dos serviços, limitado ao total pago), uma reserva
 * paga que o cliente cancelou fora do prazo (a 0030 a deixa cancelada com a sessão ainda `paga`).
 *
 * 1. Lê tudo pelo tenant do USUÁRIO: reserva (`404` indistinto), pagamento, sessão paga, contestações.
 * 2. Recusa sem escrever: reserva não cancelada, sem pagamento, sessão que não está `paga` ou sem `payment_intent`
 *    (`409 DEVOLUCAO_INDISPONIVEL`); QUALQUER contestação (`409 REEMBOLSO_EM_CONTESTACAO`, AJ-2); valor acima do teto
 *    (`400 DEVOLUCAO_ACIMA_DO_PRECO`).
 * 3. Confere no Stripe, com o `acct_` da sessão, se já houve devolução por fora (AJ-1): a parcial feita no painel do
 *    Stripe não chega ao nosso banco, e o reembolso adotaria a antiga como se fosse esta. Já houve ⇒
 *    `409 DEVOLUCAO_JA_FEITA_NO_STRIPE`; conta inacessível ⇒ `409 DEVOLUCAO_INDISPONIVEL`; Stripe fora ⇒ `503`.
 * 4. Grava pelo escritor único (transição condicional: o segundo clique perde) e tenta o Stripe na hora, fail-open
 *    (o job da 0029 conclui), como o cancelamento pelo lojista.
 */
@injectable()
export class DevolverCortesiaService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject(EscritorPagamentoReserva) private readonly escritor: EscritorPagamentoReserva,
    @inject(ReembolsarSessaoService) private readonly reembolsar: ReembolsarSessaoService,
    @inject(ObterConfigService) private readonly obterConfig: ObterConfigService,
    @inject("Relogio") private readonly relogio: Relogio
  ) {}

  async execute({
    tenantId,
    reservaId,
    valorCentavos
  }: {
    tenantId: string;
    reservaId: string;
    valorCentavos: number;
  }): Promise<PagamentoResumo> {
    if (!tenantId) throw new Error("tenantId obrigatório para a devolução de cortesia.");

    const reserva = await this.prisma.reserva.findFirst({
      where: { id: reservaId, tenantId },
      select: { status: true }
    });
    if (!reserva) throw new AppError("Reserva não encontrada.", 404, "RESERVA_NOT_FOUND");

    const pagamento = await this.prisma.pagamentoReserva.findFirst({
      where: { reservaId, tenantId },
      select: { status: true, sessaoPagaId: true, valorServicosCentavos: true }
    });
    if (!pagamento || pagamento.status !== "pago" || !pagamento.sessaoPagaId) {
      throw indisponivel("Esta reserva não tem pagamento online para devolver.");
    }
    if (reserva.status !== "cancelada") {
      throw indisponivel("A devolução por aqui é só para reserva cancelada sem devolução.");
    }
    const sessaoId = pagamento.sessaoPagaId;
    const sessao = await this.prisma.sessaoPagamento.findFirst({
      where: { id: sessaoId, tenantId },
      select: { status: true, totalCentavos: true, paymentIntentId: true, stripeContaId: true, reembolsoId: true }
    });
    if (!sessao || sessao.status !== "paga" || sessao.reembolsoId !== null || !sessao.paymentIntentId) {
      throw indisponivel(SEM_DEVOLUCAO);
    }
    if (await this.contestada(tenantId, sessaoId)) throw emContestacao();

    const teto = Math.min(pagamento.valorServicosCentavos, sessao.totalCentavos);
    if (valorCentavos > teto) {
      throw new AppError("O valor passa do preço dos serviços.", 400, "DEVOLUCAO_ACIMA_DO_PRECO");
    }

    await this.conferirStripe(tenantId, sessao.stripeContaId, sessao.paymentIntentId);

    const ok = await this.escritor.devolverCortesia({
      tenantId,
      reservaId,
      sessaoId,
      valorCentavos,
      agora: this.relogio.agora()
    });
    if (!ok) {
      // Corrida: outro clique (ou uma contestação que chegou agora) passou na frente.
      if (await this.contestada(tenantId, sessaoId)) throw emContestacao();
      throw indisponivel(SEM_DEVOLUCAO);
    }

    try {
      await this.reembolsar.execute({ tenantId, sessaoId, timeoutMs: TIMEOUT_REEMBOLSO_PAINEL_MS });
    } catch (erro) {
      console.warn(`[pagamentos] devolução de cortesia ficou para o job (sessão ${sessaoId}): ${mensagemStripe(erro)}`);
    }

    const tz = (await this.obterConfig.execute({ tenantId })).timezone;
    const resumo = await lerPagamentoResumo(this.prisma, tenantId, reservaId, "painel", tz);
    if (!resumo) throw indisponivel(SEM_DEVOLUCAO);
    return resumo;
  }

  /** 0050 (AJ-2): QUALQUER contestação, em qualquer situação, barra a cortesia. Por `tenantId`. */
  private async contestada(tenantId: string, sessaoId: string): Promise<boolean> {
    const n = await this.prisma.contestacaoPagamento.count({ where: { tenantId, sessaoId } });
    return n > 0;
  }

  /**
   * 0050 (AJ-1): já houve devolução desta cobrança pelo painel do Stripe? A conta é a gravada na SESSÃO (0029), e só
   * é usada se ainda é a conta do tenant e está acessível pelo nosso banco.
   */
  private async conferirStripe(tenantId: string, stripeContaId: string, paymentIntentId: string): Promise<void> {
    const conta = await this.prisma.contaRecebimento.findUnique({
      where: { tenantId },
      select: { stripeContaId: true, desconectadaEm: true, semAcessoDesde: true }
    });
    const acessivel =
      !!conta &&
      conta.stripeContaId === stripeContaId &&
      conta.desconectadaEm === null &&
      conta.semAcessoDesde === null;
    if (!acessivel) throw contaInacessivel();

    let vivos: number;
    try {
      const lista = await obterStripe().refunds.list(
        { payment_intent: paymentIntentId, limit: 10 },
        { stripeAccount: stripeContaId, timeout: TIMEOUT_REEMBOLSO_PAINEL_MS, maxNetworkRetries: 0 }
      );
      vivos = lista.data.filter((r) => REEMBOLSO_VIVO.has(r.status ?? "")).length;
    } catch (erro) {
      if (erroContaInacessivel(erro)) throw contaInacessivel();
      console.warn(`[pagamentos] conferência da devolução de cortesia falhou: ${mensagemStripe(erro)}`);
      throw new AppError(
        "Não conseguimos falar com o Stripe agora. Tente de novo em instantes.",
        503,
        "PAGAMENTO_INDISPONIVEL"
      );
    }
    if (vivos > 0) {
      throw new AppError(
        "Este pagamento já teve devolução pelo painel do Stripe. Se quiser devolver mais, faça por lá.",
        409,
        "DEVOLUCAO_JA_FEITA_NO_STRIPE"
      );
    }
  }
}

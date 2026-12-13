import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import type { ReservaPainel } from "@aurea/contracts";
import { AppError } from "../../../../shared/errors/AppError";
import type { HoldStore } from "../../../../shared/infra/contadores/HoldStore";
import { obterStripe } from "../../../../shared/infra/stripe/StripeClient";
import type { Relogio } from "../../motor/Relogio";
import { ObterConfigService } from "../config/ObterConfigService";
import { montarReservaPainel } from "./montarReservaPainel";
import { AgendarNotificacaoService } from "../notificacoes/AgendarNotificacaoService";
import { comPrazo } from "../../../../shared/infra/comPrazo";
import { PRAZO_ENFILEIRAR_POS_COMMIT_MS } from "../notificacoes/FilaNotificacoes";
import {
  CONTESTACAO_BLOQUEIA_INTEGRAL,
  EscritorPagamentoReserva,
} from "../pagamentos/EscritorPagamentoReserva";
import { FinalizarPagamentoService } from "../pagamentos/FinalizarPagamentoService";
import { ReembolsarSessaoService } from "../pagamentos/ReembolsarSessaoService";
import { comTravaDoPagamento } from "../pagamentos/travaPagamento";
import {
  erroDeRequisicaoInvalida,
  mensagemStripe,
} from "../../../../shared/infra/stripe/errosStripe";
import {
  TIMEOUT_EXPIRE_MS,
  TIMEOUT_REEMBOLSO_PAINEL_MS,
} from "../pagamentos/constantes";
import { erroReservaJaComecou, reservaJaComecou } from "./inicioDaReserva";

interface Entrada {
  tenantId: string;
  reservaId: string;
}

/**
 * Cancela uma reserva pelo painel do assinante (0004), por `id`. Vira status `cancelada` (libera os
 * horários dos itens — a ocupação só conta `confirmada`/hold ativo). Idempotente: cancelar uma já
 * cancelada não erra. Avisa o consumidor (`aoCancelar`, 0006) só quando a reserva estava CONFIRMADA —
 * um hold nunca confirmado não recebe e-mail. Usado pelo detalhe da reserva e pela folha de conflitos
 * de expediente (0017), que também lista holds.
 *
 * INVARIANTE 1: `findFirst({ id, tenantId })` — reserva de outro tenant → 404, nunca vaza.
 *
 * 0039: reserva NÃO cancelada cujo primeiro atendimento já começou ⇒ `409 RESERVA_JA_COMECOU`, antes de qualquer
 * leitura de pagamento ou escrita. Devolver dinheiro depois do início é pelo painel do Stripe (D6).
 *
 * 0029 — dinheiro (D6: cancelamento pelo LOJISTA reembolsa sempre, integralmente):
 * - reserva confirmada e PAGA ⇒ o cancelamento e o pedido de reembolso numa transação só (o cancelamento
 *   nunca fica sem o pedido registrado), e o reembolso sai na hora, fail-open (o job retenta);
 * - reserva em HOLD com o cliente pagando ⇒ encerra a sessão aberta no Stripe; se ela já tinha sido paga, o
 *   núcleo do Finalizar devolve com o motivo certo. Um QR de Pix gerado não pode ser revogado: se o cliente
 *   pagar depois, o Finalizar devolve (reserva cancelada).
 */
@injectable()
export class CancelarReservaPainelService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject(ObterConfigService)
    private readonly obterConfig: ObterConfigService,
    @inject(AgendarNotificacaoService)
    private readonly notificacoes: AgendarNotificacaoService,
    @inject(EscritorPagamentoReserva)
    private readonly escritor: EscritorPagamentoReserva,
    @inject(FinalizarPagamentoService)
    private readonly finalizar: FinalizarPagamentoService,
    @inject(ReembolsarSessaoService)
    private readonly reembolsar: ReembolsarSessaoService,
    @inject("HoldStore") private readonly holds: HoldStore,
    @inject("Relogio") private readonly relogio: Relogio,
  ) {}

  async execute({ tenantId, reservaId }: Entrada): Promise<ReservaPainel> {
    const reserva = await this.prisma.reserva.findFirst({
      where: { id: reservaId, tenantId },
      include: { itens: true },
    });
    if (!reserva) {
      throw new AppError("Reserva não encontrada.", 404, "RESERVA_NOT_FOUND");
    }

    const agora = this.relogio.agora();
    if (reserva.status !== "cancelada") {
      // 0039: o atendimento começou ⇒ ninguém cancela (nem reembolso, nem aviso). Antes de ler o pagamento.
      if (reservaJaComecou(reserva.itens, agora)) throw erroReservaJaComecou();

      const pagamento = await this.prisma.pagamentoReserva.findFirst({
        where: { reservaId, tenantId },
        select: { id: true, status: true, sessaoPagaId: true },
      });

      if (
        reserva.status === "confirmada" &&
        pagamento?.status === "pago" &&
        pagamento.sessaoPagaId
      ) {
        await this.cancelarPaga(tenantId, reservaId, pagamento.sessaoPagaId);
      } else if (
        reserva.status === "hold" &&
        pagamento?.status === "em_andamento"
      ) {
        await this.cancelarEmPagamento(tenantId, reservaId, pagamento.id);
      } else {
        const r = await this.prisma.reserva.updateMany({
          where: { id: reservaId, tenantId, status: { not: "cancelada" } },
          data: { status: "cancelada", expiraEm: null },
        });
        if (r.count === 1 && reserva.status === "confirmada")
          await this.avisar(tenantId, reservaId);
      }
    }

    const atual = await this.prisma.reserva.findFirst({
      where: { id: reservaId, tenantId },
      include: { itens: true },
    });
    const tz = (await this.obterConfig.execute({ tenantId })).timezone;
    return montarReservaPainel(this.prisma, tenantId, tz, atual ?? reserva, agora);
  }

  private async cancelarPaga(
    tenantId: string,
    reservaId: string,
    sessaoId: string,
  ): Promise<void> {
    const sessao = await this.prisma.sessaoPagamento.findFirst({
      where: { id: sessaoId, tenantId },
      select: { status: true },
    });
    if (sessao?.status !== "paga") {
      // Já devolvida (ex.: o lojista reembolsou pelo Stripe): só cancela.
      const r = await this.prisma.reserva.updateMany({
        where: { id: reservaId, tenantId, status: { not: "cancelada" } },
        data: { status: "cancelada", expiraEm: null },
      });
      if (r.count === 1) await this.avisar(tenantId, reservaId);
      return;
    }

    // 0030 (H7): com contestação aberta/perdida o dinheiro já está com o banco/cliente — cancela SEM reembolso
    // (devolver de novo pagaria duas vezes). A consulta (pré-disputa) não bloqueia o integral.
    if (await this.contestada(tenantId, sessaoId)) {
      const n = await this.escritor.cancelarPagoSemReembolso(tenantId, reservaId);
      if (n === 1) await this.avisar(tenantId, reservaId);
      return;
    }

    const ok = await this.escritor.solicitarReembolsoDoPago({
      tenantId,
      reservaId,
      sessaoId,
      agora: this.relogio.agora(),
    });
    if (!ok) {
      // Outro pedido cancelou antes: idempotente (duplo clique ⇒ um reembolso). 0030 (I4 da api): ou uma
      // contestação chegou na corrida e o filtro do escritor desfez a transação — aí cancela sem reembolso, em vez
      // de responder 200 com a reserva ainda confirmada.
      if (await this.contestada(tenantId, sessaoId)) {
        const n = await this.escritor.cancelarPagoSemReembolso(tenantId, reservaId);
        if (n === 1) await this.avisar(tenantId, reservaId);
      }
      return;
    }

    await this.avisar(tenantId, reservaId);
    try {
      await this.reembolsar.execute({
        tenantId,
        sessaoId,
        timeoutMs: TIMEOUT_REEMBOLSO_PAINEL_MS,
      });
    } catch (erro) {
      console.warn(
        `[pagamentos] reembolso do cancelamento ficou para o job (sessão ${sessaoId}): ${mensagemStripe(erro)}`,
      );
    }
  }

  /** 0030: há contestação aberta ou perdida na sessão? Por `tenantId`. */
  private async contestada(tenantId: string, sessaoId: string): Promise<boolean> {
    const n = await this.prisma.contestacaoPagamento.count({
      where: { tenantId, sessaoId, situacao: { in: [...CONTESTACAO_BLOQUEIA_INTEGRAL] } },
    });
    return n > 0;
  }

  /** ⚠️ Exige Redis (a trava do pagamento): fora do ar ⇒ o `tentarSegurar` rejeita e a rota responde erro. */
  private async cancelarEmPagamento(
    tenantId: string,
    reservaId: string,
    pagamentoId: string,
  ): Promise<void> {
    const r = await comTravaDoPagamento(this.holds, pagamentoId, () =>
      this.cancelarEmPagamentoComTrava(tenantId, reservaId, pagamentoId),
    ).catch((erro: unknown) => {
      if (erro instanceof AppError) throw erro;
      // Redis fora (a trava é fail-closed): 503 claro, e não um 500 genérico.
      console.warn(
        `[pagamentos] cancelamento de reserva em pagamento sem trava: ${mensagemStripe(erro)}`,
      );
      throw new AppError(
        "Não foi possível cancelar agora. Tente de novo em instantes.",
        503,
        "PAGAMENTO_INDISPONIVEL",
      );
    });
    if (!r.ok) {
      throw new AppError(
        "O pagamento desta reserva está sendo processado. Tente de novo em instantes.",
        409,
        "PAGAMENTO_EM_ANDAMENTO",
      );
    }
  }

  private async cancelarEmPagamentoComTrava(
    tenantId: string,
    reservaId: string,
    pagamentoId: string,
  ): Promise<void> {
    {
      // 1. Cancela a reserva PRIMEIRO: um pagamento que chegar depois cai em "reserva cancelada" e volta com o
      //    motivo do estabelecimento (rodada 3, R3-7 da api).
      await this.prisma.reserva.updateMany({
        where: { id: reservaId, tenantId, status: "hold" },
        data: { status: "cancelada", expiraEm: null },
      });

      // 2. A sessão aberta: expira; se já concluiu, o núcleo decide (devolve, porque a reserva é cancelada).
      const aberta = await this.prisma.sessaoPagamento.findFirst({
        where: { pagamentoId, tenantId, status: "aberta" },
        orderBy: { criadoEm: "desc" },
      });
      if (aberta?.checkoutSessionId) {
        try {
          await obterStripe().checkout.sessions.expire(
            aberta.checkoutSessionId,
            {},
            {
              stripeAccount: aberta.stripeContaId,
              timeout: TIMEOUT_EXPIRE_MS,
              maxNetworkRetries: 0,
            },
          );
          await this.escritor.encerrarSessao(tenantId, aberta.id);
        } catch (erro) {
          if (erroDeRequisicaoInvalida(erro)) {
            await this.finalizar.nucleo({
              tenantId,
              sessaoId: aberta.id,
              origem: "inline",
              timeoutMs: TIMEOUT_EXPIRE_MS,
            });
          } else {
            console.warn(
              `[pagamentos] expire no cancelamento falhou (sessão ${aberta.id}): ${mensagemStripe(erro)}`,
            );
          }
        }
      }
      const criando = await this.prisma.sessaoPagamento.findMany({
        where: { pagamentoId, tenantId, status: "criando" },
        select: { id: true },
      });
      for (const s of criando)
        await this.escritor.encerrarSessao(tenantId, s.id);

      // 3. Sem sessão viva (Pix com QR gerado continua vivo até vencer), o pagamento encerra.
      await this.escritor.encerrarPagamento(
        tenantId,
        pagamentoId,
        "reserva_cancelada",
        true,
      );
    }
  }

  private async avisar(tenantId: string, reservaId: string): Promise<void> {
    // core/0025 (D6): com prazo, como o `aoConfirmar` — a fila espera o Redis voltar, e a resposta não espera a fila.
    try {
      await comPrazo(this.notificacoes.aoCancelar(tenantId, reservaId), PRAZO_ENFILEIRAR_POS_COMMIT_MS, () =>
        console.warn(`[notificacao] cancelamento ainda enfileirando após o prazo (reserva ${reservaId}, tenant ${tenantId}).`)
      );
    } catch (e) {
      console.error(
        `[notificacao] falha ao enfileirar cancelamento: ${(e as Error).message}`,
      );
    }
  }
}

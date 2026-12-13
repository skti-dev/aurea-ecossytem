import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import type { ConfirmarReservaResponse } from "@aurea/contracts";
import { AppError } from "../../../../shared/errors/AppError";
import type { HoldStore } from "../../../../shared/infra/contadores/HoldStore";
import { obterStripe } from "../../../../shared/infra/stripe/StripeClient";
import type { Relogio } from "../../motor/Relogio";
import { ObterConfigService } from "../config/ObterConfigService";
import { AgendarNotificacaoService } from "../notificacoes/AgendarNotificacaoService";
import { conferirDonoDoHold } from "../reservas/conferirDonoDoHold";
import { posConfirmacao } from "../reservas/confirmarReservaDoHold";
import { montarReservaPublica } from "../reservas/montarReservaPublica";
import { OcupacaoEmDisputa, OcupacaoIndisponivel, erroDisputaNoProprioHold } from "../reservas/ocupacao";
import { EscritorPagamentoReserva, SESSOES_VIVAS } from "./EscritorPagamentoReserva";
import { FinalizarPagamentoService } from "./FinalizarPagamentoService";
import { OfertaPagamentoService } from "./OfertaPagamentoService";
import { hashConfere } from "./IniciarPagamentoService";
import { comTravaDoPagamento } from "./travaPagamento";
import { erroDeRequisicaoInvalida, mensagemStripe } from "../../../../shared/infra/stripe/errosStripe";
import { TIMEOUT_EXPIRE_MS } from "./constantes";

const indisponivel = () =>
  new AppError(
    "Não foi possível encerrar o pagamento online agora. Tente de novo em instantes.",
    503,
    "PAGAMENTO_INDISPONIVEL"
  );

/**
 * `POST public/:slug/reservas/:reservaId/pagamento/no-local` (agendamento/0029, plan T6): o cliente tentou
 * pagar e desistiu — confirma a reserva para pagar no local, com os dados JÁ gravados no pagamento.
 *
 * ⚠️ O modo obrigatório só é dispensado por ESTADO DO SERVIDOR (oferta nula: conta, ambiente, preço) —
 * nunca por um 503/429 ou erro do Stripe que o cliente viu (guard R2-1): senão provocar o erro viraria um
 * jeito de não pagar. Sem pagamento ⇒ `409 PAGAMENTO_INEXISTENTE` ("use o confirmar").
 *
 * Encerra a sessão viva ANTES (um QR de Pix gerado não pode ser revogado ⇒ 409) e confirma a reserva e
 * encerra o pagamento numa transação (`confirmarNoLocal`).
 */
@injectable()
export class PagarNoLocalService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject(EscritorPagamentoReserva) private readonly escritor: EscritorPagamentoReserva,
    @inject(FinalizarPagamentoService) private readonly finalizar: FinalizarPagamentoService,
    @inject(OfertaPagamentoService) private readonly ofertas: OfertaPagamentoService,
    @inject(ObterConfigService) private readonly obterConfig: ObterConfigService,
    @inject(AgendarNotificacaoService) private readonly notificacoes: AgendarNotificacaoService,
    @inject("HoldStore") private readonly holds: HoldStore,
    @inject("Relogio") private readonly relogio: Relogio
  ) {}

  async execute({
    tenantId,
    reservaId,
    segredoHold
  }: {
    tenantId: string;
    reservaId: string;
    segredoHold: string;
  }): Promise<ConfirmarReservaResponse> {
    const reserva = await this.prisma.reserva.findFirst({
      where: { id: reservaId, tenantId },
      include: { itens: true }
    });
    const pagamento = await this.prisma.pagamentoReserva.findFirst({ where: { reservaId, tenantId } });
    // Prova de posse ANTES de revelar qualquer coisa: sem ela, o mesmo 404 para "não existe" e "não é
    // seu" — e nada sobre ter ou não pagamento (achado dos testes HTTP; a situação faz igual).
    const dono =
      !!reserva &&
      ((!!pagamento && hashConfere(segredoHold, pagamento.segredoHash)) ||
        (await conferirDonoDoHold(this.holds, tenantId, reserva.itens, segredoHold)));
    if (!reserva || !dono) throw new AppError("Reserva não encontrada.", 404, "RESERVA_NOT_FOUND");
    if (!pagamento) {
      throw new AppError(
        "Não há pagamento para esta reserva. Confirme pela etapa de dados.",
        409,
        "PAGAMENTO_INEXISTENTE"
      );
    }

    const deps = {
      prisma: this.prisma,
      obterConfig: this.obterConfig,
      holds: this.holds,
      notificacoes: this.notificacoes
    };

    // Já confirmada (pago, ou no local numa chamada anterior): responde a reserva como está.
    if (reserva.status === "confirmada" && pagamento.status !== "em_andamento") {
      return posConfirmacaoSemEfeitos(this.prisma, this.obterConfig, tenantId, reservaId);
    }
    if (reserva.status !== "hold" || pagamento.status !== "em_andamento") {
      throw new AppError("A reserva expirou. Escolha o horário novamente.", 409, "HOLD_EXPIRADO");
    }

    // Estado do servidor, e só ele, dispensa o obrigatório.
    const { oferta } = await this.ofertas.execute({ tenantId, itens: reserva.itens });
    if (oferta?.modo === "obrigatorio") {
      throw new AppError(
        "Este estabelecimento pede o pagamento na hora de reservar.",
        409,
        "PAGAMENTO_OBRIGATORIO"
      );
    }

    const r = await comTravaDoPagamento(this.holds, pagamento.id, async () => {
      const viva = await this.prisma.sessaoPagamento.findFirst({
        where: { pagamentoId: pagamento.id, tenantId, status: { in: [...SESSOES_VIVAS] } },
        orderBy: { criadoEm: "desc" }
      });
      if (viva?.status === "processando") {
        throw new AppError(
          "Há um Pix aguardando pagamento. Pague pelo app do seu banco ou aguarde ele vencer.",
          409,
          "PAGAMENTO_EM_PROCESSAMENTO"
        );
      }
      if (viva?.status === "criando") {
        await this.escritor.encerrarSessao(tenantId, viva.id);
      }
      if (viva?.status === "aberta" && viva.checkoutSessionId) {
        try {
          await obterStripe().checkout.sessions.expire(
            viva.checkoutSessionId,
            {},
            { stripeAccount: viva.stripeContaId, timeout: TIMEOUT_EXPIRE_MS, maxNetworkRetries: 0 }
          );
          await this.escritor.encerrarSessao(tenantId, viva.id);
        } catch (erro) {
          if (!erroDeRequisicaoInvalida(erro)) {
            console.warn(`[pagamentos] expire no no-local falhou (sessão ${viva.id}): ${mensagemStripe(erro)}`);
            throw indisponivel();
          }
          // Já concluída ou expirada: o núcleo do Finalizar decide (a trava já é nossa).
          const d = await this.finalizar.nucleo({
            tenantId,
            sessaoId: viva.id,
            origem: "inline",
            timeoutMs: TIMEOUT_EXPIRE_MS
          });
          if (d === "pagamento_confirmado") return "pago" as const;
          if (d === "pagamento_pendente") {
            throw new AppError("Há um pagamento em processamento.", 409, "PAGAMENTO_EM_PROCESSAMENTO");
          }
          // Sem desfecho claro e a sessão ainda viva: não confirma no local por cima dela.
          const ainda = await this.prisma.sessaoPagamento.findFirst({
            where: { id: viva.id, tenantId },
            select: { status: true }
          });
          if (ainda && (SESSOES_VIVAS as readonly string[]).includes(ainda.status)) throw indisponivel();
        }
      }

      // 0034: a confirmação relê a ocupação sob a trava do profissional. Sobreposta ⇒ o horário já não é dele.
      let ok: boolean;
      try {
        ok = await this.escritor.confirmarNoLocal({
          tenantId,
          pagamentoId: pagamento.id,
          reservaId,
          consumidor: {
            nome: pagamento.consumidorNome,
            telefone: pagamento.consumidorTelefone,
            email: pagamento.consumidorEmail
          },
          agora: this.relogio.agora()
        });
      } catch (erro) {
        if (erro instanceof OcupacaoIndisponivel) ok = false;
        else if (erro instanceof OcupacaoEmDisputa) throw erroDisputaNoProprioHold();
        else throw erro;
      }
      if (!ok) {
        throw new AppError("A reserva expirou. Escolha o horário novamente.", 409, "HOLD_EXPIRADO");
      }
      return "no_local" as const;
    });
    if (!r.ok) {
      throw new AppError(
        "Seu pagamento está sendo processado. Aguarde um instante.",
        409,
        "PAGAMENTO_EM_ANDAMENTO"
      );
    }
    if (r.valor === "pago") {
      return posConfirmacaoSemEfeitos(this.prisma, this.obterConfig, tenantId, reservaId);
    }

    return posConfirmacao(deps, {
      tenantId,
      reservaId,
      segredoHold,
      consumidor: pagamento.consumidorId
        ? {
            id: pagamento.consumidorId,
            nome: pagamento.consumidorNome,
            telefone: pagamento.consumidorTelefone
          }
        : undefined
    });
  }
}

/** A resposta de uma reserva já confirmada por outro caminho (sem notificar de novo). */
async function posConfirmacaoSemEfeitos(
  prisma: PrismaClient,
  obterConfig: ObterConfigService,
  tenantId: string,
  reservaId: string
): Promise<ConfirmarReservaResponse> {
  const reserva = await prisma.reserva.findFirst({
    where: { id: reservaId, tenantId },
    include: { itens: true }
  });
  if (!reserva) throw new AppError("Reserva não encontrada.", 404, "RESERVA_NOT_FOUND");
  const tz = (await obterConfig.execute({ tenantId })).timezone;
  const publica = await montarReservaPublica(prisma, tenantId, tz, reserva);
  return { token: publica.token, reserva: publica };
}

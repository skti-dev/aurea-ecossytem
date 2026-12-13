import { inject, injectable } from "tsyringe";
import type { PrismaClient, SessaoPagamento } from "@prisma/client";
import type { EstadoSituacaoPagamento, SituacaoPagamento } from "@aurea/contracts";
import { AppError } from "../../../../shared/errors/AppError";
import type { HoldStore } from "../../../../shared/infra/contadores/HoldStore";
import type { Relogio } from "../../motor/Relogio";
import { liberarTravas } from "../reservas/conferirDonoDoHold";
import { EscritorPagamentoReserva } from "./EscritorPagamentoReserva";
import { FinalizarPagamentoService } from "./FinalizarPagamentoService";
import { OfertaPagamentoService } from "./OfertaPagamentoService";
import { hashConfere } from "./IniciarPagamentoService";
import { mensagemStripe } from "../../../../shared/infra/stripe/errosStripe";
import { COOLDOWN_SITUACAO_MS, TIMEOUT_SITUACAO_MS } from "./constantes";

/** Hash fixo para o caminho "não existe": o tempo de resposta não distingue os dois 404 (guard 12). */
const HASH_FICTICIO = "0".repeat(64);

const naoEncontrada = () => new AppError("Reserva não encontrada.", 404, "RESERVA_NOT_FOUND");

/**
 * `POST public/:slug/reservas/:reservaId/pagamento/situacao` (agendamento/0029, plan T9): a tela de retorno
 * pergunta em que pé está o pagamento. "A confirmação não depende só do webhook": com o pagamento em
 * andamento e fora do cooldown, RELÊ a sessão no Stripe (fail-open).
 *
 * Prova de posse: o `segredoHold`, conferido contra o hash gravado. Segredo errado e reserva inexistente dão
 * o MESMO 404, com o mesmo trabalho (hash fixo). O token da reserva sai SÓ em `confirmada` — a mesma
 * revelação do `/confirmar`. Nenhum id do Stripe sai.
 */
@injectable()
export class SituacaoPagamentoService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject(EscritorPagamentoReserva) private readonly escritor: EscritorPagamentoReserva,
    @inject(FinalizarPagamentoService) private readonly finalizar: FinalizarPagamentoService,
    @inject(OfertaPagamentoService) private readonly ofertas: OfertaPagamentoService,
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
  }): Promise<SituacaoPagamento> {
    const pagamento = await this.prisma.pagamentoReserva.findFirst({ where: { reservaId, tenantId } });
    if (!hashConfere(segredoHold, pagamento?.segredoHash ?? HASH_FICTICIO) || !pagamento) {
      throw naoEncontrada();
    }

    // Em andamento e fora do cooldown: relê a sessão viva no Stripe. Fail-open.
    const agora = this.relogio.agora();
    if (pagamento.status === "em_andamento") {
      const ganhou = await this.escritor.reivindicarVerificacao(
        tenantId,
        pagamento.id,
        new Date(agora.getTime() - COOLDOWN_SITUACAO_MS),
        agora
      );
      const viva = ganhou ? await this.sessaoViva(tenantId, pagamento.id) : null;
      if (viva?.checkoutSessionId) {
        try {
          await this.finalizar.execute({
            tenantId,
            sessaoId: viva.id,
            origem: "situacao",
            timeoutMs: TIMEOUT_SITUACAO_MS
          });
        } catch (erro) {
          console.warn(`[pagamentos] situação sem releitura (pagamento ${pagamento.id}): ${mensagemStripe(erro)}`);
        }
      }
    }

    const [atual, reserva] = await Promise.all([
      this.prisma.pagamentoReserva.findFirst({ where: { id: pagamento.id, tenantId } }),
      this.prisma.reserva.findFirst({ where: { id: reservaId, tenantId }, include: { itens: true } })
    ]);
    if (!atual || !reserva) throw naoEncontrada();

    const sessoes = await this.prisma.sessaoPagamento.findMany({
      where: { pagamentoId: atual.id, tenantId },
      orderBy: { criadoEm: "desc" }
    });
    const referencia =
      sessoes.find((s) => s.id === atual.sessaoPagaId) ??
      sessoes.find((s) => s.status.startsWith("reembolso") || s.status === "reembolsada") ??
      sessoes[0] ??
      null;

    const base = {
      meio: referencia?.meio ?? null,
      totalCentavos: referencia?.totalCentavos ?? null
    };

    // Confirmada (pago OU no local): revela o token e libera as travas do segredo.
    if (reserva.status === "confirmada" && atual.status !== "em_andamento") {
      // 0036 (D4): limpeza depois de um desfecho gravado — o Redis fora não troca "confirmada" por erro.
      try {
        await liberarTravas(this.holds, tenantId, reserva.itens, segredoHold);
      } catch (e) {
        console.warn(
          `[pagamentos] travas do hold não liberadas na situação (reserva ${reservaId}, tenant ${tenantId}): ${(e as Error).message}`
        );
      }
      const confirmadaNoLocal = atual.status === "encerrado" && atual.motivoEncerramento === "no_local";
      return {
        situacao: "confirmada",
        modo: null,
        ...(confirmadaNoLocal ? { meio: null, totalCentavos: null } : base),
        token: reserva.token
      };
    }

    const devolvida = sessoes.find((s) =>
      ["reembolso_pendente", "reembolsada", "reembolso_falhou"].includes(s.status)
    );
    if (reserva.status === "cancelada" || devolvida) {
      const situacao: EstadoSituacaoPagamento =
        devolvida && devolvida.motivoReembolso !== "cancelada_pelo_estabelecimento" ? "devolvido" : "cancelada";
      return { situacao, modo: null, ...base };
    }

    if (atual.status === "encerrado") {
      return { situacao: "nao_concluido", modo: null, ...base };
    }

    // Em andamento.
    const viva = await this.sessaoViva(tenantId, atual.id);
    if (viva?.status === "processando") {
      return {
        situacao: "aguardando_pix",
        modo: null,
        meio: viva.meio,
        totalCentavos: viva.totalCentavos,
        ...(viva.pixInstrucoesUrl ? { pixInstrucoesUrl: viva.pixInstrucoesUrl } : {})
      };
    }
    // A tela de retorno oferece tentar/trocar/no local: vai a oferta RECALCULADA e o modo.
    const { oferta, modoConfigurado } = await this.ofertas.execute({ tenantId, itens: reserva.itens });
    return {
      situacao: "aguardando_pagamento",
      modo: modoConfigurado === "desligado" ? null : modoConfigurado,
      meio: viva?.meio ?? base.meio,
      totalCentavos: viva?.totalCentavos ?? base.totalCentavos,
      oferta
    };
  }

  private sessaoViva(tenantId: string, pagamentoId: string): Promise<SessaoPagamento | null> {
    return this.prisma.sessaoPagamento.findFirst({
      where: { pagamentoId, tenantId, status: { in: ["criando", "aberta", "processando"] } },
      orderBy: { criadoEm: "desc" }
    });
  }
}

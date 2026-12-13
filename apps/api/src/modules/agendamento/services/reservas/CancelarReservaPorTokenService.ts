import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import type { ReservaPublica } from "@aurea/contracts";
import { AppError } from "../../../../shared/errors/AppError";
import { env } from "../../../../env";
import { ObterConfigService } from "../config/ObterConfigService";
import { montarReservaPublica } from "./montarReservaPublica";
import { AgendarNotificacaoService } from "../notificacoes/AgendarNotificacaoService";
import { comPrazo } from "../../../../shared/infra/comPrazo";
import { PRAZO_ENFILEIRAR_POS_COMMIT_MS } from "../notificacoes/FilaNotificacoes";
import type { Relogio } from "../../motor/Relogio";
import { EscritorPagamentoReserva } from "../pagamentos/EscritorPagamentoReserva";
import { lerContextoCancelamentoPago } from "../pagamentos/previaCancelamento";
import { DEVOLVE_TARIFA_NO_CANCELAMENTO_DO_CLIENTE } from "../pagamentos/constantes";
import { erroReservaJaComecou, reservaJaComecou } from "./inicioDaReserva";

interface Entrada {
  tenantId: string;
  token: string;
  /** 0030 (H5): o valor que a tela mostrou. Só é COMPARADO com a prévia do servidor — nunca move dinheiro. */
  reembolsoEsperadoCentavos?: number;
}

/**
 * Self-service: cancela a própria reserva pelo token. (0003)
 * Vira status `cancelada` (libera o horário para novos agendamentos). Cancelar uma reserva
 * já cancelada é idempotente (não erra).
 *
 * INVARIANTE 1: `findFirst({ tenantId, token })` — nunca só por `token`; pagamento, sessão, itens e contestação
 * também por `tenantId`.
 *
 * 0039: reserva NÃO cancelada cujo primeiro atendimento já começou ⇒ `409 RESERVA_JA_COMECOU`, antes de tudo (já
 * `cancelada` segue idempotente). O helper importa só o `AppError` — a carve-out continua fora do grafo do Stripe.
 *
 * Reserva PAGA online (agendamento/0030, D6 — destrava a trava da 0029):
 * - dentro do prazo do lojista ⇒ cancela E registra o reembolso PARCIAL (o preço; a taxa e o 1% ficam, Q1) numa
 *   transação só; quem devolve é o JOB da 0029 (H6), sob a exceção declarada do `invariantes.md` §2;
 * - fora do prazo, ou com contestação ⇒ cancela sem devolução (o horário é liberado);
 * - o cliente confirma o valor que viu (`reembolsoEsperadoCentavos`); se a prévia do servidor mudou, nada é gravado
 *   (`409 CONDICAO_DE_REEMBOLSO_MUDOU`) e a página relê;
 * - pagamento EM ANDAMENTO continua `409 RESERVA_PAGA`;
 * - com a chave `CANCELAMENTO_PAGO_CLIENTE` desligada, o comportamento é o da 0029.
 *
 * ⚠️ Esta rota fica na CARVE-OUT e NÃO importa nada que chame o Stripe (gate `cobranca.gate.spec.ts`): só lê e
 * grava no banco.
 */
@injectable()
export class CancelarReservaPorTokenService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject(ObterConfigService) private readonly obterConfig: ObterConfigService,
    @inject(AgendarNotificacaoService)
    private readonly notificacoes: AgendarNotificacaoService,
    @inject(EscritorPagamentoReserva) private readonly escritor: EscritorPagamentoReserva,
    @inject("Relogio") private readonly relogio: Relogio
  ) {}

  async execute({ tenantId, token, reembolsoEsperadoCentavos }: Entrada): Promise<ReservaPublica> {
    const reserva = await this.prisma.reserva.findFirst({
      where: { tenantId, token },
      include: { itens: true }
    });
    if (!reserva) {
      throw new AppError("Reserva não encontrada.", 404, "RESERVA_NOT_FOUND");
    }
    const agora = this.relogio.agora();

    let cancelou = false;
    if (reserva.status !== "cancelada") {
      // 0039: o atendimento começou ⇒ não cancela mais. Antes de ler o pagamento (nada de prévia nem escrita).
      if (reservaJaComecou(reserva.itens, agora)) throw erroReservaJaComecou();

      const pago = await this.situacaoDoPagamento(tenantId, reserva.id);
      if (pago === "em_andamento" || (pago === "pago" && !env.CANCELAMENTO_PAGO_CLIENTE)) {
        throw new AppError(
          "Esta reserva foi paga online. Para cancelar, fale com o estabelecimento.",
          409,
          "RESERVA_PAGA"
        );
      }
      cancelou =
        pago === "pago"
          ? await this.cancelarPaga(tenantId, reserva, reembolsoEsperadoCentavos, agora)
          : await this.cancelarSemPagamento(tenantId, reserva.id);
    }

    // Aviso de cancelamento + cancela o lembrete pendente (0006) + o aviso ao dono (0032 — é o CLIENTE quem
    // cancela aqui). Só na transição real (cancelar uma já cancelada é idempotente → não renotifica). Fail-open.
    if (cancelou) {
      // core/0025 (D6): com prazo. O aviso cita só reserva e tenant — nunca o token (a credencial da rota anônima).
      try {
        await comPrazo(this.notificacoes.aoCancelarPeloCliente(tenantId, reserva.id), PRAZO_ENFILEIRAR_POS_COMMIT_MS, () =>
          console.warn(
            `[notificacao] cancelamento ainda enfileirando após o prazo (reserva ${reserva.id}, tenant ${tenantId}).`
          )
        );
      } catch (e) {
        console.error(`[notificacao] falha ao enfileirar cancelamento: ${(e as Error).message}`);
      }
    }

    const atual = await this.prisma.reserva.findFirst({
      where: { id: reserva.id, tenantId },
      include: { itens: true }
    });
    const tz = (await this.obterConfig.execute({ tenantId })).timezone;
    return montarReservaPublica(this.prisma, tenantId, tz, atual ?? reserva, { pagamento: true, agora });
  }

  /** Transição CONDICIONAL: o `aoCancelar` sai uma vez só, mesmo com dois cliques simultâneos. */
  private async cancelarSemPagamento(tenantId: string, reservaId: string): Promise<boolean> {
    const r = await this.prisma.reserva.updateMany({
      where: { id: reservaId, tenantId, status: { not: "cancelada" } },
      data: { status: "cancelada", expiraEm: null }
    });
    return r.count === 1;
  }

  /** 0030: reserva com uma sessão `paga`. `true` = esta chamada cancelou. */
  private async cancelarPaga(
    tenantId: string,
    reserva: { id: string; status: string },
    esperado: number | undefined,
    agora: Date
  ): Promise<boolean> {
    const contexto = await lerContextoCancelamentoPago(this.prisma, tenantId, reserva, agora);
    if (!contexto) {
      // Defesa: "pago" sem sessão `paga` numa reserva que não está confirmada (um hold pago não tem token
      // revelado). Não há o que devolver; fica como a 0029.
      throw new AppError(
        "Esta reserva foi paga online. Para cancelar, fale com o estabelecimento.",
        409,
        "RESERVA_PAGA"
      );
    }
    const { previa, sessaoId } = contexto;
    if (esperado === undefined) {
      throw new AppError(
        "Confira o valor que volta antes de cancelar.",
        409,
        "REEMBOLSO_NAO_CONFIRMADO"
      );
    }
    if (esperado !== previa.reembolsoCentavos) {
      throw new AppError(
        "As condições de devolução mudaram. Confira de novo antes de cancelar.",
        409,
        "CONDICAO_DE_REEMBOLSO_MUDOU"
      );
    }

    if (previa.tipo !== "com_devolucao") {
      return (await this.escritor.cancelarPagoSemReembolso(tenantId, reserva.id)) === 1;
    }

    // O valor gravado é SEMPRE o da prévia do servidor (igual ao confirmado, mas nunca lido do corpo).
    const ok = await this.escritor.cancelarPeloCliente({
      tenantId,
      reservaId: reserva.id,
      sessaoId,
      reembolsoValorCentavos: previa.reembolsoCentavos,
      devolveTarifa: DEVOLVE_TARIFA_NO_CANCELAMENTO_DO_CLIENTE,
      agora
    });
    if (ok) return true;

    // Corrida: outro clique ou o lojista cancelou ⇒ responde o estado atual, sem novo aviso. Uma contestação que
    // chegou no meio ⇒ a prévia mudou.
    const atual = await this.prisma.reserva.findFirst({
      where: { id: reserva.id, tenantId },
      select: { status: true }
    });
    if (atual?.status === "cancelada") return false;
    throw new AppError(
      "As condições de devolução mudaram. Confira de novo antes de cancelar.",
      409,
      "CONDICAO_DE_REEMBOLSO_MUDOU"
    );
  }

  /**
   * `null` = sem pagamento online (ou encerrado: no local, expirado…); `em_andamento`; `pago` = há uma sessão
   * `paga`. Uma sessão já devolvida pelo lojista no Stripe (`reembolsada`/`reembolso_*`) numa reserva ativa conta
   * como SEM pagamento — cancela como hoje (rev. 2, I1 da api). Só leitura, por `{ reservaId, tenantId }`.
   */
  private async situacaoDoPagamento(
    tenantId: string,
    reservaId: string
  ): Promise<"em_andamento" | "pago" | null> {
    const pagamento = await this.prisma.pagamentoReserva.findFirst({
      where: { reservaId, tenantId },
      select: { status: true, sessaoPagaId: true }
    });
    if (!pagamento) return null;
    if (pagamento.status === "em_andamento") return "em_andamento";
    if (pagamento.status !== "pago" || !pagamento.sessaoPagaId) return null;
    const paga = await this.prisma.sessaoPagamento.findFirst({
      where: { id: pagamento.sessaoPagaId, tenantId },
      select: { status: true }
    });
    return paga?.status === "paga" ? "pago" : null;
  }
}

import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import { ReservaPainel } from "@aurea/contracts";
import { AppError } from "../../../../shared/errors/AppError";
import type { Relogio } from "../../motor/Relogio";
import { ObterConfigService } from "../config/ObterConfigService";
import { montarReservaPainel } from "./montarReservaPainel";
import { reservaJaComecou } from "./inicioDaReserva";

interface Entrada {
  tenantId: string;
  reservaId: string;
  /** `true` marca a falta; `false` desfaz. */
  falta: boolean;
}

/**
 * `PUT /modules/agendamento/reservas/:reservaId/falta` (agendamento/0043) — o cliente não veio. Toda a equipe (P2), só
 * DEPOIS que o atendimento começou; desfazer não tem condição. Idempotente nos dois sentidos.
 *
 * Só grava `faltaEm`: não ocupa nem libera horário (o `ocupacao.gate.spec.ts` trava este arquivo na classe "anota"),
 * não avisa o cliente e não mexe em pagamento (P4). Por isso não toma a trava da reserva nem a da ocupação: uma corrida
 * com o reagendar deixa, no pior caso, uma marca anterior ao novo início — que a régua de leitura (`faltaEm >=` início
 * atual, `montarReservaPainel` e `consultaClientes`) ignora.
 *
 * INVARIANTE 1: `findFirst({ id, tenantId })` (outro tenant ⇒ 404) e as duas escritas com `tenantId` no `where`; os
 * itens só do tenant (as FKs não amarram o tenant), também no `itens.some` da escrita.
 *
 * ⚠️ Não importar nada do cancelar: o `cobranca.gate.spec.ts` tem a lista exata de quem alcança o Stripe.
 */
@injectable()
export class MarcarFaltaService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject("Relogio") private readonly relogio: Relogio,
    @inject(ObterConfigService) private readonly obterConfig: ObterConfigService
  ) {}

  async execute({ tenantId, reservaId, falta }: Entrada): Promise<ReservaPainel> {
    const reserva = await this.ler(tenantId, reservaId);
    if (!reserva) throw new AppError("Reserva não encontrada.", 404, "RESERVA_NOT_FOUND");

    const agora = this.relogio.agora();
    if (falta) {
      if (reserva.status !== "confirmada") {
        throw new AppError("Só reservas confirmadas podem ter falta.", 409, "RESERVA_NAO_CONFIRMADA");
      }
      if (!reservaJaComecou(reserva.itens, agora)) {
        throw new AppError("Só dá para marcar falta depois do horário da reserva.", 409, "RESERVA_NAO_COMECOU");
      }
      // Escrita condicional: repete as condições acima (`count = 0` = já marcada, ou uma corrida — a releitura decide).
      await this.prisma.reserva.updateMany({
        where: {
          id: reservaId,
          tenantId,
          status: "confirmada",
          faltaEm: null,
          itens: { some: { tenantId, inicio: { lte: agora } } }
        },
        data: { faltaEm: agora }
      });
    } else {
      await this.prisma.reserva.updateMany({
        where: { id: reservaId, tenantId, faltaEm: { not: null } },
        data: { faltaEm: null }
      });
    }

    const atual = (await this.ler(tenantId, reservaId)) ?? reserva;
    const tz = (await this.obterConfig.execute({ tenantId })).timezone;
    return ReservaPainel.parse(await montarReservaPainel(this.prisma, tenantId, tz, atual, agora));
  }

  private ler(tenantId: string, reservaId: string) {
    return this.prisma.reserva.findFirst({
      where: { id: reservaId, tenantId },
      include: { itens: { where: { tenantId } } }
    });
  }
}

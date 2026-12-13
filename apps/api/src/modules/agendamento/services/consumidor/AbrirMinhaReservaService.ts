import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import type { AbrirMinhaReservaResponse } from "@aurea/contracts";
import { AppError } from "../../../../shared/errors/AppError";
import type { Relogio } from "../../motor/Relogio";
import { limitePassadoMinhasReservas } from "./ListarMinhasReservasService";

interface Entrada {
  tenantId: string;
  /** SEMPRE o da sessão (`req.consumidor.email`) — nunca da requisição. */
  email: string;
  reservaId: string;
}

/**
 * Abre um item de "Minhas reservas" (agendamento/0024, D3): troca o `id` pelo token do self-service
 * existente, onde se cancela como sempre. A lista nunca carrega o token.
 *
 * Só responde para uma reserva deste estabelecimento, com o e-mail da sessão, confirmada ou
 * cancelada, e dentro do MESMO recorte da lista (futura ou dos últimos 12 meses). Todo o resto — não
 * existe, outro tenant, outro e-mail, hold, antiga demais — dá o mesmo `404` do token: não diz qual.
 */
@injectable()
export class AbrirMinhaReservaService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject("Relogio") private readonly relogio: Relogio
  ) {}

  async execute({ tenantId, email, reservaId }: Entrada): Promise<AbrirMinhaReservaResponse> {
    const limitePassado = limitePassadoMinhasReservas(this.relogio.agora());
    const reserva = await this.prisma.reserva.findFirst({
      where: {
        id: reservaId,
        tenantId,
        consumidorEmail: email,
        status: { in: ["confirmada", "cancelada"] },
        itens: { some: { tenantId, fim: { gt: limitePassado } } }
      },
      select: { token: true }
    });
    if (!reserva) {
      throw new AppError("Reserva não encontrada.", 404, "RESERVA_NOT_FOUND");
    }
    return { token: reserva.token };
  }
}

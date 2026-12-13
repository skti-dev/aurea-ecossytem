import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import type { ReservaPublica } from "@aurea/contracts";
import { AppError } from "../../../../shared/errors/AppError";
import { ObterConfigService } from "../config/ObterConfigService";
import { montarReservaPublica } from "./montarReservaPublica";

interface Entrada {
  tenantId: string;
  token: string;
}

/**
 * Self-service: consulta a própria reserva pelo token (sem conta). (0003)
 *
 * INVARIANTE 1: busca por `findFirst({ tenantId, token })` — NUNCA `findUnique({ token })`.
 * Como o tenant vem do slug do link, o token de outro tenant não é encontrado (→ 404).
 */
@injectable()
export class ConsultarReservaPorTokenService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject(ObterConfigService) private readonly obterConfig: ObterConfigService
  ) {}

  async execute({ tenantId, token }: Entrada): Promise<ReservaPublica> {
    const reserva = await this.prisma.reserva.findFirst({
      where: { tenantId, token },
      include: { itens: true }
    });
    if (!reserva) {
      throw new AppError("Reserva não encontrada.", 404, "RESERVA_NOT_FOUND");
    }

    const tz = (await this.obterConfig.execute({ tenantId })).timezone;
    return montarReservaPublica(this.prisma, tenantId, tz, reserva);
  }
}

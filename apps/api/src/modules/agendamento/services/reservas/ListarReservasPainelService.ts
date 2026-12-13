import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import type { ReservaPainel, StatusReservaPainel } from "@aurea/contracts";
import { ObterConfigService } from "../config/ObterConfigService";
import { montarReservaPainel } from "./montarReservaPainel";

interface Entrada {
  tenantId: string;
  /** Instantes (Date) da janela — comparados contra `inicio`/`fim` dos itens. */
  de: Date;
  ate: Date;
  profissionalId?: string;
  status?: StatusReservaPainel;
}

/**
 * Agenda do assinante (0004): lista as reservas do PRÓPRIO tenant que têm ao menos um item na
 * janela `[de, ate)`. Filtro opcional por profissional (reservas com item daquele profissional).
 * Default de status = `confirmada` (a query nunca aceita `hold`).
 *
 * INVARIANTE 1: `tenantId` vem do usuário autenticado (rota privada); todo `where` — inclusive o
 * `some` dos itens — filtra por `tenantId`. Nunca usa `token`.
 */
@injectable()
export class ListarReservasPainelService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject(ObterConfigService) private readonly obterConfig: ObterConfigService
  ) {}

  async execute({
    tenantId,
    de,
    ate,
    profissionalId,
    status
  }: Entrada): Promise<ReservaPainel[]> {
    const reservas = await this.prisma.reserva.findMany({
      where: {
        tenantId,
        status: status ?? "confirmada",
        itens: {
          some: {
            tenantId,
            inicio: { lt: ate },
            fim: { gt: de },
            ...(profissionalId ? { profissionalId } : {})
          }
        }
      },
      include: { itens: true },
      orderBy: { createdAt: "asc" }
    });

    const tz = (await this.obterConfig.execute({ tenantId })).timezone;
    return Promise.all(
      reservas.map((r) => montarReservaPainel(this.prisma, tenantId, tz, r))
    );
  }
}

import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import { faixaSelect } from "../selects";

/**
 * Lê o expediente GERAL do estabelecimento (faixas com `profissionalId = null`).
 * INVARIANTE 1: sempre `where { tenantId, profissionalId: null }` — nunca só por
 * `profissionalId: null`, senão leria o geral de TODOS os tenants.
 */
@injectable()
export class ObterExpedienteGeralService {
  constructor(@inject("PrismaClient") private readonly prisma: PrismaClient) {}

  async execute({ tenantId }: { tenantId: string }) {
    return this.prisma.disponibilidadeSemanal.findMany({
      where: { tenantId, profissionalId: null },
      orderBy: [{ diaSemana: "asc" }, { horaInicio: "asc" }],
      select: faixaSelect
    });
  }
}

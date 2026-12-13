import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import { AppError } from "../../../../shared/errors/AppError";
import { faixaSelect } from "../selects";

interface Entrada {
  tenantId: string;
  profissionalId: string;
}

/** Lista o expediente semanal do profissional (confere posse antes). */
@injectable()
export class ListarDisponibilidadeService {
  constructor(@inject("PrismaClient") private readonly prisma: PrismaClient) {}

  async execute({ tenantId, profissionalId }: Entrada) {
    const prof = await this.prisma.profissional.findFirst({
      where: { id: profissionalId, tenantId },
      select: { id: true }
    });
    if (!prof) {
      throw new AppError(
        "Profissional não encontrado.",
        404,
        "PROFISSIONAL_NOT_FOUND"
      );
    }

    return this.prisma.disponibilidadeSemanal.findMany({
      where: { profissionalId },
      orderBy: [{ diaSemana: "asc" }, { horaInicio: "asc" }],
      select: faixaSelect
    });
  }
}

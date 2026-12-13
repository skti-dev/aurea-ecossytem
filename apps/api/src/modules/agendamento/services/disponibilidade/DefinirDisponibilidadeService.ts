import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import type { FaixaDisponibilidadeInput } from "@aurea/contracts";
import { AppError } from "../../../../shared/errors/AppError";
import { faixaSelect } from "../selects";
import { VerificarAgendamentosAfetadosService } from "../guard/VerificarAgendamentosAfetadosService";

interface Entrada {
  tenantId: string;
  profissionalId: string;
  faixas: FaixaDisponibilidadeInput[];
}

/**
 * Substitui o expediente ESPECÍFICO do profissional pelas faixas informadas.
 * Definir disponibilidade própria implica modo específico → marca
 * `segueExpedienteGeral = false`. (0007)
 *
 * INVARIANTE 1: confere que o profissional é do tenant antes de gravar; o `deleteMany`
 * inclui `tenantId` (nunca só `profissionalId`).
 */
@injectable()
export class DefinirDisponibilidadeService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    private readonly guard: VerificarAgendamentosAfetadosService
  ) {}

  async execute({ tenantId, profissionalId, faixas }: Entrada) {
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

    // Guard: o novo expediente específico não pode invalidar reserva marcada dele (0003).
    await this.guard.execute({
      tenantId,
      mudanca: { tipo: "faixas", profissionalId, faixas }
    });

    await this.prisma.$transaction([
      this.prisma.disponibilidadeSemanal.deleteMany({
        where: { tenantId, profissionalId }
      }),
      this.prisma.disponibilidadeSemanal.createMany({
        data: faixas.map((f) => ({ tenantId, profissionalId, ...f }))
      }),
      this.prisma.profissional.update({
        where: { id: profissionalId },
        data: { segueExpedienteGeral: false }
      })
    ]);

    return this.prisma.disponibilidadeSemanal.findMany({
      where: { tenantId, profissionalId },
      orderBy: [{ diaSemana: "asc" }, { horaInicio: "asc" }],
      select: faixaSelect
    });
  }
}

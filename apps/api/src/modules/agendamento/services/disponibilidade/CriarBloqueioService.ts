import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import type { BloqueioInput } from "@aurea/contracts";
import { AppError } from "../../../../shared/errors/AppError";
import { bloqueioSelect } from "../selects";
import { VerificarAgendamentosAfetadosService } from "../guard/VerificarAgendamentosAfetadosService";

interface Entrada {
  tenantId: string;
  input: BloqueioInput;
}

/**
 * Cria um bloqueio (data/período). `profissionalId` nulo = estabelecimento inteiro.
 * INVARIANTE 1: se vier profissional, confere que é do tenant.
 * Guard (0003): um bloqueio que se sobreponha a uma reserva marcada é 409 AGENDAMENTO_AFETADO.
 */
@injectable()
export class CriarBloqueioService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    private readonly guard: VerificarAgendamentosAfetadosService
  ) {}

  async execute({ tenantId, input }: Entrada) {
    const { profissionalId, inicio, fim, observacao } = input;

    if (profissionalId) {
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
    }

    await this.guard.execute({
      tenantId,
      mudanca: { tipo: "bloqueio", profissionalId: profissionalId ?? null, inicio, fim }
    });

    return this.prisma.bloqueio.create({
      data: {
        tenantId,
        profissionalId: profissionalId ?? null,
        inicio,
        fim,
        observacao
      },
      select: bloqueioSelect
    });
  }
}

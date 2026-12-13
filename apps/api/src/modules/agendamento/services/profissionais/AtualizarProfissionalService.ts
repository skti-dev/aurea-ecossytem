import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import type { Profissional, ProfissionalInput } from "@aurea/contracts";
import { AppError } from "../../../../shared/errors/AppError";
import { mapProfissional, profissionalSelect } from "../selects";

interface Entrada {
  tenantId: string;
  id: string;
  input: ProfissionalInput;
}

/** Atualiza um profissional do tenant (confere posse antes). */
@injectable()
export class AtualizarProfissionalService {
  constructor(@inject("PrismaClient") private readonly prisma: PrismaClient) {}

  async execute({ tenantId, id, input }: Entrada): Promise<Profissional> {
    const existe = await this.prisma.profissional.findFirst({
      where: { id, tenantId },
      select: { id: true }
    });
    if (!existe) {
      throw new AppError(
        "Profissional não encontrado.",
        404,
        "PROFISSIONAL_NOT_FOUND"
      );
    }

    const p = await this.prisma.profissional.update({
      where: { id },
      data: input,
      select: profissionalSelect
    });

    return mapProfissional(p);
  }
}

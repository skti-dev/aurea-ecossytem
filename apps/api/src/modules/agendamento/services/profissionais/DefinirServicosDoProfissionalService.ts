import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import type { Profissional } from "@aurea/contracts";
import { AppError } from "../../../../shared/errors/AppError";

interface Entrada {
  tenantId: string;
  profissionalId: string;
  servicoIds: string[];
}

/**
 * Define (substitui) o conjunto de serviços que o profissional executa.
 * INVARIANTE 1: valida que o profissional E todos os serviços pertencem ao tenant
 * antes de gravar — impede vincular serviço de outro tenant.
 */
@injectable()
export class DefinirServicosDoProfissionalService {
  constructor(@inject("PrismaClient") private readonly prisma: PrismaClient) {}

  async execute({
    tenantId,
    profissionalId,
    servicoIds
  }: Entrada): Promise<Profissional> {
    const prof = await this.prisma.profissional.findFirst({
      where: { id: profissionalId, tenantId },
      select: { id: true, nome: true, ativo: true, segueExpedienteGeral: true }
    });
    if (!prof) {
      throw new AppError(
        "Profissional não encontrado.",
        404,
        "PROFISSIONAL_NOT_FOUND"
      );
    }

    const idsUnicos = [...new Set(servicoIds)];
    if (idsUnicos.length > 0) {
      const validos = await this.prisma.servico.count({
        where: { tenantId, id: { in: idsUnicos } }
      });
      if (validos !== idsUnicos.length) {
        throw new AppError(
          "Um ou mais serviços não pertencem a este estabelecimento.",
          400,
          "SERVICO_INVALIDO"
        );
      }
    }

    await this.prisma.$transaction([
      this.prisma.profissionalServico.deleteMany({ where: { profissionalId } }),
      this.prisma.profissionalServico.createMany({
        data: idsUnicos.map((servicoId) => ({
          tenantId,
          profissionalId,
          servicoId
        }))
      })
    ]);

    return { ...prof, servicoIds: idsUnicos };
  }
}

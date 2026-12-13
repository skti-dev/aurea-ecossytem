import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import { AppError } from "../../../../shared/errors/AppError";
import { mapServico, servicoSelect } from "../selects";

interface Entrada {
  tenantId: string;
  id: string;
  ativo: boolean;
}

/** Ativa/inativa um serviço do tenant (confere posse antes). */
@injectable()
export class AlternarAtivoServicoService {
  constructor(@inject("PrismaClient") private readonly prisma: PrismaClient) {}

  async execute({ tenantId, id, ativo }: Entrada) {
    const existe = await this.prisma.servico.findFirst({
      where: { id, tenantId },
      select: { id: true }
    });
    if (!existe) {
      throw new AppError("Serviço não encontrado.", 404, "SERVICO_NOT_FOUND");
    }

    const s = await this.prisma.servico.update({
      where: { id },
      data: { ativo },
      select: servicoSelect(tenantId)
    });
    return mapServico(s);
  }
}

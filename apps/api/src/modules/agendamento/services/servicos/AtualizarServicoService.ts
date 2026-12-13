import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import type { ServicoInput } from "@aurea/contracts";
import { AppError } from "../../../../shared/errors/AppError";
import { mapServico, servicoSelect } from "../selects";

interface Entrada {
  tenantId: string;
  id: string;
  input: ServicoInput;
}

/**
 * Atualiza um serviço. INVARIANTE 1: confere que o serviço é do tenant antes de
 * editar (`findFirst` por `id + tenantId`), evitando edição cruzada entre tenants.
 */
@injectable()
export class AtualizarServicoService {
  constructor(@inject("PrismaClient") private readonly prisma: PrismaClient) {}

  async execute({ tenantId, id, input }: Entrada) {
    const existe = await this.prisma.servico.findFirst({
      where: { id, tenantId },
      select: { id: true }
    });
    if (!existe) {
      throw new AppError("Serviço não encontrado.", 404, "SERVICO_NOT_FOUND");
    }

    const s = await this.prisma.servico.update({
      where: { id },
      data: input,
      select: servicoSelect(tenantId)
    });
    return mapServico(s);
  }
}

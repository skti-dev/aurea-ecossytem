import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import type { ServicoInput } from "@aurea/contracts";
import { mapServico, servicoSelect } from "../selects";

interface Entrada {
  tenantId: string;
  input: ServicoInput;
}

/** Cria um serviço no tenant. INVARIANTE 1: `tenantId` vem da sessão, sempre gravado. */
@injectable()
export class CriarServicoService {
  constructor(@inject("PrismaClient") private readonly prisma: PrismaClient) {}

  async execute({ tenantId, input }: Entrada) {
    const s = await this.prisma.servico.create({
      data: { tenantId, ...input },
      select: servicoSelect(tenantId)
    });
    return mapServico(s);
  }
}

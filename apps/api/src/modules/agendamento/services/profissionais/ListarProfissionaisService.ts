import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import type { Profissional } from "@aurea/contracts";
import { mapProfissional, profissionalSelect } from "../selects";

/** Lista os profissionais do tenant, cada um com os serviços que executa. */
@injectable()
export class ListarProfissionaisService {
  constructor(@inject("PrismaClient") private readonly prisma: PrismaClient) {}

  async execute({ tenantId }: { tenantId: string }): Promise<Profissional[]> {
    const linhas = await this.prisma.profissional.findMany({
      where: { tenantId },
      orderBy: { nome: "asc" },
      select: profissionalSelect
    });

    return linhas.map(mapProfissional);
  }
}

import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import type { Tipo } from "@aurea/contracts";
import { mapTipo, tipoSelect } from "./tipoSelect";

/** Lista os tipos do estabelecimento (0025). INVARIANTE 1: tipos e opções por `tenantId`. */
@injectable()
export class ListarTiposService {
  constructor(@inject("PrismaClient") private readonly prisma: PrismaClient) {}

  async execute({ tenantId }: { tenantId: string }): Promise<Tipo[]> {
    const tipos = await this.prisma.tipo.findMany({
      where: { tenantId },
      orderBy: { nome: "asc" },
      select: tipoSelect(tenantId)
    });
    return tipos.map(mapTipo);
  }
}

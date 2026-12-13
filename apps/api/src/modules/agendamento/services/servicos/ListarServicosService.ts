import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import { mapServico, servicoSelect } from "../selects";

/** Lista os serviços do tenant. INVARIANTE 1: filtra por `tenantId`. */
@injectable()
export class ListarServicosService {
  constructor(@inject("PrismaClient") private readonly prisma: PrismaClient) {}

  async execute({ tenantId }: { tenantId: string }) {
    const servicos = await this.prisma.servico.findMany({
      where: { tenantId },
      orderBy: { nome: "asc" },
      select: servicoSelect(tenantId)
    });
    return servicos.map(mapServico);
  }
}

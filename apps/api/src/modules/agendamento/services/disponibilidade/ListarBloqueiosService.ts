import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import { bloqueioSelect } from "../selects";

/** Lista os bloqueios do tenant (mais recentes primeiro por início). */
@injectable()
export class ListarBloqueiosService {
  constructor(@inject("PrismaClient") private readonly prisma: PrismaClient) {}

  execute({ tenantId }: { tenantId: string }) {
    return this.prisma.bloqueio.findMany({
      where: { tenantId },
      orderBy: { inicio: "asc" },
      select: bloqueioSelect
    });
  }
}

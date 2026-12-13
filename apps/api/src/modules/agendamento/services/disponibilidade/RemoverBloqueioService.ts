import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import { AppError } from "../../../../shared/errors/AppError";

interface Entrada {
  tenantId: string;
  id: string;
}

/**
 * Remove um bloqueio do tenant. INVARIANTE 1: `deleteMany` por `id + tenantId`
 * (um tenant não apaga bloqueio de outro); 0 removidos = 404.
 */
@injectable()
export class RemoverBloqueioService {
  constructor(@inject("PrismaClient") private readonly prisma: PrismaClient) {}

  async execute({ tenantId, id }: Entrada): Promise<void> {
    const { count } = await this.prisma.bloqueio.deleteMany({
      where: { id, tenantId }
    });
    if (count === 0) {
      throw new AppError("Bloqueio não encontrado.", 404, "BLOQUEIO_NOT_FOUND");
    }
  }
}

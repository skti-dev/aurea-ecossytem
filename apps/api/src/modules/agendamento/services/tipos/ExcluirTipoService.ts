import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import { AppError } from "../../../../shared/errors/AppError";

/**
 * Exclui um tipo (0025). A cascade da FK leva as opções e os vínculos com serviços; reservas já
 * feitas não mudam, porque guardam uma cópia da escolha (C9).
 *
 * INVARIANTE 1: `deleteMany({ id, tenantId })` — um id de outro estabelecimento não apaga nada e
 * responde o mesmo `404` de um id inexistente.
 */
@injectable()
export class ExcluirTipoService {
  constructor(@inject("PrismaClient") private readonly prisma: PrismaClient) {}

  async execute({ tenantId, id }: { tenantId: string; id: string }): Promise<void> {
    const { count } = await this.prisma.tipo.deleteMany({ where: { id, tenantId } });
    if (count === 0) {
      throw new AppError("Tipo não encontrado.", 404, "TIPO_NOT_FOUND");
    }
  }
}

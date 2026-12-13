import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import { promocaoNaoEncontrada } from "./AtualizarPromocaoService";

/**
 * Exclui uma promoção (agendamento/0044); a cascade leva os vínculos. Reservas feitas não mudam (D4). Atrás do
 * `portaoRecurso`.
 *
 * INVARIANTE 1: `deleteMany({ id, tenantId })`, `count === 0` ⇒ `404` (o mesmo de um id inexistente).
 */
@injectable()
export class ExcluirPromocaoService {
  constructor(@inject("PrismaClient") private readonly prisma: PrismaClient) {}

  async execute({ tenantId, id }: { tenantId: string; id: string }): Promise<void> {
    const { count } = await this.prisma.promocao.deleteMany({ where: { id, tenantId } });
    if (count === 0) throw promocaoNaoEncontrada();
  }
}

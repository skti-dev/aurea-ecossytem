import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import { anotacaoNaoEncontrada } from "./montarAnotacoes";

/**
 * `DELETE /modules/agendamento/clientes/anotacoes/:id` (agendamento/0045). Toda a equipe (P2).
 *
 * INVARIANTE 1: `deleteMany({ id, tenantId })`, `count === 0` ⇒ `404` (o mesmo de um id inexistente).
 */
@injectable()
export class ExcluirAnotacaoClienteService {
  constructor(@inject("PrismaClient") private readonly prisma: PrismaClient) {}

  async execute({ tenantId, id }: { tenantId: string; id: string }): Promise<void> {
    const { count } = await this.prisma.anotacaoCliente.deleteMany({ where: { id, tenantId } });
    if (count === 0) throw anotacaoNaoEncontrada();
  }
}

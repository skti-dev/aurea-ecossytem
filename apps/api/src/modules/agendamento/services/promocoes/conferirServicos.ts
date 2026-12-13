import type { Prisma } from "@prisma/client";
import { AppError } from "../../../../shared/errors/AppError";

/**
 * Os serviços escolhidos numa promoção são TODOS do tenant (agendamento/0044)? INVARIANTE 1: um id de outro
 * estabelecimento (ou inexistente) responde o mesmo `404`, sem revelar qual.
 */
export async function conferirServicosDoTenant(
  tx: Prisma.TransactionClient,
  tenantId: string,
  servicoIds: string[]
): Promise<void> {
  if (servicoIds.length === 0) return;
  const n = await tx.servico.count({ where: { tenantId, id: { in: servicoIds } } });
  if (n !== servicoIds.length) {
    throw new AppError("Serviço não encontrado.", 404, "SERVICO_NOT_FOUND");
  }
}

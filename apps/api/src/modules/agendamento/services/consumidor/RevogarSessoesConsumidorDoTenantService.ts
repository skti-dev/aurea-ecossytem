import { injectable } from "tsyringe";
import type { Prisma } from "@prisma/client";
import type { RevogarSessoesPublicasDoTenant } from "../../../../core/tenants/RevogarSessoesPublicasDoTenant";

/**
 * Implementação do agendamento da porta da alavanca do admin (agendamento/0041, #108, C11–C14): apaga
 * TODAS as sessões de consumidor do tenant suspenso (ou reativado). Cadastros, códigos e reservas ficam.
 *
 * ⚠️ Corre com o cliente da TRANSAÇÃO do admin. Por isso faz exatamente uma coisa — o `deleteMany` por
 * `tenantId` —, sem ler nem devolver nada; `revogarSessoes.gate.spec.ts` trava o fonte (G1 do guard).
 */
@injectable()
export class RevogarSessoesConsumidorDoTenantService implements RevogarSessoesPublicasDoTenant {
  async revogar(db: Prisma.TransactionClient, tenantId: string): Promise<void> {
    if (typeof tenantId !== "string" || tenantId.length === 0) {
      throw new Error("revogarSessoes: tenantId vazio (apagaria de todos os tenants).");
    }
    await db.sessaoConsumidor.deleteMany({ where: { tenantId } });
  }
}

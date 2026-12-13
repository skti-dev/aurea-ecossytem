import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import type { HistoricoCobrancasDaConta } from "../../../../core/recebimentos/HistoricoCobrancasDaConta";

/**
 * Implementação do agendamento da porta `HistoricoCobrancasDaConta` (core/0041): uma conta de recebimento "já cobrou"
 * se existe ao menos uma SESSÃO DE PAGAMENTO do tenant com aquele `acct_…` gravado — a sessão só nasce com
 * `podeCobrar` (agendamento/0029), e é nela que reembolsos e contestações acham a conta.
 *
 * Só lê; `tenantId` E `stripeContaId` no `where`; devolve só o booleano. Recusa valor vazio antes do Prisma.
 */
@injectable()
export class HistoricoCobrancasDaContaService implements HistoricoCobrancasDaConta {
  constructor(@inject("PrismaClient") private readonly prisma: PrismaClient) {}

  async houveCobranca(tenantId: string, stripeContaId: string): Promise<boolean> {
    if (!tenantId || !stripeContaId) {
      throw new Error("houveCobranca: tenantId e stripeContaId obrigatórios.");
    }
    const sessao = await this.prisma.sessaoPagamento.findFirst({
      where: { tenantId, stripeContaId },
      select: { id: true }
    });
    return sessao !== null;
  }
}

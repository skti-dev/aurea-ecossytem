import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";

/**
 * O tenant está ativo? (0004)
 *
 * Existem DOIS freios independentes no Aurea, e eles não são a mesma coisa:
 * - `Subscription` — questão de **cobrança**. Vence, entra em graça, corta.
 * - `TenantStatus` — freio da **plataforma** (abuso, fraude, pedido do próprio lojista). Desde a
 *   core/0035, suspender também PAUSA a cobrança no Stripe (`ConvergirCobrancaDoTenantService`) — os dois
 *   freios continuam independentes no acesso, mas o de plataforma deixou de seguir cobrando.
 *
 * Na superfície HTTP o `withTenant` já aplica este segundo freio, e antes do entitlement
 * (ordem obrigatória de `invariantes.md`) — por isso `suspenso` tem precedência sobre a
 * assinatura, de graça. Fora do HTTP, porém, não há `withTenant`: o worker de notificação
 * roda sobre um job, sem request. Este serviço é o mesmo freio, alcançável de lá.
 */
@injectable()
export class TenantAtivoService {
  constructor(@inject("PrismaClient") private readonly prisma: PrismaClient) {}

  async execute(tenantId: string): Promise<boolean> {
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { status: true }
    });
    return tenant?.status === "ativo";
  }
}

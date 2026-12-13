import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import type { Estabelecimento } from "@aurea/contracts";
import { AppError } from "../../../shared/errors/AppError";

/**
 * Nome e link público do PRÓPRIO estabelecimento (core/0016). Qualquer papel lê.
 *
 * É também o que conserta o painel depois de um F5: o `tenant` do `AuthContext` só é preenchido
 * no login, e o `GET /auth/me` não o devolve — as mensagens de WhatsApp saíam sem o nome.
 *
 * `tenantId` vem SEMPRE de `req.tenant.id` (`withTenant` ← `req.user`), nunca da requisição.
 */
@injectable()
export class ObterEstabelecimentoService {
  constructor(@inject("PrismaClient") private readonly prisma: PrismaClient) {}

  async execute(tenantId: string): Promise<Estabelecimento> {
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { nome: true, slug: true }
    });
    // Só numa corrida com uma deleção: o `withTenant` acabou de carregar esta linha.
    if (!tenant) throw new AppError("Estabelecimento não encontrado.", 404, "TENANT_NOT_FOUND");
    // Projeção EXPLÍCITA, sem confiar só no `select`: a resposta nunca carrega `status`,
    // `stripeCustomerId` nem o que vier a ser acrescentado à linha.
    return { nome: tenant.nome, slug: tenant.slug };
  }
}

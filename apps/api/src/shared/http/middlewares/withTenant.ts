import type { NextFunction, Request, Response } from "express";
import { prisma } from "../../infra/prisma/client";
import { AppError } from "../../errors/AppError";

/**
 * INVARIANTE 1 (isolamento por tenant). Resolve o tenant da request e popula
 * `req.tenant`. Regra de segurança:
 * - Superfície PRIVADA (há `req.user`): o tenant vem do usuário autenticado —
 *   nunca de header/param — para impedir acesso cruzado entre tenants.
 * - Superfície PÚBLICA (anônima): o tenant vem do slug do link (`:tenantSlug`
 *   ou header `x-tenant-slug`).
 */
export async function withTenant(
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> {
  const tenant = req.user
    ? await prisma.tenant.findUnique({ where: { id: req.user.tenantId } })
    : await resolvePorSlug(req);

  if (!tenant || tenant.status !== "ativo") {
    throw new AppError(
      "Estabelecimento inválido ou suspenso.",
      404,
      "TENANT_NOT_FOUND"
    );
  }

  req.tenant = { id: tenant.id, slug: tenant.slug };
  next();
}

async function resolvePorSlug(req: Request) {
  const slug = req.params.tenantSlug ?? req.header("x-tenant-slug");
  if (!slug) {
    throw new AppError("Estabelecimento não informado.", 400, "TENANT_REQUIRED");
  }
  return prisma.tenant.findUnique({ where: { slug } });
}

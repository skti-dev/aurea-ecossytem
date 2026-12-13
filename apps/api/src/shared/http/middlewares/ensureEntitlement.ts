import type { NextFunction, Request, Response } from "express";
import { container } from "../../../container";
import { EntitlementsService } from "../../../core/subscriptions/services/EntitlementsService";
import { AppError } from "../../errors/AppError";

/**
 * INVARIANTE 2 (entitlement). Fábrica de middleware: garante que o tenant da
 * request tem assinatura ativa/trial do módulo. Use SEMPRE depois de `withTenant`.
 */
export function ensureEntitlement(moduleKey: string) {
  // Função NOMEADA de propósito: `publicRoutes.gate.spec.ts` percorre o stack do router e
  // identifica o portão pelo nome, para provar que nenhuma rota pública ficou sem gate.
  return async function portaoEntitlement(
    req: Request,
    _res: Response,
    next: NextFunction
  ): Promise<void> {
    if (!req.tenant) {
      throw new AppError(
        "Tenant não resolvido antes da checagem de entitlement.",
        500
      );
    }
    await container.resolve(EntitlementsService).assertAtiva(req.tenant.id, moduleKey);
    next();
  };
}

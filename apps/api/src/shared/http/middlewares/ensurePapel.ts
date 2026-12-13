import type { NextFunction, Request, Response } from "express";
import type { UserRole } from "@aurea/contracts";
import { AppError } from "../../errors/AppError";

/**
 * Portão de PAPEL do lado do lojista (core/0016) — o primeiro. Até aqui `User.role` existia e
 * não decidia nada: todo tenant tem um usuário só, o `owner`, e nenhuma rota perguntava.
 *
 * Genérico (`ensurePapel("owner")`, `ensurePapel("owner", "admin")`) para não nascer um segundo
 * middleware na próxima rota que precisar.
 *
 * ## De onde vem o papel — e por que isso importa
 *
 * `req.user.role` é populado pelo `ensureAuthenticated` a partir da **linha do banco**
 * (`ensureAuthenticated.ts:112-116`), não do token. Um usuário rebaixado perde o poder na
 * requisição seguinte, e um token forjado/antigo dizendo `owner` não vale nada.
 *
 * ## Ordem
 *
 * `ensureAuthenticated → withTenant → ensurePapel(...)`. Depois do `withTenant` para um tenant
 * suspenso continuar respondendo o mesmo `404` de toda rota privada, em vez de revelar por um
 * `403` que a sessão ainda existe.
 *
 * `papeis` é tipado pelo enum do contrato: um `ensurePapel("dono")` não compila.
 */
export function ensurePapel(...papeis: [UserRole, ...UserRole[]]) {
  return function exigirPapel(req: Request, _res: Response, next: NextFunction): void {
    if (!req.user) {
      // Defesa: só acontece se alguém montar isto antes do `ensureAuthenticated`.
      return next(new AppError("Não autenticado.", 401, "UNAUTHENTICATED"));
    }
    if (!(papeis as string[]).includes(req.user.role)) {
      return next(
        new AppError(
          "Seu papel nesta conta não permite esta ação.",
          403,
          "PAPEL_INSUFICIENTE"
        )
      );
    }
    next();
  };
}

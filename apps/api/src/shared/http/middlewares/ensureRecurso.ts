import type { NextFunction, Request, Response } from "express";
import type { RecursoPlano } from "@aurea/contracts";
import { container } from "../../../container";
import { EntitlementsService } from "../../../core/subscriptions/services/EntitlementsService";
import { AppError } from "../../errors/AppError";

/**
 * Recurso por plano (core/0039) — o SEGUNDO portão, dentro de um módulo.
 *
 * Fábrica de middleware: garante que o tenant da request tem o plano mínimo do recurso
 * (`RECURSOS_DE_PLANO` em `@aurea/contracts`). Abaixo dele ⇒ `402 PLANO_INSUFICIENTE`; módulo não
 * liberado ⇒ `402 ENTITLEMENT_REQUIRED`, como o portão do módulo.
 *
 * Regras de montagem (travadas por `shared/http/recursos.gate.spec.ts`):
 * - **depois** do portão do módulo (`ensureEntitlement`), nunca no lugar dele;
 * - **por rota**, nunca num `router.use` (o `cobranca.gate` exige a lista exata do router privado);
 * - **só em rota privada** (com `ensureAuthenticated` antes). Na superfície pública o `402` diria
 *   a qualquer anônimo com o slug se o estabelecimento é Premium.
 *
 * Convenção para quem usa (D2 — descer de plano guarda e pausa):
 * - listar/ver o que já existe ⇒ só o portão do módulo (o lojista vê o que tinha, travado);
 * - criar, editar, ligar, apagar ⇒ este portão;
 * - USO EFETIVO (preço no agendar, job, e-mail) ⇒ `EntitlementsService.recursoLiberado` no serviço,
 *   na hora do uso, sem erro.
 *
 * Função NOMEADA (`portaoRecurso`) de propósito: os gates identificam o portão pelo nome, e o
 * prefixo `portao` faz o gate do admin proibi-lo lá.
 */
export function ensureRecurso(recurso: RecursoPlano) {
  return async function portaoRecurso(
    req: Request,
    _res: Response,
    next: NextFunction
  ): Promise<void> {
    if (!req.tenant) {
      throw new AppError(
        "Tenant não resolvido antes da checagem do recurso de plano.",
        500
      );
    }
    await container.resolve(EntitlementsService).assertRecurso(req.tenant.id, recurso);
    next();
  };
}

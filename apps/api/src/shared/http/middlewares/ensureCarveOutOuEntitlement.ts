import type { NextFunction, Request, Response } from "express";
import { carveOutAtiva } from "@aurea/contracts";
import { container } from "../../../container";
import { EntitlementsService } from "../../../core/subscriptions/services/EntitlementsService";
import { AppError } from "../../errors/AppError";

/**
 * INVARIANTE 2 — variante com CARVE-OUT (0004). Use SEMPRE depois de `withTenant`.
 *
 * Igual ao `ensureEntitlement`, com uma exceção deliberada e limitada: rotas em que o
 * consumidor-final apenas **age sobre uma reserva que já existe** continuam abertas por
 * `DIAS_CARVE_OUT` depois que o acesso do lojista acaba.
 *
 * O motivo é coerência: a 0004 mantém as notificações saindo para reservas já marcadas.
 * Um lembrete que aponta para uma página morta é pior do que lembrete nenhum — mandaríamos
 * o cliente para um erro que ele não tem como resolver, sobre um horário que ele marcou de
 * boa-fé.
 *
 * Por que isto não é uma fresta de tier grátis:
 * - as únicas rotas que a usam **consultam** e **cancelam**; não existe reagendar por
 *   token, então nada de ocupação nova nasce por aqui — e cancelar até *reduz* uso;
 * - `hold`/`confirmar` seguem sob o `ensureEntitlement` normal, então a população de
 *   reservas alcançáveis é fechada no momento do vencimento e só encolhe;
 * - a exceção **expira** (`carveOutAtiva`), então a cauda é limitada por construção;
 * - `withTenant` roda antes e barra tenant suspenso — abuso continua sendo cortado na hora.
 */
export function ensureCarveOutOuEntitlement(moduleKey: string) {
  // Nomeada de propósito — ver `ensureEntitlement`: o guarda do split reconhece pelo nome.
  return async function portaoCarveOut(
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

    const situacao = await container
      .resolve(EntitlementsService)
      .situacao(req.tenant.id, moduleKey);

    const permitido =
      situacao !== null &&
      (situacao.liberado ||
        carveOutAtiva({ fimDoAcesso: situacao.fimDoAcesso, agora: new Date() }));

    if (!permitido) {
      throw new AppError(
        "Assinatura do módulo inativa para este estabelecimento.",
        402,
        "ENTITLEMENT_REQUIRED"
      );
    }

    next();
  };
}

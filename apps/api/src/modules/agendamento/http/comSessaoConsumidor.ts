import type { NextFunction, Request, Response } from "express";
import { container } from "../../../container";
import { LerSessaoConsumidorService } from "../services/consumidor/LerSessaoConsumidorService";
import { COOKIE_CONSUMIDOR, setCookieConsumidor } from "./cookieConsumidor";

/**
 * Lê a sessão do consumidor, se houver, e a põe em `req.consumidor` (agendamento/0023, D6).
 *
 * - Roda **por rota**, sempre depois do `withTenant` do router (precisa de `req.tenant`).
 * - **Nunca recusa**: sem cookie, cookie inválido ou de outro estabelecimento → segue anônimo.
 * - ⚠️ Preenche `req.consumidor`, **NUNCA `req.user`**: o `withTenant` troca a fonte do tenant
 *   (slug → usuário) quando `req.user` existe. Ver o aviso em `shared/types/express.d.ts`.
 *
 * Nomeadas (`function`), porque o `publicRoutes.gate.spec.ts` trava a lista exata de rotas que as
 * usam pelo `name` no stack do router.
 */
export async function comSessaoConsumidor(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  await lerSessao(req, res, true);
  next();
}

/** A mesma leitura, sem renovar: usada no `sair` (renovar e apagar na mesma resposta, não). */
export async function comSessaoConsumidorSemRenovar(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  await lerSessao(req, res, false);
  next();
}

async function lerSessao(req: Request, res: Response, renovar: boolean): Promise<void> {
  const token: unknown = req.cookies?.[COOKIE_CONSUMIDOR];
  if (typeof token !== "string" || !req.tenant) return;

  const sessao = await container
    .resolve(LerSessaoConsumidorService)
    .execute({ tenantId: req.tenant.id, token, renovar });
  if (!sessao) return;

  req.consumidor = { ...sessao.consumidor, sessaoId: sessao.sessaoId };
  if (sessao.renovada) setCookieConsumidor(res, req.tenant.slug, token);
}

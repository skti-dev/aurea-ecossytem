import type { NextFunction, Request, Response } from "express";
import { AppError } from "../../../shared/errors/AppError";
import { prisma } from "../../../shared/infra/prisma/client";
import { TOLERANCIA_REVOGACAO_S } from "../../../shared/auth/toleranciaRevogacao";
import { verificarTokenAdmin } from "../services/auth/tokenAdmin";

/**
 * Portão da área administrativa (0008) — **o primeiro RBAC do sistema**.
 *
 * Até aqui, `role` viajava no JWT do assinante e era lido do banco, mas **não decidia nada**:
 * não existia `ensureRole` em lugar nenhum. Este middleware é o primeiro portão de papel do
 * Aurea, e ele nasce como portão **separado** em vez de uma condição dentro do
 * `ensureAuthenticated` — assim nada que hoje funciona passa a depender dele.
 *
 * ## Bearer, e só bearer (decisão D1)
 *
 * ⚠️ **Não lê cookie, em hipótese nenhuma.** É o que faz a fronteira de app virar fronteira de
 * credencial: o cookie do assinante é gravado pela api e o navegador o anexa pelo **destino**
 * da requisição, então um XSS no painel conseguiria chamar `/admin/*` com ele junto. Um header
 * `Authorization` o navegador não anexa sozinho, e a memória do app administrativo não é
 * alcançável de outra origem.
 *
 * Quem "melhorar" isto aceitando cookie desfaz a decisão inteira, e a suíte tem teste para isso.
 *
 * ## A ordem, e o que cada passo fecha
 *
 * ```
 * token ausente             → 401
 * jwt.verify falha          → 401   ← token do painel morre AQUI (segredo diferente)
 * typ !== "admin"           → 401   ← um desafio de 2FA não é sessão
 * admin não existe          → 401
 * admin.ativo === false     → 401   ← desligar vale na requisição seguinte
 * iat ausente               → 401   (fail-closed, igual à 0007)
 * senhaAlteradaEm > iat+TOL → 401   ← o CLI de quebra-vidro derruba as sessões abertas
 * ```
 *
 * Consulta ao banco em toda requisição, como o `ensureAuthenticated` desde a 0007 — e pela mesma
 * razão: sem ela, desativar um admin não derrubaria a sessão dele até o token expirar, e é
 * justamente quando se desativa alguém que isso importa.
 *
 * ⚠️ Popula `req.admin` e **nunca** `req.user`/`req.tenant`. Ver `express.d.ts`.
 */
export async function ensureAdmin(
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> {
  const invalido = new AppError("Token inválido ou expirado.", 401, "UNAUTHENTICATED");

  const header = req.header("authorization");
  const token = header?.startsWith("Bearer ") ? header.slice(7) : undefined;
  if (!token) {
    throw new AppError("Token de autenticação ausente.", 401, "UNAUTHENTICATED");
  }

  let payload: { sub?: string; typ?: string; iat?: number };
  try {
    payload = verificarTokenAdmin(token);
  } catch {
    throw invalido;
  }

  // Um `desafioToken` é emitido ANTES do segundo fator. Sem esta linha, parar no meio do login
  // e usar o que veio na resposta seria uma sessão — e o TOTP viraria decoração.
  if (payload.typ !== "admin" || !payload.sub) {
    throw invalido;
  }

  const admin = await prisma.platformAdmin.findUnique({
    where: { id: payload.sub },
    select: { id: true, email: true, ativo: true, senhaAlteradaEm: true }
  });

  // Conta apagada ou desativada: o token continua criptograficamente válido, e é exatamente por
  // isso que a consulta acima existe. Mesma resposta de token inválido — não há o que
  // distinguir para quem chama.
  if (!admin || !admin.ativo) {
    throw invalido;
  }

  // REVOGAÇÃO POR TROCA DE SENHA. Os dois lados truncados ao segundo, com a folga de
  // `TOLERANCIA_REVOGACAO_S` (ver o docstring dela — os relógios são o mesmo, mas o `iat` é
  // truncado). `iat` ausente é FAIL-CLOSED: um token que não prova ser posterior à troca não
  // pode valer.
  const alteradaEmS = Math.floor(admin.senhaAlteradaEm.getTime() / 1000);
  if (payload.iat === undefined || alteradaEmS > payload.iat + TOLERANCIA_REVOGACAO_S) {
    throw new AppError("Sua senha foi alterada. Entre novamente.", 401, "SESSAO_REVOGADA");
  }

  req.admin = { id: admin.id, email: admin.email };
  next();
}

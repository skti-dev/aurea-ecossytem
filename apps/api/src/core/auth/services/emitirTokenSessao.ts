import jwt, { type SignOptions } from "jsonwebtoken";
import { env } from "../../../env";

interface UsuarioSessao {
  id: string;
  role: string;
}

interface TenantSessao {
  id: string;
}

/**
 * Emite o JWT de sessão do assinante. Payload canônico: `sub` = id do usuário,
 * `tenantId` (INVARIANTE 1 — o token carrega o dono), `role`. Expiração de `env`.
 *
 * Fonte ÚNICA de emissão de token, reusada pelo login (0001) e pelo onboarding (0002),
 * para não duplicar `jwt.sign`/payload em dois lugares.
 */
export function emitirTokenSessao(user: UsuarioSessao, tenant: TenantSessao): string {
  const signOptions: SignOptions = {
    subject: user.id,
    expiresIn: env.JWT_EXPIRES_IN as SignOptions["expiresIn"]
  };

  return jwt.sign(
    { tenantId: tenant.id, role: user.role },
    env.JWT_SECRET,
    signOptions
  );
}

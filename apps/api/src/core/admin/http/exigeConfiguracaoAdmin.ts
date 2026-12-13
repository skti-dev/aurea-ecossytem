import type { NextFunction, Request, Response } from "express";
import { env } from "../../../env";
import { AppError } from "../../../shared/errors/AppError";

/**
 * Portão de configuração da área administrativa (0008). **Primeira camada do router `/admin`.**
 *
 * Sem os segredos próprios, a superfície inteira responde `503` — inclusive `/admin/login`.
 * Mesmo padrão fail-closed do Stripe (0005) e do R2: a api sobe normal, e só o que não pode
 * funcionar com segurança fica indisponível.
 *
 * ## Os três motivos de recusa, e por que o terceiro existe
 *
 * 1. **Sem `ADMIN_JWT_SECRET`** — não há como assinar sessão de admin.
 * 2. **Sem `ADMIN_TOTP_KEY`** — não há como cifrar/decifrar o segundo fator, e guardá-lo em
 *    claro não é uma degradação aceitável para ESTA conta.
 * 3. **`ADMIN_JWT_SECRET === JWT_SECRET`** — achado **A3** do `invariantes-guard`.
 *
 * ⚠️ O terceiro é o que impede a decisão **D8** de virar aspiração. A separação entre a sessão
 * do assinante e a do super-admin é **criptográfica** de propósito: com segredos distintos, um
 * token do painel não passa nem no `jwt.verify` do `ensureAdmin`, e não depende de ninguém
 * lembrar de comparar uma claim. Copiar o valor do assinante para a env nova é o caminho mais
 * provável de configuração — é o que alguém faz para "fazer subir" —, e com os dois iguais a
 * defesa silenciosamente vira aquela comparação de claim que ela existe para não ser.
 *
 * ⚠️ E **jamais** um fallback do tipo `ADMIN_JWT_SECRET ?? JWT_SECRET`. O fallback
 * "conveniente" faria um deploy sem a env produzir uma superfície de administração assinada
 * pelo mesmo segredo do assinante, sem erro nenhum aparecer.
 */
export function exigeConfiguracaoAdmin(
  _req: Request,
  _res: Response,
  next: NextFunction
): void {
  const indisponivel = new AppError(
    "A área administrativa não está disponível no momento.",
    503,
    "ADMIN_INDISPONIVEL"
  );

  if (!env.ADMIN_JWT_SECRET || !env.ADMIN_TOTP_KEY) {
    throw indisponivel;
  }

  if (env.ADMIN_JWT_SECRET === env.JWT_SECRET) {
    // Erro de configuração, e o log é para quem opera — a resposta segue sendo a genérica, para
    // não contar a um anônimo o estado do nosso ambiente.
    console.error(
      "[admin] ADMIN_JWT_SECRET é igual ao JWT_SECRET. A separação entre a sessão do " +
        "assinante e a do super-admin deixaria de ser criptográfica. Gere um segredo próprio."
    );
    throw indisponivel;
  }

  next();
}

/**
 * Os segredos, já validados. Só chamável atrás do portão acima — daí o `throw` em vez de
 * `string | undefined`, que espalharia `!` por todo serviço de admin.
 */
export function segredosAdmin(): { jwt: string; totp: string } {
  if (!env.ADMIN_JWT_SECRET || !env.ADMIN_TOTP_KEY) {
    throw new AppError(
      "A área administrativa não está disponível no momento.",
      503,
      "ADMIN_INDISPONIVEL"
    );
  }
  return { jwt: env.ADMIN_JWT_SECRET, totp: env.ADMIN_TOTP_KEY };
}

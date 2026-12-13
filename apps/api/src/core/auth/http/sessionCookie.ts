import type { CookieOptions, Response } from "express";
import { env } from "../../../env";

/** Nome do cookie de sessão do assinante (JWT httpOnly). */
export const SESSION_COOKIE = "aurea.token";

const SETE_DIAS_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Opções do cookie de sessão. httpOnly (JS não lê) + SameSite=Lax (painel e API
 * ficam na mesma raiz de domínio, então o cookie viaja entre os subdomínios).
 * `secure` é ligado por env em produção (HTTPS obrigatório).
 */
function baseOptions(): CookieOptions {
  return {
    httpOnly: true,
    secure: env.COOKIE_SECURE,
    sameSite: "lax",
    path: "/"
  };
}

/** Grava o JWT da sessão no cookie httpOnly. */
export function setSessionCookie(res: Response, token: string): void {
  res.cookie(SESSION_COOKIE, token, { ...baseOptions(), maxAge: SETE_DIAS_MS });
}

/** Remove o cookie de sessão (logout). Mesmas opções, sem maxAge. */
export function clearSessionCookie(res: Response): void {
  res.clearCookie(SESSION_COOKIE, baseOptions());
}

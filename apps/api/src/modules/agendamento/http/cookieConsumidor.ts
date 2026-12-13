import type { CookieOptions, Response } from "express";
import { DIAS_SESSAO_CONSUMIDOR } from "@aurea/contracts";
import { env } from "../../../env";

/**
 * Cookie da sessão do consumidor (agendamento/0023, D5).
 *
 * - **Nome próprio**, diferente do `aurea.token` do painel: o `ensureAuthenticated` nunca o lê, e
 *   ele nunca é confundido com uma sessão de assinante.
 * - **`path` por estabelecimento**: o navegador só o manda para as rotas públicas daquele slug
 *   (pela RFC 6265, `…/public/ana` não casa `…/public/ana-maria`). O slug vem SEMPRE do
 *   `req.tenant.slug` — o canônico do banco —, nunca de `req.params`. É defesa em profundidade: a
 *   barreira é a comparação de tenant no `LerSessaoConsumidorService`.
 * - `httpOnly` (o JS do `agendar` nunca lê), `SameSite=Lax` (vale porque `agendar` e api ficam no
 *   mesmo site — ver R1 da spec), `Secure` por env.
 * - ⚠️ O `path` supõe a api servida na RAIZ do host. Um proxy com prefixo (`/api`) faria o cookie
 *   nunca voltar: item do checklist de deploy.
 */
export const COOKIE_CONSUMIDOR = "aurea.consumidor";

const DURACAO_MS = DIAS_SESSAO_CONSUMIDOR * 24 * 60 * 60 * 1000;

function opcoes(slug: string): CookieOptions {
  return {
    httpOnly: true,
    secure: env.COOKIE_SECURE,
    sameSite: "lax",
    path: `/modules/agendamento/public/${slug}`
  };
}

export function setCookieConsumidor(res: Response, slug: string, token: string): void {
  res.cookie(COOKIE_CONSUMIDOR, token, { ...opcoes(slug), maxAge: DURACAO_MS });
}

export function clearCookieConsumidor(res: Response, slug: string): void {
  res.clearCookie(COOKIE_CONSUMIDOR, opcoes(slug));
}

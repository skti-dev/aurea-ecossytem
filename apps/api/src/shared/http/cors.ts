import cors, { type CorsOptions } from "cors";
import type { NextFunction, Request, Response } from "express";
import { env } from "../../env";

/**
 * CORS POR ORIGEM (core/0022) — quem pode mandar o cookie de sessão à api, e onde.
 *
 * ## O problema que isto fecha (#54, achado A4 da 0010)
 *
 * Antes era `cors({ origin: env.CORS_ORIGINS, credentials: true })`: o `credentials` valia para
 * **toda** origem da whitelist. Quando a origem do admin entrou nela, herdou o direito de fazer
 * requisições **com o cookie do lojista** e ler a resposta — direito que o admin não usa (a sessão
 * dele é bearer em memória, decisão D1 da 0008) e que só serviria a um script hostil naquela
 * origem. O `withCredentials: false` do axios do admin não fechava nada: quem concede é o
 * navegador, a partir do header que ESTA função devolve.
 *
 * ## A política
 *
 * - **`/admin` é exclusivo de `CORS_ORIGINS_ADMIN`, e sem credenciais.** Nenhuma origem do painel
 *   ou do agendar recebe CORS ali (D2b): uma configuração velha, com a origem do admin ainda em
 *   `CORS_ORIGINS`, quebra o login do admin na hora — em vez de manter credenciais em silêncio.
 * - **Fora de `/admin`, só `CORS_ORIGINS`, com credenciais.** A origem do admin é desconhecida ali.
 * - Qualquer outra combinação: nenhum header CORS.
 *
 * ⚠️ CORS controla **ler** a resposta e **liberar** requisições com preflight. Uma requisição
 * simples com `credentials: "include"` ainda sai com o cookie (o navegador só bloqueia a leitura) —
 * isso é CSRF same-site, não CORS, e quem o fecha é o `exigeCabecalhoProprio` (core/0034): mutação com
 * cookie exige o header `x-aurea-cliente`, que força o preflight decidido aqui. A regra 2 do `apps/admin/CLAUDE.md`
 * continua valendo como defesa em profundidade.
 */

/** Prefixo da área administrativa. Também é onde `shared/http/routes.ts` monta o router dela. */
export const PREFIXO_ADMIN = "/admin";

/** Cache do preflight no navegador (24 h) — reduz OPTIONS repetidos. */
const MAX_AGE_PREFLIGHT_S = 86400;

/**
 * O caminho é da área administrativa?
 *
 * Em minúsculas porque o Express casa `routes.use("/admin")` **sem diferenciar caixa**:
 * `/ADMIN/login` é servido pelo router do admin, e precisa cair na política dele (R2-1 do guard).
 * Exige `/admin` exato ou `/admin/` — `/administracao` não é admin.
 */
export function ehRotaAdmin(caminho: string): boolean {
  const c = caminho.toLowerCase();
  return c === PREFIXO_ADMIN || c.startsWith(`${PREFIXO_ADMIN}/`);
}

interface ListasDeOrigens {
  CORS_ORIGINS: readonly string[];
  CORS_ORIGINS_ADMIN: readonly string[];
}

/**
 * Opções do `cors` para UMA requisição. Pura — as listas são injetáveis para o teste unitário.
 *
 * `origin: <string>` faz o pacote refletir a origem (e acrescentar `Vary: Origin`);
 * `origin: false` faz ele seguir sem header nenhum; `credentials` só vira header quando `true`.
 */
export function politicaCors(
  origem: string | undefined,
  caminho: string,
  listas: ListasDeOrigens = env
): CorsOptions {
  if (!origem) return { origin: false };

  if (ehRotaAdmin(caminho)) {
    return listas.CORS_ORIGINS_ADMIN.includes(origem)
      ? { origin: origem, credentials: false, maxAge: MAX_AGE_PREFLIGHT_S }
      : { origin: false };
  }

  return listas.CORS_ORIGINS.includes(origem)
    ? { origin: origem, credentials: true, maxAge: MAX_AGE_PREFLIGHT_S }
    : { origin: false };
}

const corsDelegado = cors((req, cb) =>
  cb(null, politicaCors(req.headers.origin, (req as Request).path))
);

/**
 * O middleware montado no `app.ts`.
 *
 * Dois detalhes que o `cors` sozinho não faria com opções por requisição:
 *
 * - **`Vary: Origin` sempre.** Com `origin: false` o pacote não emite header nenhum; uma resposta
 *   sem CORS cacheada por um proxy seria servida depois a uma origem permitida (A4/CR2).
 * - **Preflight recusado termina em `204` sem CORS**, como era antes. Sem isto ele desceria ao
 *   roteador e, em `/admin`, bateria no `ensureAdmin` (401) — sem vazar nada, mas mudando um
 *   comportamento à toa (CR1). Preflight **permitido** o `cors` já encerra sozinho, então este
 *   ramo só vê os recusados.
 */
export function corsPorOrigem(req: Request, res: Response, next: NextFunction): void {
  res.vary("Origin");
  corsDelegado(req, res, (err?: unknown) => {
    if (err) return next(err);
    if (req.method === "OPTIONS") {
      res.statusCode = 204;
      res.setHeader("Content-Length", "0");
      res.end();
      return;
    }
    next();
  });
}

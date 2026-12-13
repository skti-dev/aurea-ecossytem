import type { NextFunction, Request, Response } from "express";
import { CODIGO_REQUISICAO_SEM_CABECALHO, HEADER_REQUISICAO_PROPRIA } from "@aurea/contracts";
import { AppError } from "../../errors/AppError";

/** Métodos que nunca mudam estado por escolha de quem chama (R-4 da core/0034). */
const METODOS_SEGUROS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * CSRF de requisição simples (core/0034, #158): mutação COM cookie só passa com o header próprio.
 *
 * Um `<form>` ou um `fetch` sem header próprio de qualquer página do mesmo site sai com o cookie do
 * lojista (`aurea.token`) ou do consumidor (`aurea.consumidor`) e não tem preflight — e há mutação que
 * não lê corpo (logout, cancelar reserva, os DELETEs) ou que é `multipart` (a imagem). O header
 * `x-aurea-cliente` força o preflight, que o CORS por origem (core/0022) só libera para `CORS_ORIGINS`.
 *
 * - Lê o header `Cookie` CRU, não o `req.cookies`: independe do `cookieParser`, e **qualquer** cookie
 *   conta — um cookie novo nasce protegido sem ninguém lembrar de atualizar uma lista (D2).
 * - Sem cookie não há credencial ambiente a sequestrar: anônimas, bearer e admin seguem como antes.
 * - Qualquer valor não vazio do header vale — a defesa é o preflight, não o valor.
 * - O `403` é igual para toda rota e todo cookie, válido ou não: não diz nada sobre a sessão.
 *
 * ⚠️ É GLOBAL e a posição é a garantia: no `app.ts`, depois do CORS e dos webhooks, antes do
 * `express.json()` e das rotas. Travado por `shared/http/requisicaoPropria.gate.spec.ts`. Nomeada para
 * o gate reconhecer no stack.
 */
export function exigeCabecalhoProprio(req: Request, _res: Response, next: NextFunction): void {
  if (METODOS_SEGUROS.has(req.method)) return next();
  if (!req.headers.cookie) return next();
  if (req.header(HEADER_REQUISICAO_PROPRIA)) return next();
  next(new AppError("Requisição recusada.", 403, CODIGO_REQUISICAO_SEM_CABECALHO));
}

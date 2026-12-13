import type { NextFunction, Request, Response } from "express";
import { AppError } from "../../../shared/errors/AppError";

/**
 * Recusa escrita sem `Content-Type: application/json` (agendamento/0023, D11 — S4 do guard).
 *
 * No Express 4, o `express.json()` não recusa outro tipo: deixa `req.body = {}` e segue. Numa rota
 * cujo corpo é `{}` (o `sair`), um `<form>` `text/plain` de OUTRO site chegaria ao handler e
 * apagaria o cookie da vítima — logout forçado entre sites. Um `<form>` não consegue mandar
 * `application/json` sem preflight de CORS, e o preflight com credenciais só passa para
 * `CORS_ORIGINS` (core/0022 — a origem do admin não recebe CORS fora de `/admin`).
 *
 * Vai antes do rate-limit: lixo não gasta balde. Nomeada para o gate reconhecer no stack.
 */
export function exigeJson(req: Request, _res: Response, next: NextFunction): void {
  if (!req.is("application/json")) {
    throw new AppError("Envie os dados em JSON.", 415, "TIPO_NAO_SUPORTADO");
  }
  next();
}

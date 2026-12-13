import type { NextFunction, Request, Response } from "express";

/**
 * `Cache-Control: no-store` (agendamento/0024, D4 — S3 e N1 do invariantes-guard).
 *
 * Nas rotas públicas que devolvem dado de UMA pessoa (a sessão, a lista de reservas, a reserva do
 * token): nem o navegador nem um proxy no caminho guardam a resposta, o que importa num aparelho
 * compartilhado. Vai no COMEÇO da rota, antes do portão, para o `402` e os erros do handler também
 * saírem com o cabeçalho (o `errorHandler` não apaga cabeçalhos). Nomeada para o gate reconhecer no
 * stack.
 */
export function semCache(_req: Request, res: Response, next: NextFunction): void {
  res.set("Cache-Control", "no-store");
  next();
}

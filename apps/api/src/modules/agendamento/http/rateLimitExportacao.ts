import rateLimit from "express-rate-limit";
import type { Request } from "express";

/**
 * Teto da exportação da lista de clientes (agendamento/0047, D5).
 *
 * Exportar é levar a lista inteira de contatos para fora do sistema: 10 por hora é folgado para o dono que baixou,
 * mexeu e baixou de novo; mais que isso é script ou abuso de uma sessão roubada.
 *
 * - **Por TENANT**, no molde do `rateLimitNome` (core/0016): montado DEPOIS do `withTenant` (pelo `router.use`) e do
 *   `ensurePapel`, então a chave existe; o fallback para IP só vale se alguém mover o middleware de lugar.
 * - **`skipFailedRequests`**: um `400` (corpo com campo a mais) ou um `500` não queimam a cota.
 */
export const rateLimitExportacao = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  skipFailedRequests: true,
  keyGenerator: (req: Request) => req.tenant?.id ?? req.ip ?? "desconhecido",
  message: {
    status: "error",
    message: "Você exportou muitas vezes. Tente de novo mais tarde.",
    code: "RATE_LIMITED"
  }
});

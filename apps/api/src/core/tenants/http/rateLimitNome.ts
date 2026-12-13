import rateLimit from "express-rate-limit";
import type { Request } from "express";

/**
 * Teto de alterações do nome do estabelecimento (core/0016, C8).
 *
 * O nome aparece na tela pública, nos e-mails e nas faturas. Um nome que muda 50 vezes num dia
 * é abuso (ou script), não uso: 10 por 24h é folgadíssimo para quem corrige uma digitação ou
 * troca de marca.
 *
 * - **Por TENANT**, no padrão do `rateLimitAssinatura`: montado DEPOIS do `withTenant`, então a
 *   chave existe; o fallback para IP só vale se alguém mover o middleware de lugar.
 * - **`skipFailedRequests`** (guard): um `400` de digitação ou um `409` de corrida não queimam
 *   a cota — sem isto, 10 tentativas com um caractere recusado trancariam o dono por um dia.
 */
export const rateLimitNome = rateLimit({
  windowMs: 24 * 60 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  skipFailedRequests: true,
  keyGenerator: (req: Request) => req.tenant?.id ?? req.ip ?? "desconhecido",
  message: {
    status: "error",
    message: "O nome foi alterado muitas vezes hoje. Tente de novo amanhã.",
    code: "RATE_LIMITED"
  }
});

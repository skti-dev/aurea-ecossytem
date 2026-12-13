import rateLimit from "express-rate-limit";

/**
 * Teto de chamadas de cobrança por IP (0005).
 *
 * ⚠️ NÃO é a invariante 3 — checkout e portal são rotas PRIVADAS, atrás de sessão. O motivo é
 * outro: cada chamada cria objeto na NOSSA conta do Stripe (customer, checkout session, portal
 * session). Uma sessão autenticada em laço geraria lixo indefinidamente na conta e consumiria
 * cota de API. O limite existe para o custo, não para o anonimato.
 *
 * 10/h é folgado para uso humano (assinar é evento raro) e apertado para laço.
 */
export const rateLimitCobranca = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    status: "error",
    message: "Muitas tentativas. Aguarde alguns minutos e tente novamente.",
    code: "RATE_LIMITED"
  }
});

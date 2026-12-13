import rateLimit from "express-rate-limit";

/**
 * INVARIANTE 3 (endurecimento) — teto por IP do webhook do Stripe (0005).
 *
 * A rota é pública e anônima, então ganha rate-limit como todas as outras. Mas o que protege
 * a INTEGRIDADE aqui não é este limite e sim a verificação de assinatura, que roda antes de
 * qualquer acesso ao banco: sem a chave, nenhuma requisição chega perto de escrever. Este
 * limite existe para o custo de CPU do HMAC e para a rota não virar amplificador.
 *
 * 100/min é generoso de propósito: o Stripe entrega em rajada (uma renovação mensal dispara
 * vários eventos por assinatura, e ele reentrega). Apertar demais aqui produziria 429 para o
 * Stripe — que degrada em atraso, porque ele reentrega, mas atraso na promoção de uma
 * assinatura paga é o pior resultado possível desta feature.
 */
export const rateLimitWebhook = rateLimit({
  windowMs: 60 * 1000,
  max: 100,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    status: "error",
    message: "Muitas requisições.",
    code: "RATE_LIMITED"
  }
});

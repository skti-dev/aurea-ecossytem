import rateLimit from "express-rate-limit";

/**
 * INVARIANTE 3 — teto por IP do webhook CONNECT (core/0020). Mesmos números e mesmo raciocínio do
 * `rateLimitWebhook` da 0005, mas instância PRÓPRIA: uma rajada num webhook não esvazia o balde do
 * outro.
 *
 * Quem protege a integridade é a assinatura, verificada antes de qualquer banco. Este limite é
 * custo de CPU do HMAC e anti-amplificação. ⚠️ Atrás do túnel ele depende de `TRUST_PROXY=1`, senão
 * todo evento conta no IP do túnel.
 *
 * agendamento/0029: sobe de 100 para 300/min. Com o pagamento na reserva, TODOS os eventos de pagamento do
 * dashboard do lojista (inclusive os dele, fora do Aurea) chegam a este endpoint, vindos de poucos IPs do
 * Stripe. Um 429 eventual é coberto pela tela de retorno e pelo job de pagamentos.
 */
export const rateLimitWebhookConnect = rateLimit({
  windowMs: 60 * 1000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    status: "error",
    message: "Muitas requisições.",
    code: "RATE_LIMITED"
  }
});

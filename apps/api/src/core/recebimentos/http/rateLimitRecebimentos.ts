import rateLimit from "express-rate-limit";
import type { Request } from "express";

/**
 * Tetos das rotas PRIVADAS de recebimentos (core/0020). Não são a invariante 3 — as rotas estão
 * atrás de sessão. O motivo é CUSTO: o GET pode reler a conta no Stripe, e o POST cria objetos lá.
 *
 * ⚠️ Montados DEPOIS de `ensureAuthenticated → withTenant` (e do `ensurePapel`, no POST), com chave
 * por TENANT — a lição do `rateLimitAssinatura` da 0013: antes da sessão a conta seria por IP, e
 * atrás do túnel sem `TRUST_PROXY` isso é um balde só para todos os lojistas, em que um anônimo
 * debita a cota de todo mundo. Assim, um lojista em laço só prejudica a si mesmo, e um `operador`
 * que leva 403 não consome a cota do dono.
 */
const porTenant = (req: Request) => req.tenant?.id ?? req.ip ?? "desconhecido";

/** GET: 120/h. Folgado para uso humano (abrir a tela, voltar do cadastro, focar a aba). */
export const rateLimitRecebimentos = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: porTenant,
  message: {
    status: "error",
    message: "Muitas consultas seguidas. Aguarde alguns instantes e recarregue a página.",
    code: "RATE_LIMITED"
  }
});

/** POST: 10/h. Cada chamada pode criar conta e link no Stripe. */
export const rateLimitCadastroRecebimento = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: porTenant,
  message: {
    status: "error",
    message: "Muitas tentativas seguidas. Aguarde um pouco e tente de novo.",
    code: "RATE_LIMITED"
  }
});

/**
 * Vínculo de conta Stripe existente (core/0041, E13): um limitador POR ROTA, 10/h por tenant cada. O `state` tem 256
 * bits (não há o que adivinhar); o teto é contra laço e custo, e o `access_denied` (cancelar no Stripe) nem chama a
 * api. Instâncias separadas: quem iniciou e cancelou várias vezes ainda confirma.
 */
const MENSAGEM_VINCULO = {
  status: "error",
  message: "Muitas tentativas de ligar a conta do Stripe nesta hora. Aguarde um pouco e tente de novo.",
  code: "RATE_LIMITED"
};

export const rateLimitIniciarVinculo = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: porTenant,
  message: MENSAGEM_VINCULO
});

export const rateLimitConfirmarVinculo = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: porTenant,
  message: MENSAGEM_VINCULO
});

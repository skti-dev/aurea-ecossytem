import rateLimit from "express-rate-limit";
import { chaveDoIp, chaveDoIp56, FATOR_AGREGADO_56 } from "../../../shared/http/ipAnonimo";

/**
 * INVARIANTE 3 (endurecimento) — limites por rede das três rotas anônimas do cadastro.
 *
 * Chave (core/0026, D2): a REDE /64 do IPv6 (`chaveDoIp`; IPv4 segue o endereço) com o teto de sempre, e um AGREGADO
 * pelo bloco /56 (`chaveDoIp56`, teto `FATOR_AGREGADO_56` vezes o da rede) montado logo depois na rota — mesmo par da
 * superfície pública do agendamento (0036, D1). O `core/limitadoresAnonimos.gate.spec.ts` trava nome, chave e teto.
 *
 * ⚠️ Nenhum destes é o que fecha e-mail-bombing. Rotacionar IP é barato, e o
 * `invariantes-guard` construiu o cenário: quem ataca ignora o limite por IP e o contador que
 * vive na linha do cadastro. Quem fecha aquele caso é o teto por DESTINO, em Redis
 * (`EnviarEmailService`). Estes limites existem para custo (CPU, bcrypt, banco) e para
 * conter criação em massa — que é outro problema.
 */

const resposta = {
  status: "error",
  message: "Muitas tentativas. Tente novamente mais tarde.",
  code: "RATE_LIMITED"
};

const respostaCadastro = {
  ...resposta,
  message: "Muitas tentativas de cadastro. Tente novamente mais tarde."
};

/**
 * Cadastro: 5 por rede a cada hora. Mantido da 0002 — segue sendo a rota mais cara do trio
 * (bcrypt + escrita + envio).
 */
export const onboardingRateLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: chaveDoIp,
  message: respostaCadastro
});

export const onboardingRateLimiterAgregado = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 5 * FATOR_AGREGADO_56,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: chaveDoIp56,
  message: respostaCadastro
});

/**
 * Confirmação: 10 por rede a cada hora. Um pouco mais folgado que o cadastro porque a pessoa
 * legítima pode reabrir o link (voltar no histórico, clicar duas vezes, trocar de navegador)
 * e não queremos que isso vire bloqueio. Adivinhar o token não é ameaça — são 256 bits.
 */
export const confirmacaoRateLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: chaveDoIp,
  message: resposta
});

export const confirmacaoRateLimiterAgregado = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 10 * FATOR_AGREGADO_56,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: chaveDoIp56,
  message: resposta
});

/** Reenvio: 5 por rede a cada hora, igual ao cadastro — as duas disparam e-mail. */
export const reenvioRateLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: chaveDoIp,
  message: resposta
});

export const reenvioRateLimiterAgregado = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 5 * FATOR_AGREGADO_56,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: chaveDoIp56,
  message: resposta
});

/** Só para testes: zera a rede e o bloco de cada IP nos três limitadores do cadastro (o `resetKey` quer a CHAVE). */
export async function reiniciarLimitadoresCadastroParaTestes(
  ips: readonly string[] = ["::ffff:127.0.0.1", "127.0.0.1", "::1"]
): Promise<void> {
  for (const ip of ips) {
    for (const l of [onboardingRateLimiter, confirmacaoRateLimiter, reenvioRateLimiter]) await l.resetKey(chaveDoIp({ ip }));
    for (const l of [onboardingRateLimiterAgregado, confirmacaoRateLimiterAgregado, reenvioRateLimiterAgregado]) await l.resetKey(chaveDoIp56({ ip }));
  }
}

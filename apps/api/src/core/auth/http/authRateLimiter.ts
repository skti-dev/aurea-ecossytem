import rateLimit from "express-rate-limit";
import type { Request } from "express";
import { chaveDoIp, chaveDoIp56, FATOR_AGREGADO_56 } from "../../../shared/http/ipAnonimo";

/**
 * Chave (core/0026, D2): as três rotas anônimas daqui contam pela REDE /64 do IPv6 (`chaveDoIp`; IPv4 segue o endereço),
 * com o teto de sempre, e cada uma tem um AGREGADO pelo bloco /56 (`chaveDoIp56`, teto `FATOR_AGREGADO_56` vezes o da
 * rede), montado logo depois na rota. Contando por endereço, quem tem uma rede IPv6 trocava de endereço a cada
 * tentativa. Mesmo par da superfície pública do agendamento (0036, D1). O `core/limitadoresAnonimos.gate.spec.ts` trava
 * nome, chave e teto.
 */

const respostaLogin = {
  status: "error",
  message: "Muitas tentativas de login. Tente novamente mais tarde.",
  code: "RATE_LIMITED"
};

/**
 * INVARIANTE 3 (endurecimento): rate-limit no login para mitigar brute force.
 * 10 tentativas por rede a cada 15 minutos.
 */
export const authRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: chaveDoIp,
  message: respostaLogin
});

export const authRateLimiterAgregado = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10 * FATOR_AGREGADO_56,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: chaveDoIp56,
  message: respostaLogin
});

/**
 * INVARIANTE 3 — limites das duas rotas anônimas da recuperação de senha (0007).
 *
 * ⚠️ **Nenhum dos dois fecha e-mail-bombing**, e isso precisa estar dito para ninguém confiar
 * neles como se fechassem: rotacionar IP é barato, e o `invariantes-guard` da 0006 construiu o
 * cenário. Quem fecha aquele caso é o teto por **DESTINO** em Redis
 * (`EnviarEmailService`), somado ao teto por **conta** (`MAX_ENVIOS_REDEFINICAO` = 3), que é
 * menor que o por destino de propósito — para o atacante não esgotar a caixa da vítima.
 * Estes limites aqui existem para custo (CPU, bcrypt, banco) e para conter varredura.
 */

const respostaSenha = {
  status: "error",
  message: "Muitas tentativas. Tente novamente mais tarde.",
  code: "RATE_LIMITED"
};

/** Pedido do link: 5 por rede a cada hora, igual ao cadastro — as duas disparam e-mail. */
export const esqueciSenhaRateLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: chaveDoIp,
  message: respostaSenha
});

export const esqueciSenhaRateLimiterAgregado = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 5 * FATOR_AGREGADO_56,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: chaveDoIp56,
  message: respostaSenha
});

/**
 * Redefinição: 10 por rede a cada hora. Mais folgado que o pedido porque a pessoa legítima pode
 * errar a senha nova algumas vezes (o piso da 0006 recusa senha fraca) e reabrir o link. E
 * adivinhar o token não é ameaça a conter — são 256 bits, então não existe "tentar de novo".
 */
export const redefinirSenhaRateLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: chaveDoIp,
  message: respostaSenha
});

export const redefinirSenhaRateLimiterAgregado = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 10 * FATOR_AGREGADO_56,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: chaveDoIp56,
  message: respostaSenha
});

/**
 * Troca de senha logado (core/0021): 10 requisições a cada 15 min, **por USUÁRIO**.
 *
 * ⚠️ **Não por IP** (ajuste A1 do `invariantes-guard`). Com `TRUST_PROXY` desligado (o default de
 * `env.ts`), `req.ip` é o do túnel para todo mundo, e um balde por IP viraria um balde GLOBAL: um
 * lojista com 10 tentativas travaria a troca de senha de todos. Mesma armadilha documentada em
 * `rateLimitAssinatura.ts`. Montado DEPOIS do `ensureAuthenticated`, então `req.user` existe; o
 * fallback para IP só vale se alguém mover o middleware de lugar.
 *
 * Diverge do `rateLimitNome` (por tenant, `skipFailedRequests`) de propósito: aqui a chave é a
 * PESSOA (um operador não gasta a cota do dono) e TODA tentativa conta, porque cada uma custa um
 * bcrypt. A defesa contra adivinhar a senha atual é o teto de FALHAS do `TrocarSenhaService`
 * (Redis); este aqui é custo.
 */
export const trocarSenhaRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req: Request) => req.user?.id ?? req.ip ?? "desconhecido",
  message: respostaSenha
});

/** Só para testes (singletons em memória): zera a rede e o bloco de cada IP nos limitadores anônimos daqui — o
 * `resetKey` precisa da CHAVE (o grupo), não do endereço (core/0026). */
export async function reiniciarLimitadoresAuthParaTestes(
  ips: readonly string[] = ["::ffff:127.0.0.1", "127.0.0.1", "::1"]
): Promise<void> {
  for (const ip of ips) {
    for (const l of [authRateLimiter, esqueciSenhaRateLimiter, redefinirSenhaRateLimiter]) await l.resetKey(chaveDoIp({ ip }));
    for (const l of [authRateLimiterAgregado, esqueciSenhaRateLimiterAgregado, redefinirSenhaRateLimiterAgregado]) await l.resetKey(chaveDoIp56({ ip }));
  }
}

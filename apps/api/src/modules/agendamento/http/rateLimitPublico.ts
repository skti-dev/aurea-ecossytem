import rateLimit from "express-rate-limit";
import { chaveDoIp, chaveDoIp56, FATOR_AGREGADO_56 } from "../../../shared/http/ipAnonimo";

/**
 * INVARIANTE 3 (endurecimento) — rate-limit por IP da superfície PÚBLICA de agendamento (0003).
 * Modelado no `authRateLimiter` do núcleo. Aplicado no router inteiro (protege até o lookup
 * do tenant), com um limite MAIS APERTADO nas rotas de criação (hold/confirmar/cancelar).
 *
 * Chave (agendamento/0036, D1): TODO limitador daqui conta pela rede /64 no IPv6 (`chaveDoIp`; IPv4 segue o endereço) —
 * um cliente IPv6 roda por endereços à vontade dentro da própria rede. E cada um tem um AGREGADO por bloco /56
 * (`chaveDoIp56`, teto 4×), contra quem roda por redes /64 dentro da própria delegação; a rota monta os dois, o de /64
 * primeiro. O `publicRoutes.gate.spec.ts` trava as duas coisas. ⚠️ Com `keyGenerator` próprio o `express-rate-limit`
 * não roda as validações do gerador padrão (`trustProxy`, `X-Forwarded-For`): o aviso do túnel sem `TRUST_PROXY` sai
 * da própria chave (`shared/http/ipAnonimo.ts`, core/0026 D4), que o núcleo usa também.
 */

/** Teto do agregado /56 = este fator × o da rede /64 (mora em `shared/`, core/0026; reexportado aqui). */
export { FATOR_AGREGADO_56 };

const MUITAS_REQUISICOES = {
  status: "error",
  message: "Muitas requisições. Tente novamente em instantes.",
  code: "RATE_LIMITED"
};
const MUITAS_TENTATIVAS = {
  status: "error",
  message: "Muitas tentativas. Aguarde um momento e tente novamente.",
  code: "RATE_LIMITED"
};

/** Leitura (catálogo/slots): generoso, mas limita varredura. */
export const rateLimitPublicoLeitura = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: chaveDoIp,
  message: MUITAS_REQUISICOES
});

/** Criação (hold/confirmar/cancelar): apertado — anti-abuso. */
export const rateLimitPublicoCriacao = rateLimit({
  windowMs: 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: chaveDoIp,
  message: MUITAS_TENTATIVAS
});

/**
 * Pedir código de acesso (0023): 5 a cada 15 min por IP. Não é o teto que segura o abuso (esse
 * vale com rotação de IP: por destino, por tenant e global, no serviço); é o freio do IP insistente.
 */
export const rateLimitConsumidorCodigo = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: chaveDoIp,
  message: MUITAS_TENTATIVAS
});

/** Entrar com o código (0023): 10 a cada 15 min por IP. O teto por e-mail mora no serviço. */
export const rateLimitConsumidorEntrar = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: chaveDoIp,
  message: MUITAS_TENTATIVAS
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Situação do pagamento (0029, plan T9.5): a tela de retorno consulta em intervalos (5 s com recuo) por
 * até 10 min no Pix — o balde de criação (10/min, compartilhado com hold/confirmar/cancelar) estouraria
 * em 30 s e levaria junto o "pagar no local" (achado 7 da api / B1 dos fronts). Balde PRÓPRIO: 30/min por
 * IP (/64 no IPv6) + reserva. O `reservaId` só entra na chave se for uuid — senão strings arbitrárias
 * virariam chaves no MemoryStore (guard R2-5). O teto real por IP continua sendo o de leitura do router.
 */
export const rateLimitSituacaoPagamento = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => {
    const ip = chaveDoIp(req);
    const reserva = String(req.params?.reservaId ?? "");
    return UUID.test(reserva) ? `${ip}|${reserva.toLowerCase()}` : ip;
  },
  message: {
    status: "error",
    message: "Muitas consultas. Aguarde um momento.",
    code: "RATE_LIMITED"
  }
});

/**
 * Agregados por bloco /56 (agendamento/0036, D1): o mesmo limitador com teto `FATOR_AGREGADO_56`×, contado pelo bloco.
 * A situação não tem agregado: já é por reserva, e o de leitura do router a cobre.
 */
export const rateLimitPublicoLeituraAgregado = rateLimit({
  windowMs: 60 * 1000,
  max: 60 * FATOR_AGREGADO_56,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: chaveDoIp56,
  message: MUITAS_REQUISICOES
});

export const rateLimitPublicoCriacaoAgregado = rateLimit({
  windowMs: 60 * 1000,
  max: 10 * FATOR_AGREGADO_56,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: chaveDoIp56,
  message: MUITAS_TENTATIVAS
});

export const rateLimitConsumidorCodigoAgregado = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5 * FATOR_AGREGADO_56,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: chaveDoIp56,
  message: MUITAS_TENTATIVAS
});

export const rateLimitConsumidorEntrarAgregado = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10 * FATOR_AGREGADO_56,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: chaveDoIp56,
  message: MUITAS_TENTATIVAS
});

/**
 * Só para testes (os limitadores são singletons em memória): zera a rede e o bloco de cada IP em TODOS os limitadores
 * públicos — o `resetKey` precisa da CHAVE (0036: o grupo, não o endereço).
 */
export async function reiniciarLimitadoresPublicosParaTestes(
  ips: readonly string[] = ["::ffff:127.0.0.1", "127.0.0.1", "::1"]
): Promise<void> {
  const porRede = [rateLimitPublicoLeitura, rateLimitPublicoCriacao, rateLimitConsumidorCodigo, rateLimitConsumidorEntrar];
  const porBloco = [
    rateLimitPublicoLeituraAgregado,
    rateLimitPublicoCriacaoAgregado,
    rateLimitConsumidorCodigoAgregado,
    rateLimitConsumidorEntrarAgregado
  ];
  for (const ip of ips) {
    for (const l of porRede) await l.resetKey(chaveDoIp({ ip }));
    for (const l of porBloco) await l.resetKey(chaveDoIp56({ ip }));
  }
}

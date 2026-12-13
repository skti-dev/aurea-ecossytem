import type { ErrorRequestHandler } from "express";
import Stripe from "stripe";
import { ZodError } from "zod";
import { AppError } from "../errors/AppError";
import { RedisIndisponivel } from "../infra/redis/conexaoRedis";

/** Handler global de erros. Formata no envelope padrão da API (PT-BR). */
export const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  if (err instanceof AppError) {
    return res.status(err.statusCode).json({
      status: "error",
      message: err.message,
      code: err.code,
      // 0052: só quando o erro o traz — nenhum outro corpo muda.
      ...(err.detalhes ? { detalhes: err.detalhes } : {})
    });
  }

  if (err instanceof ZodError) {
    return res.status(400).json({
      status: "error",
      message: "Dados inválidos.",
      code: "VALIDATION_ERROR",
      issues: err.issues
    });
  }

  /**
   * Erro vindo do Stripe (0005).
   *
   * Sem este ramo ele cai no genérico logo abaixo: **500 com stack no log** e "Erro interno do
   * servidor" na tela — para o que, na prática, quase sempre é configuração nossa (um Price
   * que não existe, uma chave de outro ambiente, o produto apagado no dashboard). O lojista
   * lia "erro interno" e nós perdíamos o motivo no meio de um stack.
   *
   * 502 porque a verdade é essa: quem falhou foi um serviço de terceiro. A mensagem fica leiga
   * e o diagnóstico vai para o log com `type`/`code` do Stripe — que é o campo que diz o que
   * falta configurar, sem despejar o stack inteiro.
   */
  if (err instanceof Stripe.errors.StripeError) {
    console.error("[stripe]", err.type, err.code ?? "-", err.message);
    return res.status(502).json({
      status: "error",
      message: "Não foi possível iniciar a cobrança agora. Tente novamente em instantes.",
      code: "COBRANCA_INDISPONIVEL"
    });
  }

  /**
   * Redis fora (agendamento/0036, #173): indisponibilidade passageira, não erro nosso. Só o erro de conexão vira isto
   * (`RedisHoldStore.rodar`); `ReplyError` e bug seguem para o 500 abaixo. A mensagem não cita o Redis. O aviso sai no
   * máximo uma vez por minuto — com o Redis fora, toda requisição cairia aqui — e sem o caminho, que pode levar o token
   * de self-service.
   */
  if (err instanceof RedisIndisponivel) {
    avisarRedisIndisponivel();
    return res.status(503).json({
      status: "error",
      message: "Não foi possível concluir agora. Tente de novo em instantes.",
      code: "SERVICO_INDISPONIVEL"
    });
  }

  // 0036 (guard A6): o ioredis anexa ao `ReplyError` o comando com os argumentos (`command.args`) — o segredo do hold,
  // chaves com e-mail. Loga o erro sem eles.
  if (err instanceof Error && "command" in err) console.error(err.stack ?? `${err.name}: ${err.message}`);
  else console.error(err);
  return res.status(500).json({
    status: "error",
    message: "Erro interno do servidor."
  });
};

const INTERVALO_AVISO_REDIS_MS = 60_000;
let ultimoAvisoRedisMs: number | null = null;
let avisosRedisSuprimidos = 0;

function avisarRedisIndisponivel(): void {
  const agora = Date.now();
  if (ultimoAvisoRedisMs !== null && agora - ultimoAvisoRedisMs < INTERVALO_AVISO_REDIS_MS) {
    avisosRedisSuprimidos += 1;
    return;
  }
  const extra = avisosRedisSuprimidos > 0 ? ` (+${avisosRedisSuprimidos} desde o último aviso)` : "";
  console.warn(`[redis] ⚠️ requisição recusada com 503: Redis indisponível${extra}.`);
  ultimoAvisoRedisMs = agora;
  avisosRedisSuprimidos = 0;
}

/** Só para testes: o estado do aviso vive no módulo. */
export function reiniciarAvisoRedisParaTestes(): void {
  ultimoAvisoRedisMs = null;
  avisosRedisSuprimidos = 0;
}

import { inspect } from "util";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import express from "express";
import request from "supertest";
import { ReplyError } from "ioredis";
import { MaxRetriesPerRequestError } from "ioredis/built/errors";
import { AppError } from "../errors/AppError";
import { RedisIndisponivel } from "../infra/redis/conexaoRedis";
import { errorHandler, reiniciarAvisoRedisParaTestes } from "./errorHandler";

/**
 * `errorHandler` (agendamento/0036, D3.2): o Redis fora é `503 SERVICO_INDISPONIVEL`, com a mensagem leiga e um aviso
 * por minuto; o `ReplyError` segue `500`, e o log não leva os `args` do comando (o segredo do hold, e-mails — guard A6).
 */
function appQueLanca(erro: unknown) {
  const app = express();
  app.get("/reservas/token/tok-secreto/cancelar", () => {
    throw erro;
  });
  app.use(errorHandler);
  return app;
}

let warn: ReturnType<typeof vi.spyOn>;
let error: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  reiniciarAvisoRedisParaTestes();
  warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  error = vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

/** O que o console imprimiria (o `inspect` mostra as propriedades próprias, como o `command` do `ReplyError`). */
const logado = () =>
  [...warn.mock.calls, ...error.mock.calls]
    .flat()
    .map((v) => (typeof v === "string" ? v : inspect(v)))
    .join("\n");

describe("errorHandler — Redis fora (0036)", () => {
  it("RedisIndisponivel ⇒ 503 SERVICO_INDISPONIVEL, mensagem leiga sem 'Redis'", async () => {
    const r = await request(appQueLanca(new RedisIndisponivel(new MaxRetriesPerRequestError(1)))).get(
      "/reservas/token/tok-secreto/cancelar"
    );
    expect(r.status).toBe(503);
    expect(r.body).toEqual({
      status: "error",
      message: "Não foi possível concluir agora. Tente de novo em instantes.",
      code: "SERVICO_INDISPONIVEL"
    });
    expect(JSON.stringify(r.body)).not.toMatch(/redis/i);
  });

  it("um aviso sem stack e sem o caminho (que pode levar o token)", async () => {
    await request(appQueLanca(new RedisIndisponivel(new Error("Connection is closed.")))).get(
      "/reservas/token/tok-secreto/cancelar"
    );
    expect(warn).toHaveBeenCalledTimes(1);
    expect(error).not.toHaveBeenCalled();
    expect(logado()).not.toContain("tok-secreto");
    expect(logado()).not.toMatch(/\n\s+at /);
  });

  it("no máximo um aviso por minuto, com a contagem suprimida no seguinte", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const app = appQueLanca(new RedisIndisponivel(new Error("Connection is closed.")));
    for (let i = 0; i < 3; i++) await request(app).get("/reservas/token/tok-secreto/cancelar");
    expect(warn).toHaveBeenCalledTimes(1);
    vi.setSystemTime(Date.now() + 60_001);
    await request(app).get("/reservas/token/tok-secreto/cancelar");
    expect(warn).toHaveBeenCalledTimes(2);
    expect(String(warn.mock.calls[1]![0])).toContain("+2");
  });
});

describe("errorHandler — o que não é Redis fora segue como era", () => {
  it("ReplyError ⇒ 500, e o log não leva os args do comando (segredo, e-mail)", async () => {
    const erro = Object.assign(new ReplyError("ERR Error running script"), {
      command: { name: "eval", args: ["script", 1, "consumidor:entrar:pessoa@exemplo.com", "segredo-do-hold-x"] }
    });
    const r = await request(appQueLanca(erro)).get("/reservas/token/tok-secreto/cancelar");
    expect(r.status).toBe(500);
    expect(error).toHaveBeenCalled();
    expect(logado()).toContain("ERR Error running script");
    expect(logado()).not.toContain("segredo-do-hold-x");
    expect(logado()).not.toContain("pessoa@exemplo.com");
  });

  it("Error qualquer ⇒ 500 'Erro interno do servidor.'", async () => {
    const r = await request(appQueLanca(new TypeError("bug"))).get("/reservas/token/tok-secreto/cancelar");
    expect(r.status).toBe(500);
    expect(r.body).toEqual({ status: "error", message: "Erro interno do servidor." });
  });

  it("AppError segue com o status e o código dele", async () => {
    const r = await request(appQueLanca(new AppError("Indisponível.", 503, "PAGAMENTO_INDISPONIVEL"))).get(
      "/reservas/token/tok-secreto/cancelar"
    );
    expect(r.status).toBe(503);
    expect(r.body.code).toBe("PAGAMENTO_INDISPONIVEL");
  });
});

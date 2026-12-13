import { EventEmitter } from "node:events";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

/**
 * Fábrica de conexões Redis. O que se prova aqui é o comportamento que o log enxerga: uma queda
 * gera UM aviso (não um por tentativa), a volta gera uma linha, erro que não é de conexão passa
 * inteiro, e o backoff cresce até o teto em vez de martelar a porta.
 */
const { instancias } = vi.hoisted(() => ({ instancias: [] as unknown[] }));

// `importOriginal`: o `conexaoRedis` lê o `ReplyError` real (core/0025) — um mock só com `default` quebraria.
vi.mock("ioredis", async (importOriginal) => {
  const real = await importOriginal<typeof import("ioredis")>();
  const { EventEmitter: EE } = await import("node:events");
  return {
    ...real,
    default: class extends EE {
      status = "connecting";
      constructor(
        public readonly url: string,
        public readonly opcoes: { retryStrategy: (n: number) => number }
      ) {
        super();
        instancias.push(this);
      }
    }
  };
});

import { Command, ReplyError } from "ioredis";
import {
  aguardarRedis,
  criarConexaoRedis,
  ehComandoSemResposta,
  ehErroDeConexao,
  ehRedisIndisponivel,
  ehRespostaPassageira,
  ehSocketSemResposta,
  entrarEmEncerramento,
  estaEncerrando,
  sairDoEncerramentoParaTestes,
  vigiarErrosRedis,
  vigiarFila
} from "./conexaoRedis";
import { registroDoProcesso } from "../desligamento/registro";

function recusado(): Error {
  const e = new Error("connect ECONNREFUSED ::1:6380") as NodeJS.ErrnoException;
  e.code = "ECONNREFUSED";
  return e;
}

let warn: ReturnType<typeof vi.spyOn>;
let log: ReturnType<typeof vi.spyOn>;
let error: ReturnType<typeof vi.spyOn>;
let seq = 0;
/** Rótulo novo por teste: a sentinela é por rótulo e vive no módulo. */
const rotulo = () => `teste-${++seq}`;

beforeEach(() => {
  warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  log = vi.spyOn(console, "log").mockImplementation(() => undefined);
  error = vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  sairDoEncerramentoParaTestes();
  registroDoProcesso.esvaziar();
});

describe("ehErroDeConexao", () => {
  it("reconhece ECONNREFUSED direto e dentro do AggregateError (::1 + 127.0.0.1)", () => {
    expect(ehErroDeConexao(recusado())).toBe(true);
    expect(ehErroDeConexao(new AggregateError([recusado(), recusado()]))).toBe(true);
  });

  it("não confunde erro de comando com queda", () => {
    expect(ehErroDeConexao(new Error("WRONGTYPE Operation against a key"))).toBe(false);
    expect(ehErroDeConexao("texto")).toBe(false);
  });
});

describe("criarConexaoRedis", () => {
  it("backoff exponencial até o teto (padrão 30s)", () => {
    const c = criarConexaoRedis(rotulo()) as unknown as {
      opcoes: { retryStrategy: (n: number) => number };
    };
    const espera = [1, 2, 3, 5, 6, 50].map((n) => c.opcoes.retryStrategy(n));
    expect(espera).toEqual([1000, 2000, 4000, 16_000, 30_000, 30_000]);
  });

  it("respeita esperaMaximaMs e repassa as demais opções", () => {
    const c = criarConexaoRedis(rotulo(), {
      esperaMaximaMs: 2_000,
      maxRetriesPerRequest: 1
    }) as unknown as { opcoes: Record<string, unknown> & { retryStrategy: (n: number) => number } };
    expect(c.opcoes.retryStrategy(10)).toBe(2_000);
    expect(c.opcoes.maxRetriesPerRequest).toBe(1);
    expect(c.opcoes).not.toHaveProperty("esperaMaximaMs");
  });

  it("uma queda com N tentativas gera UM aviso; a volta, uma linha; nova queda avisa de novo", () => {
    const c = criarConexaoRedis(rotulo()) as unknown as EventEmitter;

    for (let i = 0; i < 20; i++) c.emit("error", new AggregateError([recusado()]));
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]![0])).toContain("ECONNREFUSED ::1:6380");

    c.emit("ready");
    c.emit("ready");
    expect(log).toHaveBeenCalledTimes(1);

    c.emit("error", recusado());
    expect(warn).toHaveBeenCalledTimes(2);
  });

  it("'ready' sem queda antes não imprime nada", () => {
    const c = criarConexaoRedis(rotulo()) as unknown as EventEmitter;
    c.emit("ready");
    expect(log).not.toHaveBeenCalled();
  });

  it("erro que não é de conexão sempre aparece", () => {
    const c = criarConexaoRedis(rotulo()) as unknown as EventEmitter;
    c.emit("error", new Error("NOSCRIPT"));
    c.emit("error", new Error("NOSCRIPT"));
    expect(error).toHaveBeenCalledTimes(2);
    expect(warn).not.toHaveBeenCalled();
  });
});

describe("vigiarErrosRedis", () => {
  it("Worker e conexão do mesmo rótulo dividem o estado: a queda sai uma vez só", () => {
    const r = rotulo();
    const c = criarConexaoRedis(r) as unknown as EventEmitter;
    const worker = new EventEmitter();
    vigiarErrosRedis(worker, r);

    c.emit("error", recusado());
    worker.emit("error", recusado());
    worker.emit("error", new AggregateError([recusado()]));
    expect(warn).toHaveBeenCalledTimes(1);

    worker.emit("error", new Error("processador explodiu"));
    expect(error).toHaveBeenCalledTimes(1);
  });
});

describe("aguardarRedis", () => {
  it("resolve true no 'ready' dentro do prazo", async () => {
    const c = criarConexaoRedis(rotulo());
    const p = aguardarRedis(c, 5_000);
    (c as unknown as EventEmitter).emit("ready");
    await expect(p).resolves.toBe(true);
  });

  it("resolve false no prazo, sem lançar e sem deixar listener pendurado", async () => {
    vi.useFakeTimers();
    const c = criarConexaoRedis(rotulo());
    const antes = (c as unknown as EventEmitter).listenerCount("ready");
    const p = aguardarRedis(c, 5_000);
    await vi.advanceTimersByTimeAsync(5_000);
    await expect(p).resolves.toBe(false);
    expect((c as unknown as EventEmitter).listenerCount("ready")).toBe(antes);
  });

  it("já pronto: true na hora", async () => {
    const c = criarConexaoRedis(rotulo());
    (c as unknown as { status: string }).status = "ready";
    await expect(aguardarRedis(c, 1)).resolves.toBe(true);
  });
});

describe("[core/0024] desligamento", () => {
  it("C1 criarConexaoRedis registra a conexão para o desligamento", () => {
    const r = rotulo();
    const c = criarConexaoRedis(r);
    expect(registroDoProcesso.conexoes()).toContainEqual({ rotulo: r, conexao: c });
  });

  it("C2 em encerramento, erro de conexão (inclusive 'Connection is closed') fica mudo; erro de comando sai", () => {
    const c = criarConexaoRedis(rotulo()) as unknown as EventEmitter;
    expect(estaEncerrando()).toBe(false);
    entrarEmEncerramento();
    expect(estaEncerrando()).toBe(true);

    c.emit("error", recusado());
    c.emit("error", new Error("Connection is closed."));
    expect(warn).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();

    c.emit("error", new Error("NOSCRIPT"));
    expect(error).toHaveBeenCalledTimes(1);
  });

  it("C3 vigiarFila registra a fila e pendura a sentinela", () => {
    const r = rotulo();
    const fila = new EventEmitter();
    vigiarFila(fila as never, r);
    expect(registroDoProcesso.filas()).toContainEqual({ rotulo: r, fila });

    fila.emit("error", recusado());
    fila.emit("error", recusado());
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

describe("[core/0025] Redis doente: prazo estourado e respostas passageiras (D4, D5)", () => {
  /** O erro que o ioredis REAL produz quando o `commandTimeout` estoura — trava o texto contra um upgrade. */
  async function estouroReal(): Promise<Error> {
    const comando = new Command("get", ["k"]);
    comando.setTimeout(1);
    return comando.promise.then(
      () => {
        throw new Error("o comando deveria ter estourado");
      },
      (e: Error) => e
    );
  }

  const resposta = (msg: string): Error => new ReplyError(msg) as Error;
  const socketTimeout = () => new Error("Socket timeout. Expecting data, but didn't receive any in 3000ms.");

  it("D4a o estouro gerado pela classe Command real é reconhecido; um parecido não", async () => {
    const e = await estouroReal();
    expect(e.message).toBe("Command timed out");
    expect(ehComandoSemResposta(e)).toBe(true);
    expect(ehRedisIndisponivel(e)).toBe(true);

    expect(ehRedisIndisponivel(new Error("Command timed out!"))).toBe(false);
    const comCodigo = new Error("Command timed out") as NodeJS.ErrnoException;
    comCodigo.code = "EOUTRO";
    expect(ehRedisIndisponivel(comCodigo)).toBe(false);
    expect(ehRedisIndisponivel(resposta("Command timed out"))).toBe(false);
  });

  it("D4c o socketTimeout (sem code) é reconhecido", () => {
    expect(ehSocketSemResposta(socketTimeout())).toBe(true);
    expect(ehRedisIndisponivel(socketTimeout())).toBe(true);
  });

  it("D4b LOADING, READONLY (também no EVAL) e MASTERDOWN viram indisponibilidade", () => {
    for (const msg of [
      "LOADING Redis is loading the dataset in memory",
      "READONLY You can't write against a read only replica.",
      "READONLY You can't write against a read only replica. script: 2bab3b66, on @user_script:1.",
      "MASTERDOWN Link with MASTER is down and replica-serve-stale-data is set to 'no'."
    ]) {
      expect(ehRespostaPassageira(resposta(msg)), msg).toBe(true);
      expect(ehRedisIndisponivel(resposta(msg)), msg).toBe(true);
    }
  });

  it("D4 os outros ReplyError e os bugs seguem fora (500): NOSCRIPT, WRONGTYPE, ERR, BUSY, OOM, NOREPLICAS", () => {
    for (const msg of [
      "NOSCRIPT No matching script. Please use EVAL.",
      "WRONGTYPE Operation against a key holding the wrong kind of value",
      "ERR value is not an integer or out of range",
      "BUSY Redis is busy running a script.",
      "OOM command not allowed when used memory > 'maxmemory'.",
      "NOREPLICAS Not enough good replicas to write."
    ]) {
      expect(ehRedisIndisponivel(resposta(msg)), msg).toBe(false);
    }
    // A mensagem passageira só vale num ReplyError: um Error qualquer com o mesmo texto é bug nosso.
    expect(ehRedisIndisponivel(new Error("LOADING Redis is loading the dataset in memory"))).toBe(false);
    expect(ehRedisIndisponivel(new TypeError("x is undefined"))).toBe(false);
  });

  it("D4 o ehErroDeConexao (critério do 503 de conexão) não muda com os casos novos", async () => {
    for (const e of [await estouroReal(), socketTimeout(), resposta("LOADING x"), resposta("READONLY x")]) {
      expect(ehErroDeConexao(e)).toBe(false);
    }
  });

  it("D5 estouro e socket timeout no `error` caem na sentinela: UM aviso, nenhum console.error, e a volta", async () => {
    const c = criarConexaoRedis(rotulo()) as unknown as EventEmitter;
    const e = await estouroReal();
    for (let i = 0; i < 5; i++) c.emit("error", e);
    c.emit("error", socketTimeout());
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]![0])).toContain("Command timed out");
    expect(error).not.toHaveBeenCalled();

    c.emit("ready");
    expect(log).toHaveBeenCalledTimes(1);
  });

  it("D5 em encerramento, o estouro fica mudo; um ReplyError no `error` segue no console.error", async () => {
    const c = criarConexaoRedis(rotulo()) as unknown as EventEmitter;
    entrarEmEncerramento();
    c.emit("error", await estouroReal());
    expect(warn).not.toHaveBeenCalled();
    c.emit("error", resposta("LOADING x"));
    expect(error).toHaveBeenCalledTimes(1);
  });
});

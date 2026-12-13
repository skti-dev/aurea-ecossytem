import "reflect-metadata";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { MaxRetriesPerRequestError } from "ioredis/built/errors";

/**
 * Fronteira do `RedisHoldStore` com o Redis (agendamento/0036, #173) e os contadores com janela (D2).
 *
 * - Só o erro de "o Redis não respondeu" vira `RedisIndisponivel` — a classe REAL do ioredis (`MaxRetriesPerRequestError`,
 *   o que um comando recebe com o Redis fora desde o início, sem `code`), os `code` de rede e o `Connection is closed`.
 *   `ReplyError` (script, `WRONGTYPE`) e bug sobem como vieram: continuam `500`.
 * - Os scripts com janela são conferidos pela FORMA (um `EVAL` só); a semântica foi conferida contra o Redis 7 real no
 *   desenvolvimento da 0036 (mesma janela, piso, janela nova intacta, sem criar chave) e é a que o `HoldStoreMemoria`
 *   reproduz abaixo.
 */
const { evalMock, setMock, getMock, opcoesCriadas } = vi.hoisted(() => ({
  evalMock: vi.fn(),
  setMock: vi.fn(),
  getMock: vi.fn(),
  /** core/0025: as opções com que cada conexão foi criada (o construtor do mock as captura). */
  opcoesCriadas: [] as Record<string, unknown>[]
}));

vi.mock("ioredis", async (importOriginal) => {
  const real = await importOriginal<typeof import("ioredis")>();
  return {
    ReplyError: real.ReplyError,
    Command: real.Command,
    default: class {
      constructor(_url: string, opcoes: Record<string, unknown>) {
        opcoesCriadas.push(opcoes);
      }
      eval = evalMock;
      set = setMock;
      get = getMock;
      on = vi.fn();
    }
  };
});

import { Command, ReplyError } from "ioredis";
import { PRAZO_COMANDO_HOLD_MS, PRAZO_SOCKET_HOLD_MS, RedisHoldStore } from "./RedisHoldStore";
import { HoldStoreMemoria } from "./HoldStoreMemoria";
import { RedisIndisponivel, ehErroDeConexao } from "../redis/conexaoRedis";

beforeEach(() => {
  evalMock.mockReset();
  setMock.mockReset();
  getMock.mockReset();
});

/** Cada método do store, chamado de um jeito válido. */
const METODOS: [string, (s: RedisHoldStore) => Promise<unknown>][] = [
  ["tentarSegurar", (s) => s.tentarSegurar("k", "seg", 1000)],
  ["dono", (s) => s.dono("k")],
  ["liberar", (s) => s.liberar("k", "seg")],
  ["prolongar", (s) => s.prolongar("k", "seg", 1000)],
  ["incrementarPorIp", (s) => s.incrementarPorIp("k", 1000, 1)],
  ["devolver", (s) => s.devolver("k")],
  ["incrementarNaJanela", (s) => s.incrementarNaJanela("k", 1000, 1)],
  ["devolverNaJanela", (s) => s.devolverNaJanela("k", 1, 123)]
];

function falharTudo(erro: unknown) {
  for (const m of [evalMock, setMock, getMock]) m.mockRejectedValue(erro);
}

describe("RedisHoldStore — Redis fora vira RedisIndisponivel (0036, D3.1)", () => {
  it.each(METODOS)("%s: MaxRetriesPerRequestError (a classe real) ⇒ RedisIndisponivel com a causa", async (_n, chamar) => {
    const original = new MaxRetriesPerRequestError(1);
    falharTudo(original);
    const erro = await chamar(new RedisHoldStore()).catch((e: unknown) => e);
    expect(erro).toBeInstanceOf(RedisIndisponivel);
    expect((erro as Error).cause).toBe(original);
  });

  it.each([
    ["ECONNREFUSED", Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:6379"), { code: "ECONNREFUSED" })],
    ["ECONNRESET", Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" })],
    ["Connection is closed", new Error("Connection is closed.")]
  ])("erro de conexão (%s) ⇒ RedisIndisponivel", async (_n, original) => {
    falharTudo(original);
    await expect(new RedisHoldStore().dono("k")).rejects.toBeInstanceOf(RedisIndisponivel);
    await expect(new RedisHoldStore().incrementarPorIp("k", 1000)).rejects.toBeInstanceOf(RedisIndisponivel);
  });

  it.each(METODOS)("%s: ReplyError (erro de comando) sobe INTACTO", async (_n, chamar) => {
    const original = new ReplyError("WRONGTYPE Operation against a key holding the wrong kind of value");
    falharTudo(original);
    await expect(chamar(new RedisHoldStore())).rejects.toBe(original);
  });

  it("bug (TypeError) sobe INTACTO", async () => {
    const original = new TypeError("x is not a function");
    falharTudo(original);
    await expect(new RedisHoldStore().tentarSegurar("k", "s", 1)).rejects.toBe(original);
  });

  it("a mensagem diz o que houve, e o `ehErroDeConexao` (critério da sentinela) não mudou", async () => {
    expect(new RedisIndisponivel(new Error("Connection is closed.")).message).toBe(
      "Redis indisponível: Connection is closed."
    );
    expect(ehErroDeConexao(new MaxRetriesPerRequestError(1))).toBe(false);
    expect(ehErroDeConexao(new Error("Connection is closed."))).toBe(true);
  });
});

describe("RedisHoldStore — contadores com janela (0036, D2)", () => {
  it("incrementarNaJanela é UM script com INCRBY, prazo só em chave sem prazo, e devolve { n, janela }", async () => {
    evalMock.mockResolvedValue([3, 1_700_000_600_000]);
    const r = await new RedisHoldStore().incrementarNaJanela("holdsip:t:h", 600_000, 2);
    expect(r).toEqual({ n: 3, janela: 1_700_000_600_000 });
    expect(evalMock).toHaveBeenCalledTimes(1);
    const [script, nChaves, chave, incremento, ttl] = evalMock.mock.calls[0]!;
    expect(script).toContain("INCRBY");
    expect(script).toMatch(/PTTL', KEYS\[1\]\) < 0 then redis.call\('PEXPIRE'/);
    expect(script).toContain("TIME");
    expect([nChaves, chave, incremento, ttl]).toEqual([1, "holdsip:t:h", 2, 600_000]);
  });

  it("devolverNaJanela é UM script: piso, mesma janela (±1 s), DECRBY do mínimo — sem INCRBY nem PEXPIRE", async () => {
    evalMock.mockResolvedValue(1);
    await new RedisHoldStore().devolverNaJanela("holdsip:t:h", 3, 1_700_000_600_000);
    expect(evalMock).toHaveBeenCalledTimes(1);
    const [script, nChaves, chave, quantidade, janela] = evalMock.mock.calls[0]!;
    expect(script).toMatch(/v <= 0 then return 0/);
    expect(script).toMatch(/math\.abs\(fim - tonumber\(ARGV\[2\]\)\) > 1000 then return 0/);
    expect(script).toContain("DECRBY");
    expect(script).toContain("math.min(v, tonumber(ARGV[1]))");
    expect(script).not.toContain("INCRBY");
    expect(script).not.toContain("PEXPIRE");
    expect([nChaves, chave, quantidade, janela]).toEqual([1, "holdsip:t:h", 3, 1_700_000_600_000]);
  });
});

describe("HoldStoreMemoria — contadores com janela (0036, D2)", () => {
  it("devolve na mesma janela, em quantidade, com piso zero", async () => {
    const store = new HoldStoreMemoria();
    await store.incrementarNaJanela("k", 60_000, 3);
    const { n, janela } = await store.incrementarNaJanela("k", 60_000, 2);
    expect(n).toBe(5);
    await store.devolverNaJanela("k", 2, janela);
    expect(await store.incrementarPorIp("k", 60_000, 0)).toBe(3);
    await store.devolverNaJanela("k", 99, janela);
    expect(await store.incrementarPorIp("k", 60_000, 0)).toBe(0);
  });

  it("a janela é fixa: o segundo incremento não a renova", async () => {
    vi.useFakeTimers();
    try {
      const store = new HoldStoreMemoria();
      const a = await store.incrementarNaJanela("k", 60_000, 1);
      vi.advanceTimersByTime(30_000);
      const b = await store.incrementarNaJanela("k", 60_000, 1);
      expect(b.janela).toBe(a.janela);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a janela virou (expirou e outra requisição abriu a nova) ⇒ a nova fica INTACTA", async () => {
    vi.useFakeTimers();
    try {
      const store = new HoldStoreMemoria();
      const antiga = await store.incrementarNaJanela("k", 1000, 4);
      vi.advanceTimersByTime(1001);
      await store.incrementarNaJanela("k", 60_000, 2);
      await store.devolverNaJanela("k", 4, antiga.janela);
      expect(await store.incrementarPorIp("k", 60_000, 0)).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("não cria a chave", async () => {
    const store = new HoldStoreMemoria();
    await store.devolverNaJanela("k", 3, Date.now() + 60_000);
    expect(await store.incrementarPorIp("k", 60_000, 1)).toBe(1);
  });
});

/** O erro que o ioredis REAL produz quando o `commandTimeout` estoura. */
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

describe("[core/0025] RedisHoldStore com o Redis doente (D1, D4, D8)", () => {
  it("D1 a conexão do hold nasce com prazo de comando e de socket, sem perder o de antes", () => {
    opcoesCriadas.length = 0;
    new RedisHoldStore();
    expect(opcoesCriadas).toHaveLength(1);
    expect(opcoesCriadas[0]).toMatchObject({
      lazyConnect: true,
      maxRetriesPerRequest: 1,
      commandTimeout: 1_000,
      socketTimeout: 3_000
    });
    expect([PRAZO_COMANDO_HOLD_MS, PRAZO_SOCKET_HOLD_MS]).toEqual([1_000, 3_000]);
  });

  it.each(METODOS)("%s: prazo estourado (o erro real do ioredis) ⇒ RedisIndisponivel com a causa", async (_n, chamar) => {
    const original = await estouroReal();
    falharTudo(original);
    const erro = await chamar(new RedisHoldStore()).catch((e: unknown) => e);
    expect(erro).toBeInstanceOf(RedisIndisponivel);
    expect((erro as Error).cause).toBe(original);
  });

  it.each(METODOS)("%s: LOADING e READONLY ⇒ RedisIndisponivel (#180)", async (_n, chamar) => {
    for (const msg of ["LOADING Redis is loading the dataset in memory", "READONLY You can't write against a read only replica."]) {
      falharTudo(new ReplyError(msg));
      await expect(chamar(new RedisHoldStore()), msg).rejects.toBeInstanceOf(RedisIndisponivel);
    }
  });

  it.each(METODOS)("%s: NOSCRIPT e BUSY sobem INTACTOS (500)", async (_n, chamar) => {
    for (const msg of ["NOSCRIPT No matching script. Please use EVAL.", "BUSY Redis is busy running a script."]) {
      const original = new ReplyError(msg);
      falharTudo(original);
      await expect(chamar(new RedisHoldStore()), msg).rejects.toBe(original);
    }
  });

  it("D8 SET NX estourado ⇒ o compare-and-delete da MESMA chave e do MESMO segredo sai antes de o método rejeitar", async () => {
    const estouro = await estouroReal();
    setMock.mockRejectedValue(estouro);
    evalMock.mockResolvedValue(0);
    const store = new RedisHoldStore();

    const erro = await store.tentarSegurar("hold:t:p:123", "segredo-1", 300_000).catch((e: unknown) => e);

    expect(erro).toBeInstanceOf(RedisIndisponivel);
    expect(evalMock).toHaveBeenCalledTimes(1);
    const [script, nChaves, chave, segredo] = evalMock.mock.calls[0]!;
    expect(String(script)).toContain("redis.call('get', KEYS[1]) == ARGV[1]");
    expect(String(script)).toContain("redis.call('del', KEYS[1])");
    expect([nChaves, chave, segredo]).toEqual([1, "hold:t:p:123", "segredo-1"]);
  });

  it("D8 também com o Redis fora (retentativas esgotadas) e com READONLY", async () => {
    for (const original of [new MaxRetriesPerRequestError(1), new ReplyError("READONLY x")]) {
      evalMock.mockReset();
      evalMock.mockResolvedValue(0);
      setMock.mockRejectedValue(original);
      await expect(new RedisHoldStore().tentarSegurar("k", "s", 1000)).rejects.toBeInstanceOf(RedisIndisponivel);
      expect(evalMock).toHaveBeenCalledTimes(1);
    }
  });

  it("D8 a compensação que rejeita é engolida, e um retorno estranho (undefined) não troca o erro", async () => {
    setMock.mockRejectedValue(await estouroReal());
    evalMock.mockRejectedValue(await estouroReal());
    await expect(new RedisHoldStore().tentarSegurar("k", "s", 1000)).rejects.toBeInstanceOf(RedisIndisponivel);
    // Uma volta do loop para a rejeição da compensação aparecer — sem `unhandledRejection` o vitest segue verde.
    await new Promise((r) => setTimeout(r, 5));

    evalMock.mockReset(); // devolve `undefined`, não uma promessa
    await expect(new RedisHoldStore().tentarSegurar("k", "s", 1000)).rejects.toBeInstanceOf(RedisIndisponivel);
  });

  it("D8 erro de comando (WRONGTYPE) ou bug ⇒ SEM compensação: o SET não foi aplicado", async () => {
    for (const original of [new ReplyError("WRONGTYPE x"), new TypeError("x")]) {
      evalMock.mockReset();
      setMock.mockRejectedValue(original);
      await expect(new RedisHoldStore().tentarSegurar("k", "s", 1000)).rejects.toBe(original);
      expect(evalMock).not.toHaveBeenCalled();
    }
  });

  it("D8 SET que deu certo (ou NX recusado) ⇒ sem compensação", async () => {
    setMock.mockResolvedValueOnce("OK").mockResolvedValueOnce(null);
    const store = new RedisHoldStore();
    expect(await store.tentarSegurar("k", "s", 1000)).toBe(true);
    expect(await store.tentarSegurar("k", "s", 1000)).toBe(false);
    expect(evalMock).not.toHaveBeenCalled();
  });
});

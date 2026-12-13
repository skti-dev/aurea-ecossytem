import "reflect-metadata";
import { describe, it, expect, vi, beforeEach } from "vitest";

/**
 * Contadores do `HoldStore` (0023, D2c).
 *
 * O `RedisHoldStore` é conferido pela FORMA da chamada (um `EVAL` só, com incremento e prazo no
 * mesmo script): o que ele corrige é justamente a janela entre dois comandos, e um mock com dois
 * métodos separados aprovaria a versão antiga. A semântica dos scripts foi conferida contra o
 * Redis real no desenvolvimento da 0023 (janela fixa, conserto de chave sem prazo, piso zero, sem
 * criar chave) e é a mesma que o `HoldStoreMemoria` reproduz abaixo.
 */
const { evalMock } = vi.hoisted(() => ({ evalMock: vi.fn() }));

// `importOriginal`: o detector do `conexaoRedis` lê o `ReplyError` real (core/0025).
vi.mock("ioredis", async (importOriginal) => ({
  ...(await importOriginal<typeof import("ioredis")>()),
  default: class {
    eval = evalMock;
    on = vi.fn();
    incrby = vi.fn(() => {
      throw new Error("incrby solto: incremento e prazo têm de ir no mesmo script");
    });
    pexpire = vi.fn(() => {
      throw new Error("pexpire solto: incremento e prazo têm de ir no mesmo script");
    });
  }
}));

import { RedisHoldStore } from "./RedisHoldStore";
import { HoldStoreMemoria } from "./HoldStoreMemoria";

beforeEach(() => {
  evalMock.mockReset();
});

describe("RedisHoldStore — contadores atômicos (0023, D2c)", () => {
  it("incrementarPorIp é UM script com INCRBY e PEXPIRE condicionado a PTTL < 0", async () => {
    evalMock.mockResolvedValue(3);
    const store = new RedisHoldStore();

    const n = await store.incrementarPorIp("chave", 60_000, 2);

    expect(n).toBe(3);
    expect(evalMock).toHaveBeenCalledTimes(1);
    const [script, numChaves, chave, incremento, ttl] = evalMock.mock.calls[0]!;
    expect(script).toContain("INCRBY");
    expect(script).toContain("PTTL");
    expect(script).toContain("PEXPIRE");
    expect(numChaves).toBe(1);
    expect(chave).toBe("chave");
    expect(incremento).toBe(2);
    expect(ttl).toBe(60_000);
  });

  it("incremento padrão é 1", async () => {
    evalMock.mockResolvedValue(1);
    await new RedisHoldStore().incrementarPorIp("chave", 1000);
    expect(evalMock.mock.calls[0]![3]).toBe(1);
  });

  it("devolver é um script com piso zero, que só decrementa o que existe", async () => {
    evalMock.mockResolvedValue(0);
    await new RedisHoldStore().devolver("chave");

    expect(evalMock).toHaveBeenCalledTimes(1);
    const [script, numChaves, chave] = evalMock.mock.calls[0]!;
    expect(script).toContain("DECR");
    expect(script).toMatch(/v > 0/);
    expect(script).not.toContain("INCRBY");
    expect(numChaves).toBe(1);
    expect(chave).toBe("chave");
  });
});

describe("HoldStoreMemoria — devolver (0023)", () => {
  it("devolve uma unidade de um contador vivo", async () => {
    const store = new HoldStoreMemoria();
    await store.incrementarPorIp("k", 60_000);
    await store.incrementarPorIp("k", 60_000);
    await store.devolver("k");
    expect(await store.incrementarPorIp("k", 60_000)).toBe(2);
  });

  it("piso zero: devolver não leva a -1", async () => {
    const store = new HoldStoreMemoria();
    await store.incrementarPorIp("k", 60_000);
    await store.devolver("k");
    await store.devolver("k");
    expect(await store.incrementarPorIp("k", 60_000)).toBe(1);
  });

  it("não cria a chave: devolver antes de contar não vira crédito", async () => {
    const store = new HoldStoreMemoria();
    await store.devolver("k");
    expect(await store.incrementarPorIp("k", 60_000)).toBe(1);
  });

  it("não ressuscita um contador expirado", async () => {
    vi.useFakeTimers();
    try {
      const store = new HoldStoreMemoria();
      await store.incrementarPorIp("k", 1000);
      vi.advanceTimersByTime(1001);
      await store.devolver("k");
      expect(await store.incrementarPorIp("k", 1000)).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("prolongar (0029) — compare-and-PEXPIRE", () => {
  beforeEach(() => evalMock.mockReset());

  it("Redis: é UM script que confere o dono antes do PEXPIRE", async () => {
    evalMock.mockResolvedValueOnce(1);
    const store = new RedisHoldStore();
    await expect(store.prolongar("hold:t:p:1", "segredo", 60_000)).resolves.toBe(true);
    const [script, nChaves, chave, segredo, ttl] = evalMock.mock.calls[0]!;
    expect(script).toContain("get");
    expect(script).toContain("pexpire");
    expect([nChaves, chave, segredo, ttl]).toEqual([1, "hold:t:p:1", "segredo", 60_000]);
  });

  it("Redis: resposta 0 (outro dono ou chave ausente) ⇒ false", async () => {
    evalMock.mockResolvedValueOnce(0);
    await expect(new RedisHoldStore().prolongar("k", "s", 1000)).resolves.toBe(false);
  });

  it("memória: o dono prolonga, e a chave passa a valer até o novo prazo", async () => {
    vi.useFakeTimers();
    try {
      const store = new HoldStoreMemoria();
      await store.tentarSegurar("k", "dono", 1000);
      await expect(store.prolongar("k", "dono", 10_000)).resolves.toBe(true);
      vi.advanceTimersByTime(5000);
      await expect(store.dono("k")).resolves.toBe("dono");
    } finally {
      vi.useRealTimers();
    }
  });

  it("memória: outro segredo não prolonga e o prazo não muda", async () => {
    vi.useFakeTimers();
    try {
      const store = new HoldStoreMemoria();
      await store.tentarSegurar("k", "dono", 1000);
      await expect(store.prolongar("k", "intruso", 10_000)).resolves.toBe(false);
      vi.advanceTimersByTime(1500);
      await expect(store.dono("k")).resolves.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("memória: chave vencida ou ausente ⇒ false", async () => {
    const store = new HoldStoreMemoria();
    await expect(store.prolongar("nada", "s", 1000)).resolves.toBe(false);
  });
});

describe("liberar (agendamento/0033) — compare-and-delete que diz se ainda era dono", () => {
  beforeEach(() => evalMock.mockReset());

  it("Redis: resposta 1 ⇒ true (era o dono e apagou)", async () => {
    evalMock.mockResolvedValueOnce(1);
    await expect(new RedisHoldStore().liberar("k", "s")).resolves.toBe(true);
    const [script, nChaves, chave, segredo] = evalMock.mock.calls[0]!;
    expect(script).toContain("del");
    expect([nChaves, chave, segredo]).toEqual([1, "k", "s"]);
  });

  it("Redis: resposta 0 ⇒ false (expirou ou é de outro)", async () => {
    evalMock.mockResolvedValueOnce(0);
    await expect(new RedisHoldStore().liberar("k", "s")).resolves.toBe(false);
  });

  it("memória: o dono solta ⇒ true, e a chave some", async () => {
    const store = new HoldStoreMemoria();
    await store.tentarSegurar("k", "dono", 10_000);
    await expect(store.liberar("k", "dono")).resolves.toBe(true);
    await expect(store.dono("k")).resolves.toBeNull();
  });

  it("memória: outro segredo ⇒ false, e a chave do dono fica", async () => {
    const store = new HoldStoreMemoria();
    await store.tentarSegurar("k", "dono", 10_000);
    await expect(store.liberar("k", "intruso")).resolves.toBe(false);
    await expect(store.dono("k")).resolves.toBe("dono");
  });

  it("memória: vencida ou ausente ⇒ false", async () => {
    vi.useFakeTimers();
    try {
      const store = new HoldStoreMemoria();
      await store.tentarSegurar("k", "dono", 1000);
      vi.advanceTimersByTime(1001);
      await expect(store.liberar("k", "dono")).resolves.toBe(false);
      await expect(store.liberar("nada", "s")).resolves.toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});

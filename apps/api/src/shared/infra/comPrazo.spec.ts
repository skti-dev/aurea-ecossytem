import { describe, it, expect, vi, afterEach } from "vitest";
import { comPrazo } from "./comPrazo";

/** `comPrazo` (agendamento/0036, CR1): efeito pós-commit não pendura a resposta. */
afterEach(() => {
  vi.useRealTimers();
});

describe("comPrazo", () => {
  it("resolveu dentro do prazo ⇒ o valor, sem aviso", async () => {
    const aviso = vi.fn();
    await expect(comPrazo(Promise.resolve(7), 1000, aviso)).resolves.toBe(7);
    expect(aviso).not.toHaveBeenCalled();
  });

  it("rejeitou dentro do prazo ⇒ rejeita (quem chama decide)", async () => {
    await expect(comPrazo(Promise.reject(new Error("x")), 1000, vi.fn())).rejects.toThrow("x");
  });

  it("nunca resolve ⇒ 'estourou' no prazo, com aviso", async () => {
    vi.useFakeTimers();
    const aviso = vi.fn();
    const r = comPrazo(new Promise<void>(() => undefined), 3000, aviso);
    await vi.advanceTimersByTimeAsync(3000);
    await expect(r).resolves.toBe("estourou");
    expect(aviso).toHaveBeenCalledTimes(1);
  });

  it("rejeição DEPOIS do prazo não vira unhandledRejection", async () => {
    vi.useFakeTimers();
    const soltas: unknown[] = [];
    const ouvinte = (e: unknown) => soltas.push(e);
    process.on("unhandledRejection", ouvinte);
    try {
      let rejeitar!: (e: Error) => void;
      const tardia = new Promise<void>((_, rej) => (rejeitar = rej));
      const r = comPrazo(tardia, 1000, vi.fn());
      await vi.advanceTimersByTimeAsync(1000);
      await expect(r).resolves.toBe("estourou");
      rejeitar(new Error("tarde"));
      vi.useRealTimers();
      await new Promise((ok) => setTimeout(ok, 10));
      expect(soltas).toEqual([]);
    } finally {
      process.off("unhandledRejection", ouvinte);
    }
  });
});

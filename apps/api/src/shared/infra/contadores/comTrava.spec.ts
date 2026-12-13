import "reflect-metadata";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { HoldStoreMemoria } from "./HoldStoreMemoria";
import { TRAVA_DE_NEGOCIO, comTrava } from "./comTrava";

/**
 * agendamento/0033 — a trava de negócio renovada. Sem Redis: o `HoldStoreMemoria` conta o prazo pelo `Date.now()`, e
 * com `vi.useFakeTimers()` o `vi.setSystemTime` adianta esse relógio SEM disparar timers — é o salto do relógio do
 * Redis, isolado. A renovação (o `setInterval`) só anda com `advanceTimersByTimeAsync`.
 */

/** Maior salto de relógio visto na VM do Docker (dev), arredondado para cima. */
const SALTO_OBSERVADO_MS = 31_000;
const { duracaoMs, renovarACadaMs, renovacoesMaximas } = TRAVA_DE_NEGOCIO;

/** O salto: o relógio do store anda, os timers não. */
function saltar(ms: number): void {
  vi.setSystemTime(Date.now() + ms);
}

/** Um corpo que só termina quando o teste manda. */
function corpoControlado<T = string>(valor = "feito" as T) {
  let terminar!: () => void;
  const fim = new Promise<void>((r) => (terminar = r));
  const corpo = vi.fn(async () => {
    await fim;
    return valor;
  });
  return { corpo, terminar: () => terminar() };
}

let holds: HoldStoreMemoria;
let aviso: MockInstance<typeof console.warn>;
let segurar: MockInstance<HoldStoreMemoria["tentarSegurar"]>;

/** O segredo que o `comTrava` gerou (capturado na tomada). */
function segredoDaTrava(): string {
  return segurar.mock.calls[0]![1];
}

function avisos(): string[] {
  return aviso.mock.calls.map((c) => String(c[0]));
}

beforeEach(() => {
  vi.useFakeTimers();
  holds = new HoldStoreMemoria();
  segurar = vi.spyOn(holds, "tentarSegurar");
  aviso = vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  expect(vi.getTimerCount()).toBe(0);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("[agendamento/0033] TRAVA_DE_NEGOCIO — coerência", () => {
  it("C1 renova antes de expirar, tolera ≥ 90 s (3× o salto) e o teto cobre 5× o pior corpo do pagamento", () => {
    expect(renovarACadaMs).toBeLessThan(duracaoMs);
    const tolerancia = duracaoMs - renovarACadaMs;
    expect(tolerancia).toBeGreaterThanOrEqual(90_000);
    expect(tolerancia).toBeGreaterThanOrEqual(2.9 * SALTO_OBSERVADO_MS);
    // Pior corpo estimado da trava do pagamento: o job, ~60 s (spec agendamento/0033, inventário).
    expect(renovacoesMaximas * renovarACadaMs).toBeGreaterThanOrEqual(5 * 60_000);
  });
});

describe("[agendamento/0033] comTrava — tomar e soltar", () => {
  it("C2 segura, roda o corpo e solta", async () => {
    const r = await comTrava(holds, { rotulo: "teste", chaves: ["k"] }, async () => {
      expect(await holds.dono("k")).toBe(segredoDaTrava());
      return 42;
    });
    expect(r).toEqual({ ok: true, valor: 42 });
    expect(await holds.dono("k")).toBeNull();
    expect(aviso).not.toHaveBeenCalled();
  });

  it("C3 ocupada ⇒ { ok: false }, o corpo não roda e a chave alheia fica", async () => {
    await holds.tentarSegurar("k", "outro", duracaoMs);
    const corpo = vi.fn(async () => 1);
    expect(await comTrava(holds, { rotulo: "teste", chaves: ["k"] }, corpo)).toEqual({ ok: false });
    expect(corpo).not.toHaveBeenCalled();
    expect(await holds.dono("k")).toBe("outro");
  });

  it("C4 duas chaves, a segunda ocupada ⇒ a primeira é solta", async () => {
    await holds.tentarSegurar("b", "outro", duracaoMs);
    const corpo = vi.fn(async () => 1);
    expect(await comTrava(holds, { rotulo: "teste", chaves: ["b", "a"] }, corpo)).toEqual({ ok: false });
    expect(corpo).not.toHaveBeenCalled();
    expect(await holds.dono("a")).toBeNull();
    expect(await holds.dono("b")).toBe("outro");
  });

  it("C5 toma em ordem e deduplica (uma chave repetida não se bloqueia sozinha)", async () => {
    const r = await comTrava(holds, { rotulo: "teste", chaves: ["c", "a", "c", "b"] }, async () => "ok");
    expect(r).toEqual({ ok: true, valor: "ok" });
    expect(segurar.mock.calls.map((c) => c[0])).toEqual(["a", "b", "c"]);
    expect(segurar.mock.calls.every((c) => c[2] === duracaoMs)).toBe(true);
  });

  it("C6 corpo mais curto que a renovação não chama prolongar", async () => {
    const prolongar = vi.spyOn(holds, "prolongar");
    const { corpo, terminar } = corpoControlado();
    const p = comTrava(holds, { rotulo: "teste", chaves: ["k"] }, corpo);
    await vi.advanceTimersByTimeAsync(renovarACadaMs - 1);
    terminar();
    expect(await p).toEqual({ ok: true, valor: "feito" });
    expect(prolongar).not.toHaveBeenCalled();
  });
});

describe("[agendamento/0033] comTrava — salto de relógio", () => {
  it("C7 corpo de 4 min 30 s com saltos de 31 s (e um de 89 s) segue exclusivo até o fim, sem aviso", async () => {
    const { corpo, terminar } = corpoControlado();
    const p = comTrava(holds, { rotulo: "teste", chaves: ["k"] }, corpo);
    await vi.advanceTimersByTimeAsync(0);
    const segredo = segredoDaTrava();

    for (let ciclo = 0; ciclo < 9; ciclo++) {
      saltar(SALTO_OBSERVADO_MS); // no começo do ciclo
      await vi.advanceTimersByTimeAsync(renovarACadaMs - 1);
      // 1 ms antes do tick: o pior momento. No 5º ciclo, um salto quase do tamanho da tolerância.
      saltar(ciclo === 4 ? 89_000 - SALTO_OBSERVADO_MS : SALTO_OBSERVADO_MS);
      expect(await holds.dono("k")).toBe(segredo);
      expect(await holds.tentarSegurar("k", "outro", duracaoMs)).toBe(false);
      await vi.advanceTimersByTimeAsync(1); // o tick renova
    }

    expect(await holds.dono("k")).toBe(segredo);
    terminar();
    expect(await p).toEqual({ ok: true, valor: "feito" });
    expect(await holds.dono("k")).toBeNull();
    expect(aviso).not.toHaveBeenCalled();
  });

  it("C8 salto maior que a tolerância (95 s) ⇒ um aviso, o corpo termina e a chave de quem entrou fica", async () => {
    const { corpo, terminar } = corpoControlado();
    const p = comTrava(holds, { rotulo: "pagamento", chaves: ["pagamento:p1"] }, corpo);
    await vi.advanceTimersByTimeAsync(renovarACadaMs - 1);
    saltar(95_000);
    expect(await holds.tentarSegurar("pagamento:p1", "outro", duracaoMs)).toBe(true);

    await vi.advanceTimersByTimeAsync(1); // o tick descobre
    expect(avisos()).toEqual([
      "[trava:pagamento] ⚠️ trava perdida durante a execução (pagamento:p1) — outro processo pode ter entrado."
    ]);

    await vi.advanceTimersByTimeAsync(renovarACadaMs); // não repete o aviso
    terminar();
    expect(await p).toEqual({ ok: true, valor: "feito" });
    expect(await holds.dono("pagamento:p1")).toBe("outro");
    expect(aviso).toHaveBeenCalledTimes(1);
  });

  it("C9 corpo de 8 min ⇒ 10 renovações, aviso do teto aos 330 s e a chave vence aos 420 s", async () => {
    const prolongar = vi.spyOn(holds, "prolongar");
    const { corpo, terminar } = corpoControlado();
    const p = comTrava(holds, { rotulo: "teste", chaves: ["k"] }, corpo);

    await vi.advanceTimersByTimeAsync(330_000 - 1);
    expect(prolongar).toHaveBeenCalledTimes(renovacoesMaximas);
    expect(aviso).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(avisos()).toEqual([
      "[trava:teste] ⚠️ corpo passou de ~5 min; a trava deixa de ser renovada (k)."
    ]);

    await vi.advanceTimersByTimeAsync(420_000 - 330_000 - 1);
    expect(await holds.tentarSegurar("k", "outro", duracaoMs)).toBe(false);
    await vi.advanceTimersByTimeAsync(2);
    expect(await holds.tentarSegurar("k", "outro", duracaoMs)).toBe(true);

    await vi.advanceTimersByTimeAsync(480_000 - 420_001);
    terminar();
    expect(await p).toEqual({ ok: true, valor: "feito" });
    expect(prolongar).toHaveBeenCalledTimes(renovacoesMaximas);
    expect(await holds.dono("k")).toBe("outro");
    expect(avisos()[1]).toBe("[trava:teste] ⚠️ trava já não era deste processo ao soltar (k).");
  });

  it("C9b tick em voo quando o corpo termina ⇒ nenhum prolongar depois de soltar, nenhum aviso falso", async () => {
    const original = holds.prolongar.bind(holds);
    let responder!: () => void;
    const prolongar = vi.spyOn(holds, "prolongar").mockImplementationOnce(
      (chave, segredo, ttl) =>
        new Promise((r) => {
          responder = () => void original(chave, segredo, ttl).then(r);
        })
    );
    const { corpo, terminar } = corpoControlado();
    const p = comTrava(holds, { rotulo: "teste", chaves: ["a", "b"] }, corpo);

    await vi.advanceTimersByTimeAsync(renovarACadaMs); // tick: prolongar("a") pendurado
    terminar();
    expect(await p).toEqual({ ok: true, valor: "feito" });
    responder(); // responde depois do `del` ⇒ false, mas já encerrado
    await vi.advanceTimersByTimeAsync(0);

    expect(prolongar).toHaveBeenCalledTimes(1);
    expect(prolongar.mock.calls[0]![0]).toBe("a");
    expect(aviso).not.toHaveBeenCalled();
  });
});

describe("[agendamento/0033] comTrava — falhas do Redis e do corpo", () => {
  it("C10 tentarSegurar rejeita ⇒ rejeita sem rodar o corpo, e a já tomada é solta", async () => {
    segurar.mockImplementation(async (chave, segredo, ttl) => {
      if (chave === "b") throw new Error("Connection is closed.");
      return HoldStoreMemoria.prototype.tentarSegurar.call(holds, chave, segredo, ttl);
    });
    const corpo = vi.fn(async () => 1);
    await expect(comTrava(holds, { rotulo: "teste", chaves: ["a", "b"] }, corpo)).rejects.toThrow("Connection is closed.");
    expect(corpo).not.toHaveBeenCalled();
    expect(await holds.dono("a")).toBeNull();
  });

  it("C11 prolongar rejeita ⇒ aviso e o próximo tick tenta; liberar rejeita ⇒ aviso e o valor é devolvido", async () => {
    const prolongar = vi.spyOn(holds, "prolongar").mockRejectedValueOnce(new Error("Connection is closed."));
    vi.spyOn(holds, "liberar").mockRejectedValueOnce(new Error("Connection is closed."));
    const { corpo, terminar } = corpoControlado();
    const p = comTrava(holds, { rotulo: "teste", chaves: ["k"] }, corpo);

    await vi.advanceTimersByTimeAsync(2 * renovarACadaMs);
    expect(prolongar).toHaveBeenCalledTimes(2);
    terminar();
    expect(await p).toEqual({ ok: true, valor: "feito" });
    expect(avisos()).toEqual([
      "[trava:teste] ⚠️ falha ao renovar (k): Connection is closed.",
      "[trava:teste] ⚠️ falha ao soltar (k): Connection is closed."
    ]);
  });

  it("C12 corpo que lança ⇒ solta a chave e repassa o erro", async () => {
    await expect(
      comTrava(holds, { rotulo: "teste", chaves: ["k"] }, async () => {
        throw new Error("falhou");
      })
    ).rejects.toThrow("falhou");
    expect(await holds.dono("k")).toBeNull();
  });

  it("C13 nenhum aviso carrega o segredo da trava (só rótulo, chave e a mensagem do erro)", async () => {
    vi.spyOn(holds, "prolongar").mockRejectedValueOnce(new Error("Connection is closed."));
    const { corpo, terminar } = corpoControlado();
    const p = comTrava(holds, { rotulo: "reagendar-reserva", chaves: ["reagendar:t1:r1"] }, corpo);
    await vi.advanceTimersByTimeAsync(renovarACadaMs); // falha ao renovar
    saltar(duracaoMs); // perde a trava
    await vi.advanceTimersByTimeAsync(renovarACadaMs); // trava perdida
    terminar();
    await p;

    const segredo = segredoDaTrava();
    expect(avisos()).toHaveLength(2);
    for (const texto of avisos()) {
      expect(texto.startsWith("[trava:reagendar-reserva] ⚠️ ")).toBe(true);
      expect(texto).toContain("reagendar:t1:r1");
      expect(texto).not.toContain(segredo);
    }
  });

  it("C14 [core/0025] soltar dispara TODAS as chaves de uma vez: as 3 saem antes de a 1ª responder (D12)", async () => {
    let soltar!: () => void;
    const pendurado = new Promise<void>((r) => (soltar = r));
    const liberar = vi.spyOn(holds, "liberar").mockImplementation(async () => {
      await pendurado;
      throw new Error("Command timed out");
    });
    const p = comTrava(holds, { rotulo: "teste", chaves: ["a", "b", "c"] }, async () => "ok");
    await vi.advanceTimersByTimeAsync(0);
    expect(liberar.mock.calls.map((c) => c[0])).toEqual(["a", "b", "c"]);
    soltar();
    await expect(p).resolves.toEqual({ ok: true, valor: "ok" });
    expect(avisos().filter((t) => t.includes("falha ao soltar"))).toHaveLength(3);
  });
});

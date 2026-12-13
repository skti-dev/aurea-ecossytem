import "reflect-metadata";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HoldStoreMemoria } from "../../../../shared/infra/contadores/HoldStoreMemoria";
import { TRAVA_DE_NEGOCIO } from "../../../../shared/infra/contadores/comTrava";
import { comTravaDoPagamento } from "./travaPagamento";

/**
 * agendamento/0033 — a trava do pagamento sobre o `comTrava`. O corpo mais longo (o job, ~60 s) e um salto de relógio
 * do Redis derrubavam a trava fixa de 60 s no meio, e outro chamador entrava no mesmo pagamento.
 */

let holds: HoldStoreMemoria;

beforeEach(() => {
  vi.useFakeTimers();
  holds = new HoldStoreMemoria();
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  expect(vi.getTimerCount()).toBe(0);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("[agendamento/0033] comTravaDoPagamento", () => {
  it("T5 corpo de 4 min (maior que o TTL) com salto de 31 s: uma 2ª chamada não entra até o fim", async () => {
    expect(4 * 60_000).toBeGreaterThan(TRAVA_DE_NEGOCIO.duracaoMs);
    let terminar!: () => void;
    const fim = new Promise<void>((r) => (terminar = r));
    const primeira = comTravaDoPagamento(holds, "p1", async () => {
      await fim;
      return "primeira";
    });

    await vi.advanceTimersByTimeAsync(100_000);
    vi.setSystemTime(Date.now() + 31_000); // o salto do relógio do Redis
    await vi.advanceTimersByTimeAsync(230_000 - 100_000);

    const segunda = vi.fn(async () => "segunda");
    expect(await comTravaDoPagamento(holds, "p1", segunda)).toEqual({ ok: false });
    expect(segunda).not.toHaveBeenCalled();

    terminar();
    expect(await primeira).toEqual({ ok: true, valor: "primeira" });
    expect(await holds.dono("pagamento:p1")).toBeNull();
    expect(console.warn).not.toHaveBeenCalled();
  });

  it("não é reentrante: de dentro da trava, uma 2ª chamada no mesmo pagamento recebe { ok: false }", async () => {
    const r = await comTravaDoPagamento(holds, "p1", () => comTravaDoPagamento(holds, "p1", async () => "dentro"));
    expect(r).toEqual({ ok: true, valor: { ok: false } });
  });

  it("pagamentos diferentes não se bloqueiam", async () => {
    const r = await comTravaDoPagamento(holds, "p1", () => comTravaDoPagamento(holds, "p2", async () => "p2"));
    expect(r).toEqual({ ok: true, valor: { ok: true, valor: "p2" } });
  });
});

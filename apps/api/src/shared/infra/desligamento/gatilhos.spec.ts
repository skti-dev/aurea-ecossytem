import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { criarDesligamento } from "./desligamento";
import { escutarPedidosDeDesligamento, FLAG_RUNNER_DEV, MENSAGEM_DESLIGAR } from "./gatilhos";
import { criarRegistro } from "./registro";

/** core/0024 — quem pede o desligamento. O processo é um `EventEmitter`: nenhum sinal de verdade. */

const comFlag = { [FLAG_RUNNER_DEV]: "1" };

describe("[core/0024] escutarPedidosDeDesligamento", () => {
  let processo: EventEmitter & { send?: unknown };
  let pedir: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    processo = new EventEmitter();
    pedir = vi.fn();
  });

  it("G1 SIGTERM, SIGINT e SIGHUP ⇒ pedido de origem 'sinal'", () => {
    escutarPedidosDeDesligamento(processo, {}, pedir);
    processo.emit("SIGTERM");
    processo.emit("SIGINT");
    processo.emit("SIGHUP");
    expect(pedir.mock.calls).toEqual([
      ["SIGTERM", "sinal"],
      ["SIGINT", "sinal"],
      ["SIGHUP", "sinal"]
    ]);
  });

  it("G2 sem a flag ⇒ nenhum ouvinte de message/disconnect", () => {
    escutarPedidosDeDesligamento(processo, {}, pedir);
    expect(processo.listenerCount("message")).toBe(0);
    expect(processo.listenerCount("disconnect")).toBe(0);
  });

  it("G2b sem a flag e COM canal IPC (PM2, cluster) ⇒ idem: o disconnect do daemon não derruba a api", () => {
    processo.send = () => true;
    escutarPedidosDeDesligamento(processo, { [FLAG_RUNNER_DEV]: "0" }, pedir);
    processo.emit("disconnect");
    processo.emit("message", { tipo: MENSAGEM_DESLIGAR });
    expect(pedir).not.toHaveBeenCalled();
  });

  it("G3 com a flag, só a mensagem exata pede; o resto é ignorado", () => {
    escutarPedidosDeDesligamento(processo, comFlag, pedir);
    for (const outra of ["aurea:desligar", null, undefined, 42, { tipo: "x" }, { type: MENSAGEM_DESLIGAR }]) {
      processo.emit("message", outra);
    }
    expect(pedir).not.toHaveBeenCalled();

    processo.emit("message", { tipo: MENSAGEM_DESLIGAR });
    expect(pedir).toHaveBeenCalledWith("pedido do runner de dev", "ipc");
  });

  it("G4 com a flag, disconnect do canal ⇒ pedido de origem 'ipc'", () => {
    escutarPedidosDeDesligamento(processo, comFlag, pedir);
    processo.emit("disconnect");
    expect(pedir).toHaveBeenCalledWith("runner de dev fechou o canal", "ipc");
  });
});

describe("[core/0024] Ctrl+C real: o filho recebe o SIGINT do console E o pedido do runner", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("G5 SIGINT seguido de IPC e disconnect na mesma volta ⇒ um desligamento, sem saída antecipada", async () => {
    const processo = new EventEmitter();
    const sair = vi.fn();
    const registro = criarRegistro();
    let terminarJob!: () => void;
    registro.registrarWorker("notificacoes", {
      opts: { connection: { status: "ready" } },
      close: () => new Promise<void>((r) => (terminarJob = r))
    } as never);

    const desligamento = criarDesligamento({
      servidor: null,
      registro,
      desconectarBanco: async () => undefined,
      entrarEmEncerramento: () => undefined,
      prazoMs: 8_000,
      sair,
      log: { log: vi.fn(), warn: vi.fn(), error: vi.fn() }
    });
    escutarPedidosDeDesligamento(processo, comFlag, desligamento.pedir);

    processo.emit("SIGINT");
    processo.emit("message", { tipo: MENSAGEM_DESLIGAR });
    processo.emit("disconnect");
    await vi.advanceTimersByTimeAsync(0);
    expect(sair).not.toHaveBeenCalled();

    terminarJob();
    await vi.advanceTimersByTimeAsync(0);
    expect(sair).toHaveBeenCalledTimes(1);
    expect(sair).toHaveBeenCalledWith(0);
  });
});

import "reflect-metadata";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { PrismaClient } from "@prisma/client";

vi.mock("./montarReservaPublica", () => ({
  montarReservaPublica: vi.fn(async () => ({ token: "T".repeat(32) }))
}));

import { HoldStoreMemoria } from "../../../../shared/infra/contadores/HoldStoreMemoria";
import { RedisIndisponivel } from "../../../../shared/infra/redis/conexaoRedis";
import { PRAZO_ENFILEIRAR_POS_COMMIT_MS } from "../notificacoes/FilaNotificacoes";
import { posConfirmacao } from "./confirmarReservaDoHold";
import type { ObterConfigService } from "../config/ObterConfigService";
import type { AgendarNotificacaoService } from "../notificacoes/AgendarNotificacaoService";

/**
 * O pós-confirmação (agendamento/0036, D4): a reserva JÁ está gravada. Soltar as travas é melhor-esforço e o
 * enfileiramento tem prazo — o Redis caindo aqui não troca a resposta por erro, nem a pendura (a fila de notificações
 * espera o Redis voltar).
 */
const SEGREDO = "S".repeat(32);
const INICIO = new Date("2026-10-01T13:00:00Z");
const CHAVE = `hold:t1:p1:${INICIO.getTime()}`;

function montar(aoConfirmar: () => Promise<void> = async () => undefined) {
  const prisma = {
    reserva: { findFirst: vi.fn(async () => ({ id: "r1", tenantId: "t1", itens: [{ profissionalId: "p1", inicio: INICIO }] })) },
    consumidor: { updateMany: vi.fn(async () => ({ count: 1 })) }
  };
  const holds = new HoldStoreMemoria();
  const notificacoes = { aoConfirmar: vi.fn(aoConfirmar) };
  const deps = {
    prisma: prisma as unknown as PrismaClient,
    obterConfig: { execute: async () => ({ timezone: "America/Sao_Paulo" }) } as unknown as ObterConfigService,
    holds,
    notificacoes: notificacoes as unknown as AgendarNotificacaoService
  };
  return { deps, holds, notificacoes };
}

const DADOS = { tenantId: "t1", reservaId: "r1", segredoHold: SEGREDO };

let aviso: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  aviso = vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("posConfirmacao (0036, D4)", () => {
  it("caminho feliz: solta a trava do segredo e enfileira", async () => {
    const { deps, holds, notificacoes } = montar();
    await holds.tentarSegurar(CHAVE, SEGREDO, 60_000);
    const r = await posConfirmacao(deps, DADOS);
    expect(r.token).toBe("T".repeat(32));
    expect(await holds.dono(CHAVE)).toBeNull();
    expect(notificacoes.aoConfirmar).toHaveBeenCalledWith("t1", "r1");
    expect(aviso).not.toHaveBeenCalled();
  });

  it("o Redis cai no `liberar` ⇒ responde a reserva mesmo assim e ainda enfileira; aviso com ids", async () => {
    const { deps, holds, notificacoes } = montar();
    vi.spyOn(holds, "liberar").mockRejectedValue(new RedisIndisponivel(new Error("Connection is closed.")));
    const r = await posConfirmacao(deps, DADOS);
    expect(r.token).toBe("T".repeat(32));
    expect(notificacoes.aoConfirmar).toHaveBeenCalledWith("t1", "r1");
    expect(String(aviso.mock.calls[0]![0])).toContain("reserva r1, tenant t1");
  });

  it("a fila PENDURADA (Redis fora) ⇒ responde no prazo, com aviso — não espera o Redis voltar", async () => {
    vi.useFakeTimers();
    const { deps } = montar(() => new Promise<void>(() => undefined));
    let respondeu = false;
    const r = posConfirmacao(deps, DADOS).then((v) => {
      respondeu = true;
      return v;
    });
    await vi.advanceTimersByTimeAsync(PRAZO_ENFILEIRAR_POS_COMMIT_MS - 1);
    expect(respondeu).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect((await r).token).toBe("T".repeat(32));
    expect(aviso.mock.calls.flat().join(" ")).toContain("ainda enfileirando");
  });

  it("a fila rejeita ⇒ responde a reserva (fail-open de sempre)", async () => {
    const erro = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { deps } = montar(async () => {
      throw new Error("fila fora");
    });
    expect((await posConfirmacao(deps, DADOS)).token).toBe("T".repeat(32));
    expect(erro).toHaveBeenCalled();
  });
});

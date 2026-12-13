import { EventEmitter } from "node:events";
import type { Worker } from "bullmq";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { fromId } = vi.hoisted(() => ({ fromId: vi.fn() }));

vi.mock("bullmq", async (importOriginal) => {
  const original = await importOriginal<typeof import("bullmq")>();
  return { ...original, Job: { fromId } };
});

import { registroDoProcesso } from "../desligamento/registro";
import { PIOR_RETOMADA_MS, TRAVA_DOS_WORKERS, opcoesDoWorker, vigiarWorker } from "./workerBullMq";

/**
 * core/0023 — a trava dos workers BullMQ e o vigia dos eventos de trava. Sem Redis: o worker é um `EventEmitter`
 * (o `vigiarWorker` só usa `on`) e o `Job.fromId` é mockado.
 */

/** Maior salto de relógio visto na VM do Docker (dev), arredondado para cima. */
const SALTO_OBSERVADO_MS = 31_000;

describe("[core/0023] TRAVA_DOS_WORKERS — coerência", () => {
  it("W1 renovação antes de a trava expirar", () => {
    expect(TRAVA_DOS_WORKERS.lockRenewTime).toBeLessThan(TRAVA_DOS_WORKERS.lockDuration);
  });

  it("W2 tolerância (trava − renovação) ≥ 90 s — 3× o salto de relógio observado no dev", () => {
    const tolerancia = TRAVA_DOS_WORKERS.lockDuration - TRAVA_DOS_WORKERS.lockRenewTime;
    expect(tolerancia).toBeGreaterThanOrEqual(90_000);
    expect(tolerancia).toBeGreaterThanOrEqual(2.9 * SALTO_OBSERVADO_MS);
  });

  it("W3 o verificador roda mais de uma vez dentro de uma trava (job morto achado logo após expirar)", () => {
    expect(TRAVA_DOS_WORKERS.stalledInterval).toBeLessThan(TRAVA_DOS_WORKERS.lockDuration);
    expect(PIOR_RETOMADA_MS).toBe(TRAVA_DOS_WORKERS.lockDuration + TRAVA_DOS_WORKERS.stalledInterval);
  });

  it("W4 um job travado ganha ao menos uma retomada antes de falhar", () => {
    expect(TRAVA_DOS_WORKERS.maxStalledCount).toBeGreaterThanOrEqual(1);
  });

  it("W5 opcoesDoWorker preserva conexão e concorrência e aplica a trava por último", () => {
    const connection = { host: "x" };
    const opcoes = opcoesDoWorker({ connection, concurrency: 5 });
    expect(opcoes).toEqual({ connection, concurrency: 5, ...TRAVA_DOS_WORKERS });

    // Mesmo que alguém passe uma trava por engano (fora do tipo), a da casa vence.
    const forcado = opcoesDoWorker({ connection, concurrency: 1, lockDuration: 1 } as never);
    expect(forcado.lockDuration).toBe(TRAVA_DOS_WORKERS.lockDuration);
  });
});

interface DadosFalsos {
  tenantId: string;
  tipo: string;
  reservaId: string;
}

const descrever = (d: DadosFalsos) => `tenant ${d.tenantId}, tipo ${d.tipo}, reserva ${d.reservaId}`;
const jobFalso = (extra: Record<string, unknown> = {}) => ({
  data: { tenantId: "t1", tipo: "confirmacao", reservaId: "r1" },
  ...extra
});

describe("[core/0023] vigiarWorker", () => {
  let worker: EventEmitter;
  let warn: ReturnType<typeof vi.spyOn>;
  let error: ReturnType<typeof vi.spyOn>;
  let log: ReturnType<typeof vi.spyOn>;

  const textos = (espiao: ReturnType<typeof vi.spyOn>) => espiao.mock.calls.map((c) => c.map(String).join(" "));

  beforeEach(() => {
    worker = new EventEmitter();
    fromId.mockReset();
    fromId.mockResolvedValue(jobFalso());
    warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    log = vi.spyOn(console, "log").mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const vigiar = (rotulo: string, comDescricao = true) =>
    vigiarWorker(worker as unknown as Worker<DadosFalsos>, rotulo, comDescricao ? descrever : undefined);

  it("V1 lockRenewalFailed ⇒ um aviso por job, com tenant/tipo/reserva", async () => {
    vigiar("v1");
    worker.emit("lockRenewalFailed", ["7", "8"]);

    await vi.waitFor(() => expect(warn).toHaveBeenCalledTimes(2));
    const [a, b] = textos(warn);
    expect(a).toContain("[fila:v1]");
    expect(a).toContain("trava do job 7 não renovada (tenant t1, tipo confirmacao, reserva r1)");
    expect(b).toContain("trava do job 8 não renovada");
    expect(fromId).toHaveBeenCalledWith(worker, "7");
    expect(error).not.toHaveBeenCalled();
  });

  it("V2 stalled ⇒ aviso com contexto", async () => {
    vigiar("v2");
    worker.emit("stalled", "9", "active");

    await vi.waitFor(() => expect(warn).toHaveBeenCalledTimes(1));
    expect(textos(warn)[0]).toContain(
      "job 9 estava sem trava e voltou à fila (tenant t1, tipo confirmacao, reserva r1)."
    );
    expect(textos(warn)[0]).not.toContain("vai falhar");
  });

  it("V3 sem `descrever` (varredura global) ⇒ contexto \"rodada\"", async () => {
    vigiar("v3", false);
    worker.emit("stalled", "10", "active");

    await vi.waitFor(() => expect(warn).toHaveBeenCalledTimes(1));
    expect(textos(warn)[0]).toContain("(rodada)");
  });

  it("V4 o `error` \"could not renew lock\" (duplicado do lockRenewalFailed) é engolido", async () => {
    vigiar("v4");
    worker.emit("error", new Error("could not renew lock for job 7"));

    await new Promise((r) => setTimeout(r, 10));
    expect(warn).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
  });

  it.each([
    "Missing lock for job 7. moveToFinished",
    "Lock mismatch for job 7. Cmd moveToFinished from active",
    "Missing key for job 7. moveToDelayed"
  ])("V5 execução antiga (%s) ⇒ aviso com contexto, não console.error", async (mensagem) => {
    vigiar("v5");
    worker.emit("error", new Error(mensagem));

    await vi.waitFor(() => expect(warn).toHaveBeenCalledTimes(1));
    const texto = textos(warn)[0]!;
    expect(texto).toContain("execução antiga do job 7 terminou depois de perder a trava");
    expect(texto).toContain("(tenant t1, tipo confirmacao, reserva r1)");
    expect(texto).toContain(mensagem);
    expect(fromId).toHaveBeenCalledWith(worker, "7");
    expect(error).not.toHaveBeenCalled();
  });

  it("V5 prefixo errado não é tratado como trava — segue para a sentinela", async () => {
    vigiar("v5b");
    const erro = new Error("xMissing lock for job 7. moveToFinished");
    worker.emit("error", erro);

    expect(error).toHaveBeenCalledWith("[redis:v5b]", erro);
    await new Promise((r) => setTimeout(r, 10));
    expect(warn).not.toHaveBeenCalled();
  });

  it("V6 erro qualquer ⇒ console.error da sentinela; erro de conexão ⇒ aviso único da sentinela", () => {
    vigiar("v6");
    const qualquer = new Error("ERR algo de negócio");
    worker.emit("error", qualquer);
    expect(error).toHaveBeenCalledWith("[redis:v6]", qualquer);

    const conexao = Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:6379"), { code: "ECONNREFUSED" });
    worker.emit("error", conexao);
    worker.emit("error", conexao);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(textos(warn)[0]).toContain("[redis:v6]");
    expect(textos(warn)[0]).toContain("Redis indisponível");
    expect(log).not.toHaveBeenCalled();
  });

  it("V7 Job.fromId rejeita ou devolve undefined ⇒ aviso só com o id, sem exceção", async () => {
    vigiar("v7");
    fromId.mockRejectedValueOnce(new Error("Redis caiu")).mockResolvedValueOnce(undefined);
    worker.emit("stalled", "11", "active");
    worker.emit("lockRenewalFailed", ["12"]);

    await vi.waitFor(() => expect(warn).toHaveBeenCalledTimes(2));
    expect(textos(warn).join("\n")).toContain("job 11 estava sem trava e voltou à fila (sem dados do job)");
    expect(textos(warn).join("\n")).toContain("trava do job 12 não renovada (sem dados do job)");
  });

  it("V8 stalled de job que estourou o limite ⇒ diz que vai falhar", async () => {
    vigiar("v8");
    fromId.mockResolvedValueOnce(jobFalso({ deferredFailure: "job stalled more than allowable limit" }));
    worker.emit("stalled", "13", "active");

    await vi.waitFor(() => expect(warn).toHaveBeenCalledTimes(1));
    expect(textos(warn)[0]).toContain("e vai falhar: estourou o limite de travamentos");
  });
});

describe("[core/0024] vigiarWorker registra para o desligamento", () => {
  afterEach(() => registroDoProcesso.esvaziar());

  it("V9 o worker vigiado entra no registro do processo, com o rótulo", () => {
    const worker = new EventEmitter();
    vigiarWorker(worker as unknown as Worker, "v9");
    expect(registroDoProcesso.workers()).toContainEqual({ rotulo: "v9", worker });
  });
});

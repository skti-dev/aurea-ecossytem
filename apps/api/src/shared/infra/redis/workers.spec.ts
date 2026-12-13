import "reflect-metadata";
import { EventEmitter } from "node:events";
import { container } from "tsyringe";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * core/0023 — os três workers BullMQ sobem com a trava da casa e com o vigia de trava. Sem Redis: `Worker` e
 * `Queue` são falsos que só capturam o que receberam.
 *
 * ⚠️ Todo mock usa `importOriginal` e sobrescreve só o necessário: um mock incompleto quebraria o worker, e nos
 * repetíveis o `try/catch` do arranque engoliria o erro e devolveria `null` — verde falso. Por isso cada
 * `iniciarWorker*` tem o retorno afirmado como o Worker falso.
 */

const { criados, registroDoRepetivel } = vi.hoisted(() => ({
  criados: [] as Array<{ nome: string; opts: Record<string, unknown>; worker: EventEmitter }>,
  /** O que o `upsertJobScheduler` falso devolve (core/0024, K7: uma rejeição tardia). */
  registroDoRepetivel: { atual: (): Promise<unknown> => Promise.resolve(undefined) }
}));

vi.mock("bullmq", async (importOriginal) => {
  const original = await importOriginal<typeof import("bullmq")>();
  const { EventEmitter: Emissor } = await import("node:events");

  class WorkerFalso extends Emissor {
    constructor(nome: string, _processador: unknown, opts: Record<string, unknown>) {
      super();
      criados.push({ nome, opts, worker: this });
    }
  }

  class QueueFalsa extends Emissor {
    upsertJobScheduler = vi.fn(() => registroDoRepetivel.atual());
  }

  return { ...original, Worker: WorkerFalso, Queue: QueueFalsa };
});

vi.mock("./conexaoRedis", async (importOriginal) => {
  const original = await importOriginal<typeof import("./conexaoRedis")>();
  return {
    ...original,
    criarConexaoRedis: vi.fn(() => ({ status: "ready" })),
    // Implementação no próprio `vi.fn`: o `restoreAllMocks` do `afterEach` apaga `mockResolvedValue`.
    aguardarRedis: vi.fn(async () => true)
  };
});

vi.mock("../stripe/StripeClient", async (importOriginal) => {
  const original = await importOriginal<typeof import("../stripe/StripeClient")>();
  return { ...original, cobrancaConfigurada: () => true };
});

import { TRAVA_DOS_WORKERS } from "./workerBullMq";
import { aguardarRedis, criarConexaoRedis, entrarEmEncerramento, sairDoEncerramentoParaTestes } from "./conexaoRedis";
import { BullMqFilaNotificacoes } from "../../../modules/agendamento/services/notificacoes/BullMqFilaNotificacoes";
import { registroDoProcesso } from "../desligamento/registro";
import {
  descreverNotificacao,
  iniciarWorkerNotificacoes
} from "../../../modules/agendamento/services/notificacoes/worker";
import { iniciarWorkerPagamentos } from "../../../modules/agendamento/services/pagamentos/worker";
import { iniciarWorkerReconciliacao } from "../../../core/subscriptions/services/reconciliacao/worker";
import { FILA_NOTIFICACOES } from "../../../modules/agendamento/services/notificacoes/FilaNotificacoes";
import { FILA_RECONCILIACAO_PAGAMENTOS } from "../../../modules/agendamento/services/pagamentos/worker";
import { FILA_RECONCILIACAO } from "../../../core/subscriptions/services/reconciliacao/worker";

const OUVINTES_DE_TRAVA = ["error", "lockRenewalFailed", "stalled"] as const;

describe("[core/0023] os três workers sobem com a trava da casa", () => {
  beforeEach(() => {
    criados.length = 0;
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const unico = (nome: string) => {
    const achados = criados.filter((c) => c.nome === nome);
    expect(achados).toHaveLength(1);
    return achados[0]!;
  };

  const confereVigia = (worker: EventEmitter) => {
    for (const evento of OUVINTES_DE_TRAVA) {
      expect(worker.listenerCount(evento), `ouvinte de "${evento}"`).toBeGreaterThan(0);
    }
  };

  it("K1 notificações: trava da casa, concorrência 5, vigia de trava", () => {
    const worker = iniciarWorkerNotificacoes(container);

    const { opts, worker: criado } = unico(FILA_NOTIFICACOES);
    expect(worker).toBe(criado);
    expect(opts).toMatchObject({ ...TRAVA_DOS_WORKERS, concurrency: 5 });
    confereVigia(criado);
  });

  it("K2 pagamentos da reserva: trava da casa, concorrência 1, vigia de trava", async () => {
    const worker = await iniciarWorkerPagamentos(container);

    const { opts, worker: criado } = unico(FILA_RECONCILIACAO_PAGAMENTOS);
    expect(worker).not.toBeNull();
    expect(worker).toBe(criado);
    expect(opts).toMatchObject({ ...TRAVA_DOS_WORKERS, concurrency: 1 });
    confereVigia(criado);
  });

  it("K3 reconciliação de assinaturas: trava da casa, concorrência 1, vigia de trava", async () => {
    const worker = await iniciarWorkerReconciliacao(container);

    const { opts, worker: criado } = unico(FILA_RECONCILIACAO);
    expect(worker).not.toBeNull();
    expect(worker).toBe(criado);
    expect(opts).toMatchObject({ ...TRAVA_DOS_WORKERS, concurrency: 1 });
    confereVigia(criado);
  });

  it("K4 nenhum dos três ficou sem aviso de 'não subiu' falso", async () => {
    await iniciarWorkerPagamentos(container);
    await iniciarWorkerReconciliacao(container);
    const avisos = (console.warn as unknown as { mock: { calls: unknown[][] } }).mock.calls.flat().join("\n");
    expect(avisos).not.toContain("NÃO SUBIU");
  });

  it("K6 [core/0025] nenhuma conexão do BullMQ (workers e a fila de notificações) ganha prazo de comando ou de socket", async () => {
    const criar = vi.mocked(criarConexaoRedis);
    criar.mockClear();
    iniciarWorkerNotificacoes(container);
    await iniciarWorkerPagamentos(container);
    await iniciarWorkerReconciliacao(container);
    new BullMqFilaNotificacoes();

    const rotulos = criar.mock.calls.map(([rotulo]) => rotulo).sort();
    expect(rotulos).toEqual(["notificacoes", "notificacoes", "pagamentos", "reconciliacao"]);
    for (const [rotulo, opcoes] of criar.mock.calls) {
      expect(opcoes, rotulo).not.toHaveProperty("commandTimeout");
      expect(opcoes, rotulo).not.toHaveProperty("socketTimeout");
      expect(opcoes, rotulo).toMatchObject({ maxRetriesPerRequest: null });
      // agendamento/0040: com `lazyConnect`, uma fila que nasce com o Redis fora morre até o restart.
      expect(opcoes, rotulo).not.toHaveProperty("lazyConnect");
    }
  });

  it("K8 [agendamento/0040] a fila de notificações nasce SEM `lazyConnect` (com ele, nascer sem Redis a mata até o restart)", () => {
    const criar = vi.mocked(criarConexaoRedis);
    criar.mockClear();
    new BullMqFilaNotificacoes();

    expect(criar).toHaveBeenCalledTimes(1);
    expect(criar).toHaveBeenCalledWith("notificacoes", { maxRetriesPerRequest: null });
    expect(criar.mock.calls[0]![1]).not.toHaveProperty("lazyConnect");
  });

  it("K5 descreverNotificacao: só ids e o tipo", () => {
    expect(
      descreverNotificacao({ tenantId: "t1", reservaId: "r1", tipo: "confirmacao" })
    ).toBe("tenant t1, tipo confirmacao, reserva r1");
  });
});

describe("[core/0024] os workers entram no registro do desligamento", () => {
  beforeEach(() => {
    criados.length = 0;
    registroDoProcesso.esvaziar();
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    sairDoEncerramentoParaTestes();
    registroDoRepetivel.atual = () => Promise.resolve(undefined);
    registroDoProcesso.esvaziar();
  });

  const registrados = () => registroDoProcesso.workers().map((w) => w.worker as unknown as EventEmitter);

  it("K6 sem Redis no arranque, os repetíveis devolvem null MAS o worker vivo está no registro", async () => {
    vi.mocked(aguardarRedis).mockImplementation(async () => false);
    // Registro que nunca resolve: é o que acontece de verdade sem Redis (fila offline do ioredis).
    registroDoRepetivel.atual = () => new Promise(() => undefined);

    expect(await iniciarWorkerPagamentos(container)).toBeNull();
    expect(await iniciarWorkerReconciliacao(container)).toBeNull();

    expect(registrados()).toContain(unicoCriado(FILA_RECONCILIACAO_PAGAMENTOS));
    expect(registrados()).toContain(unicoCriado(FILA_RECONCILIACAO));
  });

  it("K6b notificações também entra no registro", () => {
    const worker = iniciarWorkerNotificacoes(container);
    expect(registrados()).toContain(worker as unknown as EventEmitter);
  });

  it("K7 em encerramento, a rejeição do registro pendente dos repetíveis não loga", async () => {
    const erro = vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.mocked(aguardarRedis).mockImplementation(async () => false);
    let rejeitar: (e: Error) => void = () => undefined;
    const pendentes: Array<Promise<unknown>> = [];
    registroDoRepetivel.atual = () => {
      const p = new Promise((_, rej) => {
        const anterior = rejeitar;
        rejeitar = (e) => {
          anterior(e);
          rej(e);
        };
      });
      pendentes.push(p);
      return p;
    };

    await iniciarWorkerPagamentos(container);
    await iniciarWorkerReconciliacao(container);

    entrarEmEncerramento();
    rejeitar(new Error("Connection is closed."));
    await Promise.allSettled(pendentes);
    await new Promise((r) => setImmediate(r));

    expect(erro).not.toHaveBeenCalled();
  });

  it("K7b fora do encerramento, a mesma rejeição continua logando", async () => {
    const erro = vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.mocked(aguardarRedis).mockImplementation(async () => false);
    let rejeitar: (e: Error) => void = () => undefined;
    registroDoRepetivel.atual = () => new Promise((_, rej) => (rejeitar = rej));

    await iniciarWorkerPagamentos(container);
    rejeitar(new Error("NOSCRIPT"));
    await new Promise((r) => setImmediate(r));

    expect(erro).toHaveBeenCalledTimes(1);
    expect(String(erro.mock.calls[0]![0])).toContain("registro do job repetível falhou: NOSCRIPT");
  });
});

function unicoCriado(nome: string): EventEmitter {
  const achados = criados.filter((c) => c.nome === nome);
  expect(achados).toHaveLength(1);
  return achados[0]!.worker;
}

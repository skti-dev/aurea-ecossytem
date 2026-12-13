import type Redis from "ioredis";
import type { Queue, Worker } from "bullmq";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { criarDesligamento, type DependenciasDesligamento, type ServidorHttp } from "./desligamento";
import { criarRegistro, type Registro } from "./registro";

/**
 * core/0024 — a rotina de desligamento, sem Redis, sem servidor e sem processo de verdade: fakes que anotam numa
 * linha do tempo o que foi chamado, e relógio falso para o prazo.
 */

/** Promessa controlável por fora. */
function adiada() {
  let resolver!: () => void;
  let rejeitar!: (e: unknown) => void;
  const promessa = new Promise<void>((res, rej) => {
    resolver = res;
    rejeitar = rej;
  });
  return { promessa, resolver, rejeitar };
}

let eventos: string[];

function servidorFalso(opcoes: { segura?: boolean; erro?: Error } = {}) {
  let cb: ((e?: Error) => void) | undefined;
  const s = {
    close: vi.fn((fim: (e?: Error) => void) => {
      eventos.push("http:close");
      cb = fim;
      if (opcoes.erro) fim(opcoes.erro);
      else if (!opcoes.segura) queueMicrotask(() => fim());
    }),
    closeIdleConnections: vi.fn(() => eventos.push("http:idle")),
    closeAllConnections: vi.fn(() => {
      eventos.push("http:all");
      cb?.();
    }),
    terminar: () => {
      eventos.push("http:fim");
      cb?.();
    }
  };
  return s;
}

function workerFalso(nome: string, status?: string, fechar?: () => Promise<void>) {
  return {
    opts: { connection: status === undefined ? {} : { status } },
    close: vi.fn(async (force?: boolean) => {
      eventos.push(`worker:${nome}:${force ? "force" : "close"}`);
      if (fechar) await fechar();
      eventos.push(`worker:${nome}:fim`);
    })
  } as unknown as Worker & { close: ReturnType<typeof vi.fn> };
}

function filaFalsa(nome: string, fechar?: () => Promise<void>) {
  return {
    close: vi.fn(async () => {
      eventos.push(`fila:${nome}`);
      if (fechar) await fechar();
    })
  } as unknown as Queue & { close: ReturnType<typeof vi.fn> };
}

function conexaoFalsa(nome: string, status: string) {
  return {
    status,
    quit: vi.fn(async () => {
      eventos.push(`conexao:${nome}:quit`);
      return "OK";
    }),
    disconnect: vi.fn(() => eventos.push(`conexao:${nome}:disconnect`))
  } as unknown as Redis & { quit: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn> };
}

let registro: Registro;
let log: { log: ReturnType<typeof vi.fn>; warn: ReturnType<typeof vi.fn>; error: ReturnType<typeof vi.fn> };
let sair: ReturnType<typeof vi.fn>;
let entrarEmEncerramento: ReturnType<typeof vi.fn>;
let desconectarBanco: ReturnType<typeof vi.fn>;

const linhas = () =>
  [...log.log.mock.calls, ...log.warn.mock.calls, ...log.error.mock.calls].map((c) => String(c[0]));

function montar(extra: Partial<DependenciasDesligamento> = {}) {
  return criarDesligamento({
    servidor: servidorFalso(),
    registro,
    desconectarBanco,
    entrarEmEncerramento,
    prazoMs: 8_000,
    sair,
    agora: () => 0,
    log,
    ...extra
  });
}

/** Deixa as promessas andarem sem avançar o relógio. */
const andar = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
  vi.useFakeTimers();
  eventos = [];
  registro = criarRegistro();
  log = { log: vi.fn(), warn: vi.fn(), error: vi.fn() };
  sair = vi.fn((codigo: number) => eventos.push(`sair:${codigo}`));
  entrarEmEncerramento = vi.fn(() => eventos.push("encerrando"));
  desconectarBanco = vi.fn(async () => {
    eventos.push("banco");
  });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("[core/0024] criarDesligamento — ordem e fechamento", () => {
  it("D1 HTTP e workers começam juntos; filas depois dos dois; conexões depois; banco por último", async () => {
    const http = servidorFalso({ segura: true });
    const job = adiada();
    registro.registrarWorker("notificacoes", workerFalso("notificacoes", "ready", () => job.promessa));
    registro.registrarFila("notificacoes", filaFalsa("notificacoes"));
    registro.registrarConexao("notificacoes", conexaoFalsa("notificacoes", "ready"));

    montar({ servidor: http }).pedir("SIGTERM", "sinal");
    await andar();
    // Os dois começaram, nenhum terminou, e nada da etapa 2 andou.
    expect(eventos).toEqual(["encerrando", "http:close", "http:idle", "worker:notificacoes:close"]);

    http.terminar();
    await andar();
    expect(eventos).not.toContain("fila:notificacoes"); // o worker ainda segura

    job.resolver();
    await andar();
    expect(eventos.slice(4)).toEqual([
      "http:fim",
      "worker:notificacoes:fim",
      "fila:notificacoes",
      "conexao:notificacoes:quit",
      "banco",
      "sair:0"
    ]);
  });

  it("D2 worker com conexão ready ⇒ close(); fora de ready ⇒ close(true); sem status ⇒ close()", async () => {
    const pronto = workerFalso("a", "ready");
    const fora = workerFalso("b", "reconnecting");
    const semStatus = workerFalso("c");
    registro.registrarWorker("a", pronto);
    registro.registrarWorker("b", fora);
    registro.registrarWorker("c", semStatus);

    montar().pedir("SIGTERM", "sinal");
    await andar();

    expect(pronto.close).toHaveBeenCalledWith();
    expect(fora.close).toHaveBeenCalledWith(true);
    expect(semStatus.close).toHaveBeenCalledWith();
  });

  it("D3 conexão ready ⇒ quit(); qualquer outro status ⇒ disconnect()", async () => {
    const pronta = conexaoFalsa("a", "ready");
    const reconectando = conexaoFalsa("b", "reconnecting");
    const preguicosa = conexaoFalsa("c", "wait");
    registro.registrarConexao("a", pronta);
    registro.registrarConexao("b", reconectando);
    registro.registrarConexao("c", preguicosa);

    montar().pedir("SIGTERM", "sinal");
    await andar();

    expect(pronta.quit).toHaveBeenCalled();
    expect(pronta.disconnect).not.toHaveBeenCalled();
    expect(reconectando.disconnect).toHaveBeenCalled();
    expect(reconectando.quit).not.toHaveBeenCalled();
    expect(preguicosa.disconnect).toHaveBeenCalled();
    expect(sair).toHaveBeenCalledWith(0);
  });

  it("D3b [core/0025] quit que rejeita (Redis pendurado) ⇒ disconnect() e a etapa reporta a falha", async () => {
    const pendurada = conexaoFalsa("hold", "ready");
    pendurada.quit.mockRejectedValue(new Error("Command timed out"));
    registro.registrarConexao("hold", pendurada);

    montar().pedir("SIGTERM", "sinal");
    await andar();

    expect(pendurada.quit).toHaveBeenCalled();
    expect(pendurada.disconnect).toHaveBeenCalled();
    expect(sair).toHaveBeenCalledWith(1);
  });

  it("D4 prazo estourado ⇒ uma linha com a etapa pendente e sair(1); nada roda depois", async () => {
    registro.registrarWorker("notificacoes", workerFalso("notificacoes", "ready", () => new Promise(() => undefined)));
    registro.registrarFila("notificacoes", filaFalsa("notificacoes"));

    montar().pedir("SIGTERM", "sinal");
    await vi.advanceTimersByTimeAsync(7_999);
    expect(sair).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(sair).toHaveBeenCalledTimes(1);
    expect(sair).toHaveBeenCalledWith(1);
    const aviso = log.warn.mock.calls.map((c) => String(c[0])).find((l) => l.includes("estourado"));
    expect(aviso).toContain('prazo de 8 s estourado em "workers"');
    expect(aviso).toContain("até 150 s");

    await vi.advanceTimersByTimeAsync(60_000);
    expect(eventos).not.toContain("fila:notificacoes");
    expect(eventos).not.toContain("banco");
  });

  it("D5 segundo SINAL ⇒ sair(1) na hora; pedido de IPC durante o desligamento ⇒ nada", async () => {
    const job = adiada();
    registro.registrarWorker("notificacoes", workerFalso("notificacoes", "ready", () => job.promessa));

    const d = montar();
    d.pedir("SIGINT", "sinal");
    await andar();

    d.pedir("pedido do runner de dev", "ipc");
    d.pedir("runner de dev fechou o canal", "ipc");
    await andar();
    expect(sair).not.toHaveBeenCalled();

    job.resolver();
    await andar();
    expect(sair).toHaveBeenCalledWith(0);

    // Agora o caso do segundo sinal, num desligamento novo.
    sair.mockClear();
    const outro = criarRegistro();
    outro.registrarWorker("x", workerFalso("x", "ready", () => new Promise(() => undefined)));
    const d2 = montar({ registro: outro });
    d2.pedir("SIGINT", "sinal");
    await andar();
    d2.pedir("SIGINT", "sinal");
    expect(sair).toHaveBeenCalledTimes(1);
    expect(sair).toHaveBeenCalledWith(1);
    expect(linhas()).toContain("[desligamento] segundo sinal (SIGINT) — saindo agora.");
  });

  it("D6 etapa que falha ⇒ uma linha de erro, as seguintes rodam, sair(1)", async () => {
    registro.registrarFila("a", filaFalsa("a", () => Promise.reject(new Error("fila quebrou"))));
    registro.registrarFila("b", filaFalsa("b"));
    registro.registrarConexao("a", conexaoFalsa("a", "ready"));

    montar().pedir("SIGTERM", "sinal");
    await andar();

    expect(log.error).toHaveBeenCalledTimes(1);
    expect(String(log.error.mock.calls[0]![0])).toBe("[desligamento] filas: 1 de 2 falharam — fila quebrou");
    expect(eventos).toContain("conexao:a:quit");
    expect(eventos).toContain("banco");
    expect(sair).toHaveBeenCalledWith(1);
  });

  it("D7 tudo limpo ⇒ sete linhas exatas e sair(0)", async () => {
    registro.registrarWorker("notificacoes", workerFalso("notificacoes", "ready"));
    registro.registrarWorker("pagamentos", workerFalso("pagamentos", "ready"));
    registro.registrarFila("notificacoes", filaFalsa("n"));
    registro.registrarConexao("notificacoes", conexaoFalsa("n", "ready"));
    registro.registrarConexao("hold", conexaoFalsa("h", "wait"));
    let t = 0;

    montar({ agora: () => (t += 1_400) - 1_400 }).pedir("SIGTERM", "sinal");
    await andar();

    expect(linhas()).toEqual([
      "[desligamento] SIGTERM recebido — encerrando (prazo de 8 s).",
      "[desligamento] HTTP fechado.",
      "[desligamento] workers fechados: notificacoes, pagamentos.",
      "[desligamento] filas fechadas (1).",
      "[desligamento] conexões Redis fechadas (2).",
      "[desligamento] banco desconectado.",
      "[desligamento] concluído em 1,4 s."
    ]);
    expect(sair).toHaveBeenCalledWith(0);
  });

  it("D8 sem servidor e com registro vazio ⇒ conclui sem erro (e abaixo de 1 s, em ms)", async () => {
    let t = 0;
    montar({ servidor: null, agora: () => (t += 45) - 45 }).pedir("SIGTERM", "sinal");
    await andar();
    expect(linhas()).toContain("[desligamento] concluído em 45 ms.");
    expect(log.error).not.toHaveBeenCalled();
    expect(linhas()).toContain("[desligamento] HTTP: o servidor não chegou a ouvir.");
    expect(linhas()).toContain("[desligamento] workers: nenhum para fechar.");
    expect(sair).toHaveBeenCalledWith(0);
  });

  it("D9 a linha de erro leva só a mensagem — nada das propriedades do erro (tenant, e-mail)", async () => {
    const erro = Object.assign(new Error("conexão caiu"), {
      tenantId: "tenant-secreto",
      email: "cliente@exemplo.com"
    });
    desconectarBanco.mockRejectedValueOnce(erro);

    montar().pedir("SIGTERM", "sinal");
    await andar();

    const tudo = [
      ...log.log.mock.calls,
      ...log.warn.mock.calls,
      ...log.error.mock.calls
    ].flat().map(String).join("\n");
    expect(tudo).toContain("[desligamento] banco: conexão caiu");
    expect(tudo).not.toContain("tenant-secreto");
    expect(tudo).not.toContain("cliente@exemplo.com");
    expect(log.error.mock.calls[0]).toHaveLength(1);
  });

  it("D10 o modo encerrando liga antes de qualquer close", async () => {
    registro.registrarWorker("a", workerFalso("a", "ready"));
    montar().pedir("SIGTERM", "sinal");
    await andar();
    expect(eventos[0]).toBe("encerrando");
  });

  it("D11 fila que nasce durante a etapa 1 é fechada na etapa 2", async () => {
    const job = adiada();
    registro.registrarWorker("pagamentos", workerFalso("pagamentos", "ready", () => job.promessa));

    montar().pedir("SIGTERM", "sinal");
    await andar();
    // O job de pagamentos enfileira uma notificação: a fila preguiçosa nasce agora.
    registro.registrarFila("notificacoes", filaFalsa("notificacoes"));
    job.resolver();
    await andar();

    expect(eventos).toContain("fila:notificacoes");
  });
});

describe("[core/0024] criarDesligamento — HTTP", () => {
  it("D12a HTTP que não fecha ⇒ na metade do prazo, closeAllConnections e uma linha de aviso", async () => {
    const http = servidorFalso({ segura: true });
    montar({ servidor: http }).pedir("SIGTERM", "sinal");

    await vi.advanceTimersByTimeAsync(3_999);
    expect(http.closeAllConnections).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(http.closeAllConnections).toHaveBeenCalledTimes(1);
    expect(linhas()).toContain("[desligamento] ⚠️  HTTP: 4 s sem fechar — conexões restantes cortadas.");
    // O corte destrava o `close`, e o desligamento segue até o fim, limpo.
    await andar();
    expect(sair).toHaveBeenCalledWith(0);
  });

  it("D12b close com ERR_SERVER_NOT_RUNNING vira erro de etapa", async () => {
    const naoOuvindo = Object.assign(new Error("Server is not running."), { code: "ERR_SERVER_NOT_RUNNING" });
    montar({ servidor: servidorFalso({ erro: naoOuvindo }) as ServidorHttp }).pedir("SIGTERM", "sinal");
    await andar();
    expect(linhas()).toContain("[desligamento] HTTP: Server is not running.");
    expect(sair).toHaveBeenCalledWith(1);
  });

  it("D13 emAndamento é false antes do pedido e true depois", () => {
    const d = montar();
    expect(d.emAndamento()).toBe(false);
    d.pedir("SIGTERM", "sinal");
    expect(d.emAndamento()).toBe(true);
  });

  it("D14 pedido depois de sair não faz nada", async () => {
    const d = montar();
    d.pedir("SIGTERM", "sinal");
    await andar();
    expect(sair).toHaveBeenCalledTimes(1);
    d.pedir("SIGINT", "sinal");
    expect(sair).toHaveBeenCalledTimes(1);
  });
});

import type { Registro } from "./registro";

/**
 * Desligamento gracioso da api (core/0024).
 *
 * ## Por que existe
 *
 * Sem ele, todo restart ou deploy com job ativo vira **stall**: a trava do job (120 s, core/0023) segue no Redis, e o
 * job só volta depois de ela expirar — até `PIOR_RETOMADA_MS` (150 s), gastando um `maxStalledCount`. Com ele, o
 * `worker.close()` espera o job terminar e o devolve concluído.
 *
 * ## Ordem (D2)
 *
 * 1. **HTTP ∥ workers**, em paralelo. As requisições em voo e os jobs usam Prisma, o hold e a fila de
 *    notificações (um job de pagamentos enfileira), então tudo isso fecha DEPOIS.
 * 2. **filas** — ninguém mais enfileira.
 * 3. **conexões Redis** — com conexão passada como instância, o BullMQ não fecha a principal por nós.
 * 4. **banco**.
 *
 * ## Prazo (D3)
 *
 * Durante a espera, a trava do job continua sendo renovada (o BullMQ só fecha o `lockManager` depois dos jobs).
 * Estourado o prazo, sai com código 1: o job ainda em andamento vira stall, como hoje. `close(true)` não ajudaria —
 * com o backend fechando, o BullMQ pula o `moveToCompleted` e o job vira stall do mesmo jeito.
 *
 * ## Sem Redis (D5)
 *
 * `worker.close()` sobre conexão fora de `ready` pendura para sempre (espera o `end` do cliente bloqueante) — vai
 * com `close(true)`. `quit()` fora de `ready` fica na fila offline do ioredis — vai `disconnect()`.
 *
 * Tudo injetado: os testes usam fakes de servidor, worker, fila e conexão, com relógio falso.
 */

export interface ServidorHttp {
  close(cb: (erro?: Error) => void): void;
  closeIdleConnections(): void;
  closeAllConnections(): void;
}

export type OrigemDoPedido = "sinal" | "ipc";

export interface DependenciasDesligamento {
  /** `null` se o `listen` ainda não aconteceu. */
  servidor: ServidorHttp | null;
  registro: Registro;
  /** `prisma.$disconnect`. */
  desconectarBanco: () => Promise<void>;
  /** Cala as quedas de conexão do Redis a partir daqui (`conexaoRedis.ts`). */
  entrarEmEncerramento: () => void;
  prazoMs: number;
  sair: (codigo: 0 | 1) => void;
  agora?: () => number;
  log?: Pick<Console, "log" | "warn" | "error">;
}

export interface Desligamento {
  /**
   * Pede o desligamento. Um segundo pedido só força a saída se vier de **sinal** (a pessoa apertou Ctrl+C de novo,
   * o orquestrador insistiu). Pedido de IPC durante o desligamento é ignorado: no Ctrl+C real o filho recebe o
   * SIGINT do console E o pedido do runner, e tratar o segundo como "força" pulava o desligamento inteiro (D4).
   */
  pedir(motivo: string, origem: OrigemDoPedido): void;
  /** Já pediram? (o middleware do HTTP responde com `Connection: close` a partir daí). */
  emAndamento(): boolean;
}

const PREFIXO = "[desligamento]";

/** Só a mensagem: o objeto de erro pode carregar dado de tenant/pessoa em propriedades (G3). */
function mensagemDe(erro: unknown): string {
  return erro instanceof Error ? erro.message : String(erro);
}

function segundos(ms: number): string {
  const s = ms / 1000;
  return (Number.isInteger(s) ? String(s) : s.toFixed(1)).replace(".", ",");
}

/** Falhas de um `allSettled` viram UM erro com as mensagens juntas. */
function exigirTodos(resultados: PromiseSettledResult<unknown>[]): void {
  const falhas = resultados.filter((r): r is PromiseRejectedResult => r.status === "rejected");
  if (falhas.length > 0) {
    throw new Error(
      `${falhas.length} de ${resultados.length} falharam — ${falhas.map((f) => mensagemDe(f.reason)).join("; ")}`
    );
  }
}

/** Status da conexão ioredis passada ao worker. Sem `status` legível, trata como pronta (o prazo segura). */
function conexaoPronta(worker: { opts?: { connection?: unknown } }): boolean {
  const status = (worker.opts?.connection as { status?: unknown } | undefined)?.status;
  return status === undefined || status === "ready";
}

export function criarDesligamento(d: DependenciasDesligamento): Desligamento {
  const log = d.log ?? console;
  const agora = d.agora ?? Date.now;

  let emAndamento = false;
  let saiu = false;
  let houveErro = false;
  const pendentes = new Set<string>();
  const timers: Array<ReturnType<typeof setTimeout>> = [];

  const sair = (codigo: 0 | 1) => {
    if (saiu) return;
    saiu = true;
    for (const t of timers) clearTimeout(t);
    d.sair(codigo);
  };

  const etapa = async (nome: string, fn: () => Promise<string>): Promise<void> => {
    if (saiu) return;
    pendentes.add(nome);
    try {
      const linha = await fn();
      if (!saiu) log.log(`${PREFIXO} ${linha}`);
    } catch (erro) {
      houveErro = true;
      if (!saiu) log.error(`${PREFIXO} ${nome}: ${mensagemDe(erro)}`);
    } finally {
      pendentes.delete(nome);
    }
  };

  const fecharHttp = async (): Promise<string> => {
    const servidor = d.servidor;
    if (!servidor) return "HTTP: o servidor não chegou a ouvir.";

    await new Promise<void>((resolve, reject) => {
      // Keep-alive EM USO não fecha com `close` + `closeIdleConnections` (o túnel reusa conexões): o middleware
      // responde `Connection: close` e, na metade do prazo, o que restou é cortado.
      const corte = setTimeout(() => {
        if (!saiu) {
          log.warn(
            `${PREFIXO} ⚠️  HTTP: ${segundos(d.prazoMs / 2)} s sem fechar — conexões restantes cortadas.`
          );
        }
        servidor.closeAllConnections();
      }, d.prazoMs / 2);
      timers.push(corte);
      servidor.close((erro) => {
        clearTimeout(corte);
        if (erro) reject(erro);
        else resolve();
      });
      servidor.closeIdleConnections();
    });
    return "HTTP fechado.";
  };

  const fecharWorkers = async (): Promise<string> => {
    const workers = d.registro.workers();
    exigirTodos(
      await Promise.allSettled(
        workers.map(({ worker }) => (conexaoPronta(worker) ? worker.close() : worker.close(true)))
      )
    );
    return workers.length === 0
      ? "workers: nenhum para fechar."
      : `workers fechados: ${workers.map((w) => w.rotulo).join(", ")}.`;
  };

  const fecharFilas = async (): Promise<string> => {
    const filas = d.registro.filas();
    exigirTodos(await Promise.allSettled(filas.map(({ fila }) => fila.close())));
    return `filas fechadas (${filas.length}).`;
  };

  const fecharConexoes = async (): Promise<string> => {
    const conexoes = d.registro.conexoes();
    exigirTodos(
      await Promise.allSettled(
        conexoes.map(async ({ conexao }) => {
          if (conexao.status !== "ready") return conexao.disconnect();
          // core/0025 (D13): com o Redis pendurado o `quit` da conexão do hold estoura o prazo e o socket ficaria
          // aberto — fecha à força e a etapa segue reportando a falha.
          await conexao.quit().catch((erro: unknown) => {
            conexao.disconnect();
            throw erro;
          });
        })
      )
    );
    return `conexões Redis fechadas (${conexoes.length}).`;
  };

  const desligar = async (motivo: string): Promise<void> => {
    const inicio = agora();
    d.entrarEmEncerramento();
    log.log(`${PREFIXO} ${motivo} recebido — encerrando (prazo de ${segundos(d.prazoMs)} s).`);

    // Sem `unref`: este timer é a garantia de saída.
    timers.push(
      setTimeout(() => {
        if (saiu) return;
        const onde = [...pendentes].join(", ") || "entre etapas";
        log.warn(
          `${PREFIXO} ⚠️  prazo de ${segundos(d.prazoMs)} s estourado em "${onde}" — saindo assim mesmo; ` +
            "job em andamento volta à fila pela trava (até 150 s)."
        );
        sair(1);
      }, d.prazoMs)
    );

    await Promise.all([etapa("HTTP", fecharHttp), etapa("workers", fecharWorkers)]);
    await etapa("filas", fecharFilas);
    await etapa("conexões Redis", fecharConexoes);
    await etapa("banco", async () => {
      await d.desconectarBanco();
      return "banco desconectado.";
    });

    if (saiu) return;
    const duracao = agora() - inicio;
    // Sem Redis o desligamento leva décimos de segundo: "0 s" esconderia isso.
    const quanto = duracao < 1_000 ? `${Math.round(duracao)} ms` : `${segundos(Math.round(duracao / 100) * 100)} s`;
    log.log(`${PREFIXO} concluído em ${quanto}.`);
    sair(houveErro ? 1 : 0);
  };

  return {
    pedir(motivo, origem) {
      if (saiu) return;
      if (emAndamento) {
        if (origem === "sinal") {
          log.warn(`${PREFIXO} segundo sinal (${motivo}) — saindo agora.`);
          sair(1);
        }
        return;
      }
      emAndamento = true;
      void desligar(motivo).catch((erro) => {
        // Não deveria acontecer (cada etapa captura o próprio erro), mas um desligamento não pode pendurar.
        if (!saiu) log.error(`${PREFIXO} ${mensagemDe(erro)}`);
        sair(1);
      });
    },
    emAndamento: () => emAndamento
  };
}

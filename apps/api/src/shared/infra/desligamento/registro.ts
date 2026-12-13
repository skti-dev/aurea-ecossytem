import type Redis from "ioredis";
import type { Queue, Worker } from "bullmq";

/**
 * Registro do que o desligamento precisa fechar (core/0024, D1).
 *
 * ## Por que um registro, e não os retornos coletados no `server.ts`
 *
 * Os repetíveis (pagamentos, reconciliação de assinaturas) devolvem `null` quando o Redis não responde no
 * arranque — **com o `Worker` já criado**, reconectando em segundo plano, e que processa jobs quando o Redis volta.
 * Coletar o retorno perderia exatamente esse worker. O registro pega cada peça no momento em que ela nasce, pelos
 * pontos que já são obrigatórios:
 *
 * - workers: `vigiarWorker` (exigido de todo `new Worker(` pelo `workers.gate.spec.ts`);
 * - filas: `vigiarFila` (exigida de todo `new Queue(` pelo `desligamento.gate.spec.ts`);
 * - conexões: `criarConexaoRedis` (a fábrica única).
 *
 * Só importa tipos: `conexaoRedis.ts` e `workerBullMq.ts` o importam sem ciclo.
 */
export interface Registro {
  registrarWorker(rotulo: string, worker: Worker): void;
  registrarFila(rotulo: string, fila: Queue): void;
  registrarConexao(rotulo: string, conexao: Redis): void;
  workers(): ReadonlyArray<{ rotulo: string; worker: Worker }>;
  filas(): ReadonlyArray<{ rotulo: string; fila: Queue }>;
  conexoes(): ReadonlyArray<{ rotulo: string; conexao: Redis }>;
  /** Só para testes: o singleton vive no módulo e vazaria entre testes do mesmo arquivo. */
  esvaziar(): void;
}

function lista<T>() {
  const itens: Array<{ rotulo: string; item: T }> = [];
  return {
    // O mesmo objeto registrado duas vezes conta uma.
    adicionar(rotulo: string, item: T) {
      if (!itens.some((i) => i.item === item)) itens.push({ rotulo, item });
    },
    copia: () => [...itens],
    esvaziar: () => {
      itens.length = 0;
    }
  };
}

export function criarRegistro(): Registro {
  const workers = lista<Worker>();
  const filas = lista<Queue>();
  const conexoes = lista<Redis>();

  return {
    registrarWorker: (rotulo, worker) => workers.adicionar(rotulo, worker),
    registrarFila: (rotulo, fila) => filas.adicionar(rotulo, fila),
    registrarConexao: (rotulo, conexao) => conexoes.adicionar(rotulo, conexao),
    // Cópias: a rotina lê cada lista no começo da etapa, e uma peça pode nascer durante a etapa anterior (a
    // `BullMqFilaNotificacoes` é singleton preguiçoso — um job de pagamentos pode criá-la ao enfileirar).
    workers: () => workers.copia().map(({ rotulo, item }) => ({ rotulo, worker: item })),
    filas: () => filas.copia().map(({ rotulo, item }) => ({ rotulo, fila: item })),
    conexoes: () => conexoes.copia().map(({ rotulo, item }) => ({ rotulo, conexao: item })),
    esvaziar: () => {
      workers.esvaziar();
      filas.esvaziar();
      conexoes.esvaziar();
    }
  };
}

/** O registro do processo. A rotina de desligamento o recebe por parâmetro (os testes passam um próprio). */
export const registroDoProcesso: Registro = criarRegistro();

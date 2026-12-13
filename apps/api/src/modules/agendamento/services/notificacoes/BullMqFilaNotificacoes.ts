import { injectable } from "tsyringe";
import { Queue } from "bullmq";
import { env } from "../../../../env";
import { criarConexaoRedis, vigiarFila } from "../../../../shared/infra/redis/conexaoRedis";
import {
  FILA_NOTIFICACOES,
  type FilaNotificacoes,
  type NotificacaoJob
} from "./FilaNotificacoes";

/**
 * Impl BullMQ da `FilaNotificacoes` (0006), sobre o mesmo Redis do hold. Conexão ioredis
 * DEDICADA com `maxRetriesPerRequest: null` (exigência do BullMQ): com o Redis fora, o `add` espera
 * ele voltar em vez de falhar. A API sobe sem Redis: o gancho pós-commit envolve o enfileiramento em
 * `comPrazo` + try/catch (fail-open, agendamento/0036). Jobs concluídos/falhos têm retenção limitada.
 *
 * ⚠️ **Sem `lazyConnect`** (agendamento/0040; CR1 do critique da core/0037). Com ele, a conexão nasce
 * em `wait`, e a inicialização da `Queue` chama `client.connect()` (`redis-connection.js`,
 * `waitUntilReady`), que o ioredis rejeita no primeiro `close`. Uma fila que nasce com o Redis fora
 * (na primeira resolução do singleton pelo tsyringe) fica com a inicialização rejeitada para sempre,
 * e todo enfileiramento falha com "Connection is closed." até o restart — mesmo depois de o Redis
 * voltar. Sem a opção, a conexão abre na construção (o que já acontecia) e reconecta sozinha. O
 * `lazyConnect.gate.spec.ts` trava a lista de quem pode usar a opção.
 */
@injectable()
export class BullMqFilaNotificacoes implements FilaNotificacoes {
  private readonly conexao = criarConexaoRedis("notificacoes", { maxRetriesPerRequest: null });
  private readonly fila = new Queue<NotificacaoJob>(FILA_NOTIFICACOES, {
    connection: this.conexao,
    defaultJobOptions: {
      attempts: env.NOTIF_MAX_TENTATIVAS,
      backoff: { type: "exponential", delay: 10_000 },
      removeOnComplete: { age: 3600, count: 1000 },
      removeOnFail: { age: 24 * 3600 }
    }
  });

  constructor() {
    vigiarFila(this.fila, "notificacoes");
  }

  async enfileirar(job: NotificacaoJob): Promise<void> {
    await this.fila.add(job.tipo, job);
  }

  async agendar(job: NotificacaoJob, delayMs: number, jobId: string): Promise<void> {
    // `jobId` determinístico → o BullMQ deduplica; garantimos idempotência removendo antes.
    await this.fila.remove(jobId).catch(() => undefined);
    await this.fila.add(job.tipo, job, { delay: Math.max(0, delayMs), jobId });
  }

  async remover(jobId: string): Promise<void> {
    await this.fila.remove(jobId).catch(() => undefined);
  }

  async removerSePendente(jobId: string): Promise<boolean> {
    try {
      const job = await this.fila.getJob(jobId);
      if (!job) return false;
      const estado = await job.getState();
      if (estado !== "delayed" && estado !== "waiting" && estado !== "prioritized") return false;
      // Entre o `getState` e o `remove` o job pode ter virado ativo: o BullMQ recusa remover job travado
      // (lança) — cai no `false`, e o aviso de cancelamento sai (residual R7 da spec).
      return (await this.fila.remove(jobId)) > 0;
    } catch {
      return false;
    }
  }
}

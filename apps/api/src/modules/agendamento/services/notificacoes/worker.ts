import { Worker } from "bullmq";
import type { DependencyContainer } from "tsyringe";
import { criarConexaoRedis } from "../../../../shared/infra/redis/conexaoRedis";
import { opcoesDoWorker, vigiarWorker } from "../../../../shared/infra/redis/workerBullMq";
import { FILA_NOTIFICACOES, type NotificacaoJob } from "./FilaNotificacoes";
import { ProcessarNotificacaoService } from "./ProcessarNotificacaoService";

/** Contexto de um job de notificação nos avisos de trava (core/0023). Só ids e o tipo — nada pessoal no log. */
export function descreverNotificacao(job: NotificacaoJob): string {
  return `tenant ${job.tenantId}, tipo ${job.tipo}, reserva ${job.reservaId}`;
}

/**
 * Sobe o worker BullMQ das notificações (0006). Consome a fila e delega cada job ao
 * `ProcessarNotificacaoService`. Chamado SÓ no `server.ts` (nunca em `createApp`) para os testes
 * não subirem worker nem tocar Redis. Retry/backoff são as `defaultJobOptions` da fila.
 */
export function iniciarWorkerNotificacoes(
  container: DependencyContainer
): Worker<NotificacaoJob> {
  const connection = criarConexaoRedis("notificacoes", { maxRetriesPerRequest: null });

  const worker = new Worker<NotificacaoJob>(
    FILA_NOTIFICACOES,
    (job) =>
      // 0032 (#157): `id` + `timestamp` identificam a EXECUÇÃO do job para a marca "já enviado".
      container
        .resolve(ProcessarNotificacaoService)
        .execute(job.data, { id: job.id, criadoEm: job.timestamp }),
    // core/0023: trava de 120 s (tolera o salto de relógio da VM e pausas longas do processo).
    opcoesDoWorker({ connection, concurrency: 5 })
  );

  // Sem Redis o worker fica reconectando em segundo plano: um aviso na queda, um na volta. E (core/0023) trava
  // perdida, job travado e execução antiga viram aviso com tenant/tipo/reserva.
  vigiarWorker(worker, "notificacoes", descreverNotificacao);

  worker.on("failed", (job, err) => {
    console.error(`[notificacao:worker] job ${job?.id ?? "?"} falhou: ${err.message}`);
  });

  return worker;
}

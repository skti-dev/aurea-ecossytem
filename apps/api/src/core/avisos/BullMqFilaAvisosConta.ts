import { injectable } from "tsyringe";
import { Queue } from "bullmq";
import { criarConexaoRedis, vigiarFila } from "../../shared/infra/redis/conexaoRedis";
import { FILA_AVISOS_CONTA, type AvisoContaJob, type FilaAvisosConta } from "./FilaAvisosConta";
import { ESPERA_INICIAL_AVISO_MS, TENTATIVAS_AVISO } from "./tentativas";

/**
 * Impl BullMQ da `FilaAvisosConta` (core/0037). Conexão ioredis DEDICADA com `maxRetriesPerRequest: null` (exigência do
 * BullMQ): com o Redis fora, o `add` espera ele voltar em vez de falhar — e quem chama já não espera (os avisos são
 * destacados).
 *
 * ⚠️ **Sem `lazyConnect`** (CR1 do `critique.md` da 0037, medido): com ele, o `waitUntilReady` do BullMQ chama
 * `client.connect()`, que o ioredis rejeita no primeiro `close` — uma fila que nasce com o Redis fora fica com a
 * inicialização rejeitada para sempre, e todo `add` falha com "Connection is closed." até o restart. Sem a opção, a
 * conexão abre na construção (a primeira resolução do singleton) e reconecta sozinha.
 *
 * Retenção: concluídos por 1 h, falhos por 24 h. ⚠️ Só valem para concluídos e falhos — num rollback sem worker, os
 * `waiting`/`delayed` ficam (o `deploy.md` manda `obliterate`).
 */
@injectable()
export class BullMqFilaAvisosConta implements FilaAvisosConta {
  private readonly conexao = criarConexaoRedis("avisos-conta", { maxRetriesPerRequest: null });
  private readonly fila = new Queue<AvisoContaJob>(FILA_AVISOS_CONTA, {
    connection: this.conexao,
    defaultJobOptions: {
      attempts: TENTATIVAS_AVISO,
      backoff: { type: "exponential", delay: ESPERA_INICIAL_AVISO_MS },
      removeOnComplete: { age: 3600, count: 1000 },
      removeOnFail: { age: 24 * 3600 }
    }
  });

  constructor() {
    vigiarFila(this.fila, "avisos-conta");
  }

  async enfileirar(job: AvisoContaJob): Promise<void> {
    await this.fila.add(job.tipo, job);
  }
}

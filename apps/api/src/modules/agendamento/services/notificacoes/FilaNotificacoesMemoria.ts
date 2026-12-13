import type {
  FilaNotificacoes,
  NotificacaoJob
} from "./FilaNotificacoes";

/** Job registrado pelo fake (para asserções nos testes). */
export interface JobRegistrado {
  job: NotificacaoJob;
  delayMs?: number;
  jobId?: string;
}

/**
 * Fake em memória da `FilaNotificacoes` (0006) — para testes sem Redis, no mesmo espírito de
 * `HoldStoreMemoria`. Registra o que foi enfileirado/agendado/removido; um teste pode drenar e
 * rodar o `ProcessarNotificacaoService` à mão.
 */
export class FilaNotificacoesMemoria implements FilaNotificacoes {
  readonly enfileirados: JobRegistrado[] = [];
  readonly agendados = new Map<string, JobRegistrado>();
  readonly removidos: string[] = [];

  async enfileirar(job: NotificacaoJob): Promise<void> {
    this.enfileirados.push({ job });
  }

  async agendar(job: NotificacaoJob, delayMs: number, jobId: string): Promise<void> {
    // Mesma semântica do BullMQ: `jobId` sobrescreve (dedupe).
    this.agendados.set(jobId, { job, delayMs, jobId });
  }

  async remover(jobId: string): Promise<void> {
    this.removidos.push(jobId);
    this.agendados.delete(jobId);
  }

  /** Ids que "já rodaram" (o BullMQ os retém por 1 h): `removerSePendente` NÃO os conta como pendentes (0032). */
  readonly concluidos = new Set<string>();

  /** Simula o worker tirando um agendado da espera (vira concluído). */
  concluir(jobId: string): void {
    if (this.agendados.delete(jobId)) this.concluidos.add(jobId);
  }

  async removerSePendente(jobId: string): Promise<boolean> {
    if (!this.agendados.has(jobId)) return false;
    this.removidos.push(jobId);
    this.agendados.delete(jobId);
    return true;
  }
}

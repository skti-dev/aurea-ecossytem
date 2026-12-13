import type { AvisoContaJob, FilaAvisosConta } from "./FilaAvisosConta";

/**
 * Fake em memória da `FilaAvisosConta` (core/0037) — para testes sem Redis, no espírito da `FilaNotificacoesMemoria`.
 * Guarda o que foi enfileirado; um teste drena e roda o processador à mão.
 *
 * ⚠️ Todo teste que resolve `AvisarSenhaAlteradaService` ou `AvisarStatusTenantService` pelo container registra este
 * fake (`container.registerInstance("FilaAvisosConta", new FilaAvisosContaMemoria())`). Sem ele, o singleton real abre
 * uma conexão com o Redis do dev e enfileira jobs de teste ali (CR15).
 */
export class FilaAvisosContaMemoria implements FilaAvisosConta {
  readonly enfileirados: AvisoContaJob[] = [];

  /**
   * Com `processarNaHora`, o fake faz o papel do worker: processa o job destacado (sem que o `enfileirar`
   * espere), engolindo a falha como o BullMQ engoliria. Serve aos testes HTTP que afirmam o e-mail final. Sem ele, os
   * jobs só se acumulam em `enfileirados`, para o teste drenar.
   */
  constructor(private readonly processarNaHora?: (job: AvisoContaJob) => Promise<unknown>) {}

  /** Para simular o Redis recusando o `add`. */
  falharCom: Error | null = null;

  async enfileirar(job: AvisoContaJob): Promise<void> {
    if (this.falharCom) throw this.falharCom;
    if (this.processarNaHora) {
      void this.processarNaHora(job).catch(() => undefined);
      return;
    }
    this.enfileirados.push(job);
  }

  /** Tira todos os jobs da fila e roda `processar` em cada um, na ordem. */
  async drenar(processar: (job: AvisoContaJob) => Promise<unknown>): Promise<void> {
    while (this.enfileirados.length > 0) {
      await processar(this.enfileirados.shift()!);
    }
  }
}

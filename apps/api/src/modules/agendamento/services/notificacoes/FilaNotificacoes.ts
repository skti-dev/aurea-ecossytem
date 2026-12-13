import type { TipoAvisoEstabelecimento, TipoEventoNotificacao } from "@aurea/contracts";

/** Nome da fila BullMQ (0006). Sem `:` — o BullMQ 6 rejeita dois-pontos no nome da fila. */
export const FILA_NOTIFICACOES = "agendamento-notificacoes";

/**
 * Carga de um job de notificação. NUNCA carrega dado renderizado — só as chaves; o worker relê
 * tudo por `tenantId` na hora do envio (fonte de verdade sempre fresca + isolamento por tenant).
 */
export interface NotificacaoJob {
  tenantId: string;
  reservaId: string;
  /** Ao cliente (`TipoEventoNotificacao`) ou ao dono do estabelecimento (`TipoAvisoEstabelecimento`, 0032). */
  tipo: TipoEventoNotificacao | TipoAvisoEstabelecimento;
  /** 0030 (#136): só no tipo `reembolso` — qual sessão foi devolvida. */
  sessaoId?: string;
}

/**
 * Adapter da fila de notificações (0006). ANÁLOGO a `HoldStore`: interface atrás do token DI
 * `"FilaNotificacoes"`, com impl real (BullMQ/Redis) e fake em memória para testes. Enfileirar
 * é fail-open no chamador (try/catch) — Redis fora nunca derruba a mutação de negócio.
 */
export interface FilaNotificacoes {
  /** Enfileira para envio imediato. */
  enfileirar(job: NotificacaoJob): Promise<void>;
  /** Agenda para daqui a `delayMs`, com `jobId` determinístico (dedupe + cancelável). */
  agendar(job: NotificacaoJob, delayMs: number, jobId: string): Promise<void>;
  /** Cancela um job agendado por `jobId` (idempotente — remover inexistente não erra). */
  remover(jobId: string): Promise<void>;
  /**
   * 0032: remove o job SÓ se ele ainda ESPERA na fila (`delayed`/`waiting`/`prioritized`) e diz se removeu.
   * Concluído, ativo ou inexistente ⇒ `false`. Não serve o `remover` + "existia?": a fila retém os concluídos
   * por 1 h (`removeOnComplete`) e o BullMQ os apaga também — cancelar 30 min depois de um aviso já enviado
   * calaria o aviso de cancelamento (guard R2-A3).
   */
  removerSePendente(jobId: string): Promise<boolean>;
}

/**
 * `jobId` determinístico do lembrete de uma reserva, por **slot de índice** (0014). Cada reserva
 * tem até `MAX_LEMBRETES` slots (`i ∈ 0..MAX_LEMBRETES-1`); o índice — e não o valor de horas —
 * identifica o slot, para que a limpeza (cancelar/reprogramar) varra um laço fixo `0..MAX-1` sem
 * depender de conhecer a config anterior. Dedupe/cancelamento/recálculo continuam por `jobId`.
 */
export function jobIdLembrete(reservaId: string, i: number): string {
  return `lembrete:${reservaId}:${i}`;
}

/**
 * `jobId` determinístico do e-mail "pagamento devolvido" (0030, #136): dedupe no BullMQ, uma vez por sessão.
 * ⚠️ SEM `:` — o BullMQ 6 rejeita id com `:` que não tenha exatamente 3 partes ("Custom Id cannot contain :",
 * `bullmq/dist/cjs/classes/job.js`), e o e-mail se perderia sempre, com a marca já gravada (rev. 2, B1 da api).
 */
export function jobIdReembolso(sessaoId: string): string {
  return `reembolso-${sessaoId}`;
}

/**
 * `jobId` determinístico do aviso de NOVA RESERVA ao dono (0032): cancelável enquanto espera o atraso. SEM `:`
 * (regra do BullMQ 6 — ver `jobIdReembolso`).
 */
export function jobIdAvisoNovaReserva(reservaId: string): string {
  return `aviso-nova-${reservaId}`;
}

/**
 * Atraso do aviso de nova reserva (0032, D6). Corta o ciclo anônimo hold → confirmar → cancelar: quem cancela
 * nesse intervalo remove o aviso ainda pendente e o dono não recebe nada sobre uma reserva que já sumiu da agenda.
 */
export const ATRASO_AVISO_NOVA_RESERVA_MS = 2 * 60_000;

/**
 * Quanto a resposta de uma confirmação JÁ GRAVADA espera o enfileiramento das notificações (agendamento/0036, CR1). A
 * fila espera o Redis voltar; sem prazo, uma queda penduraria a resposta até o timeout do proxy. Estourou ⇒ a resposta
 * sai e o enfileiramento segue em segundo plano.
 */
export const PRAZO_ENFILEIRAR_POS_COMMIT_MS = 3_000;

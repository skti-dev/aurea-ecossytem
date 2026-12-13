import { Job, type Worker, type WorkerOptions } from "bullmq";
import { vigiarErrosRedis } from "./conexaoRedis";
import { registroDoProcesso } from "../desligamento/registro";

/**
 * Trava dos workers BullMQ da api (core/0023). Um lugar SÓ: os workers recebem isto por `opcoesDoWorker` e não
 * repetem número nenhum (o `workers.gate.spec.ts` trava isso).
 *
 * ## Por que não os padrões (30 s / 15 s / 30 s / 1)
 *
 * A trava de um job ativo é uma chave Redis com `PX`, contada pelo relógio DO REDIS. No dev, o relógio da VM do
 * Docker salta ~31 s — e toda trava de 30 s expira na hora: o verificador devolve o job à fila enquanto a
 * execução original ainda roda ("Missing lock for job N"). Uma pausa longa do event loop faz o mesmo em prod.
 *
 * - `lockDuration` 120 s com `lockRenewTime` 30 s (¼, e não a metade padrão): a renovação acontece a cada
 *   15–30 s (`lock-manager.js`), então a menor sobra de trava é ~90 s — **3×** o salto observado.
 * - `stalledInterval` 30 s (o valor de sempre): não protege contra o salto; só define a demora para achar um job
 *   morto. Tem de ficar abaixo da `lockDuration` (o teste de coerência trava).
 * - `maxStalledCount` 2: com tolerância de 90 s, stall passa a significar processo morto (restart, deploy). Vale
 *   só para jobs avulsos (notificações) — job de agendador repetível nunca falha por stall no BullMQ 6.1.
 *
 * ⚠️ O custo: um job cujo processo morreu demora até `PIOR_RETOMADA_MS` (150 s, antes 60 s) para voltar. Aceito
 * para os três workers — ver a seção "custo" da spec `core/0023`.
 */
export const TRAVA_DOS_WORKERS = {
  lockDuration: 120_000,
  lockRenewTime: 30_000,
  stalledInterval: 30_000,
  maxStalledCount: 2
} as const satisfies Partial<WorkerOptions>;

/** Pior demora para retomar um job cujo processo morreu, com um worker vivo verificando (trava + 1 verificação). */
export const PIOR_RETOMADA_MS = TRAVA_DOS_WORKERS.lockDuration + TRAVA_DOS_WORKERS.stalledInterval;

/** Opções de um `Worker` da api: conexão e concorrência de quem chama, trava daqui (por último — não se sobrescreve). */
export function opcoesDoWorker(base: {
  connection: WorkerOptions["connection"];
  concurrency: number;
}): WorkerOptions {
  return { ...base, ...TRAVA_DOS_WORKERS };
}

/** Já logado pelo `lockRenewalFailed`, com contexto — o BullMQ emite este `error` logo em seguida. */
const RENOVACAO_FALHOU = /^could not renew lock for job /;

/**
 * A execução ANTIGA terminando depois de perder a trava (`finished-errors.js`): `Missing lock` (trava expirou),
 * `Lock mismatch` (o reprocessamento já segura outra) ou `Missing key` (o job já foi podado). Prefixo exato:
 * regex frouxa esconderia erro operacional.
 */
const EXECUCAO_ANTIGA = /^(?:Missing lock|Lock mismatch|Missing key) for job (\S+?)\. /;

/**
 * Pendura no `Worker` os ouvintes de trava (core/0023) e o de `error` que o BullMQ exige.
 *
 * - `lockRenewalFailed` e `stalled` viram aviso com o contexto do job; antes ninguém os ouvia.
 * - Os erros de trava saem do `console.error` genérico: o duplicado do `lockRenewalFailed` é engolido e o da
 *   execução antiga vira aviso com contexto. Esperado por incidente: até ~4 avisos com o mesmo id (o
 *   `moveToFinished` falha e o `handleFailed` ainda tenta o `moveToDelayed`).
 * - Qualquer outro erro segue para a sentinela do rótulo (`vigiarErrosRedis`), como sempre.
 *
 * `descrever` monta o contexto a partir de `job.data` (só ids e tipo — nada pessoal no log). Sem ele (varreduras
 * globais, sem tenant), o contexto é "rodada". O job é lido por `Job.fromId`, best-effort: nunca lança.
 *
 * E registra o worker para o desligamento (core/0024) — aqui, e não no retorno dos iniciadores, porque os
 * repetíveis devolvem `null` sem Redis no arranque com o worker já vivo.
 */
export function vigiarWorker<T>(
  worker: Worker<T>,
  rotulo: string,
  descrever?: (dados: T) => string
): void {
  registroDoProcesso.registrarWorker(rotulo, worker as Worker);
  const prefixo = `[fila:${rotulo}]`;

  const lerJob = async (id: string): Promise<Job<T> | undefined> => {
    try {
      return await Job.fromId<T>(worker, id);
    } catch {
      return undefined;
    }
  };

  const contexto = (job: Job<T> | undefined): string => {
    if (!job) return "sem dados do job";
    if (!descrever) return "rodada";
    try {
      return descrever(job.data);
    } catch {
      return "sem dados do job";
    }
  };

  const avisar = async (id: string, montar: (ctx: string, job: Job<T> | undefined) => string) => {
    const job = await lerJob(id);
    console.warn(`${prefixo} ⚠️  ${montar(contexto(job), job)}`);
  };

  vigiarErrosRedis(
    {
      on: (_evento, ouvinte) =>
        worker.on("error", (erro) => {
          const mensagem = erro?.message ?? "";
          if (RENOVACAO_FALHOU.test(mensagem)) return;
          const antiga = EXECUCAO_ANTIGA.exec(mensagem);
          if (antiga) {
            void avisar(
              antiga[1]!,
              (ctx) =>
                `execução antiga do job ${antiga[1]} terminou depois de perder a trava (${ctx}); ` +
                `vale o reprocessamento. [${mensagem}]`
            );
            return;
          }
          ouvinte(erro);
        })
    },
    rotulo
  );

  worker.on("lockRenewalFailed", (ids) => {
    for (const id of ids) {
      void avisar(
        id,
        (ctx) => `trava do job ${id} não renovada (${ctx}) — o job pode ser reprocessado.`
      );
    }
  });

  worker.on("stalled", (id) => {
    void avisar(id, (ctx, job) =>
      job?.deferredFailure
        ? `job ${id} estava sem trava e voltou à fila (${ctx}) e vai falhar: estourou o limite de travamentos.`
        : `job ${id} estava sem trava e voltou à fila (${ctx}).`
    );
  });
}

import { UnrecoverableError, Worker, type Job } from "bullmq";
import type { DependencyContainer } from "tsyringe";
import { AlertarOperacaoService } from "../../shared/infra/alertas/AlertarOperacaoService";
import { criarConexaoRedis } from "../../shared/infra/redis/conexaoRedis";
import { opcoesDoWorker, vigiarWorker } from "../../shared/infra/redis/workerBullMq";
import {
  FILA_AVISOS_CONTA,
  descreverAvisoConta,
  type AvisoContaJob,
  type ResultadoAviso
} from "./FilaAvisosConta";
import { ProcessarAvisoContaService } from "./ProcessarAvisoContaService";
import { TENTATIVAS_AVISO } from "./tentativas";

/**
 * Decide o desfecho de UMA execução (core/0037, CR2/G3). Pura, para o teste.
 *
 * `"throttle"` na primeira tentativa é o teto por destino segurando abuso: o job termina sem enviar, como sempre foi.
 * Numa RETENTATIVA é outra coisa — o `INCR` do teto vem antes do canal e não é devolvido quando o canal falha, então as
 * próprias tentativas anteriores gastaram o teto (5 por hora no padrão; a 6ª tentativa daria sempre `throttle`). Sem
 * isto o job terminaria "com sucesso" no cenário que a fila veio cobrir (SES fora), e o alerta nunca sairia. Vira falha
 * sem novas tentativas (`UnrecoverableError`), e o `failed` alerta.
 */
export function desfechoDoAviso(resultado: ResultadoAviso, tentativasAnteriores: number): ResultadoAviso {
  if (resultado === "throttle" && tentativasAnteriores > 0) {
    throw new UnrecoverableError(
      "teto por destino gasto pelas tentativas anteriores — o aviso não saiu"
    );
  }
  return resultado;
}

/** O job falhou de vez? Esgotou as tentativas, ou foi irrecuperável (CR2). */
export function falhouDeVez(job: Pick<Job, "attemptsMade"> | undefined, erro: Error): boolean {
  return erro instanceof UnrecoverableError || erro?.name === "UnrecoverableError" || (job?.attemptsMade ?? 0) >= TENTATIVAS_AVISO;
}

/** O alerta à operação de um aviso perdido (CR3: chave por tipo e tenant). Só ids — o job não tem dado pessoal. */
export function alertaDeAvisoPerdido(dados: AvisoContaJob, motivo: string) {
  return {
    chave: `aviso-conta:${dados.tipo}:${dados.tenantId}`,
    assunto: `Aviso de conta (${dados.tipo}) não saiu`,
    linhas: [
      `Estabelecimento: ${dados.tenantId}`,
      `Usuário: ${dados.userId}`,
      `Motivo: ${motivo}`,
      "Confira o SES. O log [fila:avisos-conta] tem o histórico das tentativas."
    ]
  };
}

/**
 * Sobe o worker da fila de avisos de conta (core/0037, D1, #146): senha alterada, suspensão e reativação. Chamado SÓ no
 * `server.ts` (nunca em `createApp`), para os testes não subirem worker nem tocarem Redis. Retry/backoff são as
 * `defaultJobOptions` da fila (`BullMqFilaAvisosConta`).
 *
 * Sem Redis o worker fica reconectando em segundo plano (um aviso na queda, um na volta), como o das notificações.
 */
export function iniciarWorkerAvisosConta(container: DependencyContainer): Worker<AvisoContaJob> {
  const connection = criarConexaoRedis("avisos-conta", { maxRetriesPerRequest: null });

  const worker = new Worker<AvisoContaJob>(
    FILA_AVISOS_CONTA,
    async (job) =>
      desfechoDoAviso(await container.resolve(ProcessarAvisoContaService).execute(job.data), job.attemptsMade),
    // core/0023: trava de 120 s (tolera o salto de relógio da VM e pausas longas do processo).
    opcoesDoWorker({ connection, concurrency: 2 })
  );

  vigiarWorker(worker, "avisos-conta", descreverAvisoConta);

  worker.on("failed", (job, err) => {
    // A mensagem já vem sem o destino (G2): os `enviar` relançam com `semDestino`.
    const contexto = job ? descreverAvisoConta(job.data) : "sem dados do job";
    const linha = `[fila:avisos-conta] job ${job?.id ?? "?"} falhou (${contexto}, tentativa ${job?.attemptsMade ?? "?"}/${TENTATIVAS_AVISO}): ${err.message}`;
    if (!falhouDeVez(job, err)) {
      console.warn(linha);
      return;
    }
    console.error(linha);
    if (job) container.resolve(AlertarOperacaoService).execute(alertaDeAvisoPerdido(job.data, err.message));
  });

  return worker;
}

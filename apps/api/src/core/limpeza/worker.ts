import { Queue, Worker } from "bullmq";
import type { DependencyContainer } from "tsyringe";
import {
  aguardarRedis,
  criarConexaoRedis,
  estaEncerrando,
  vigiarFila
} from "../../shared/infra/redis/conexaoRedis";
import { opcoesDoWorker, vigiarWorker } from "../../shared/infra/redis/workerBullMq";
import { LimparExpiradosService, linhaDeLogLimpeza } from "./LimparExpiradosService";

/** Nome da fila. ⚠️ Sem `:` — o BullMQ 6 rejeita dois-pontos. */
export const FILA_LIMPEZA = "core-limpeza";

/**
 * Id FIXO do agendamento repetível — o que torna o registro idempotente (cada restart substitui, em vez de somar),
 * como na reconciliação (0013).
 */
const AGENDAMENTO = "rodada-periodica";

/**
 * De quanto em quanto tempo (core/0037, D3). As linhas vivem horas (confirmação de cadastro, link de redefinição), então
 * uma vencida dura no máximo mais 6 h. Constante, não env.
 */
export const INTERVALO_LIMPEZA_MS = 6 * 60 * 60 * 1000;

const TENTATIVAS_POR_RODADA = 3;
const ESPERA_INICIAL_MS = 15_000;

/** Quanto o arranque espera o Redis responder antes de declarar "não subiu" e seguir. */
const ESPERA_NO_ARRANQUE_MS = 5_000;

/**
 * Sobe o job repetível da limpeza de vencidos (core/0037, #38, #44). Forma da reconciliação de assinaturas (0013): worker
 * só no `server.ts`, tudo em `try/catch` (a api sobe sem Redis), espera o `ready` com prazo no arranque e, sem Redis,
 * deixa o registro pendente para completar quando ele voltar.
 *
 * Diferente da reconciliação, a falta deste job não custa nada urgente: a limpeza oportunista segue a cada pedido, e as
 * linhas vencidas já são recusadas por todos os fluxos. Por isso os avisos aqui são de uma linha, e a rodada que falha
 * depois das tentativas só vai ao log.
 */
export async function iniciarWorkerLimpeza(container: DependencyContainer): Promise<Worker | null> {
  try {
    const connection = criarConexaoRedis("limpeza", { maxRetriesPerRequest: null });

    const worker = new Worker(
      FILA_LIMPEZA,
      async () => {
        console.log(linhaDeLogLimpeza(await container.resolve(LimparExpiradosService).execute()));
      },
      opcoesDoWorker({ connection, concurrency: 1 }) // core/0023: trava de 120 s
    );

    worker.on("failed", (job, err) => {
      const feitas = job?.attemptsMade ?? TENTATIVAS_POR_RODADA;
      const linha = `[limpeza] rodada falhou (tentativa ${feitas}/${TENTATIVAS_POR_RODADA}): ${err.message}`;
      if (feitas < TENTATIVAS_POR_RODADA) console.warn(linha);
      else console.error(linha);
    });
    vigiarWorker(worker, "limpeza");

    const fila = new Queue(FILA_LIMPEZA, { connection });
    vigiarFila(fila, "limpeza");

    const registro = fila.upsertJobScheduler(
      AGENDAMENTO,
      { every: INTERVALO_LIMPEZA_MS },
      {
        name: "rodada",
        opts: {
          attempts: TENTATIVAS_POR_RODADA,
          backoff: { type: "exponential", delay: ESPERA_INICIAL_MS },
          removeOnComplete: { count: 20 },
          removeOnFail: { count: 20 }
        }
      }
    );

    if (!(await aguardarRedis(connection, ESPERA_NO_ARRANQUE_MS))) {
      registro.then(
        () => console.log("[limpeza] ✅ Redis voltou — job repetível registrado."),
        (erro: Error) => {
          // core/0024: no desligamento sem Redis, o `disconnect()` rejeita o registro pendente — esperado, mudo.
          if (estaEncerrando()) return;
          console.error(`[limpeza] registro do job repetível falhou: ${erro.message}`);
        }
      );
      console.warn("[limpeza] ⚠️  Redis não respondeu no arranque — o job sobe sozinho quando ele voltar.");
      return null;
    }

    await registro;
    return worker;
  } catch (erro) {
    console.warn(`[limpeza] ⚠️  job de limpeza não subiu: ${(erro as Error).message}`);
    return null;
  }
}

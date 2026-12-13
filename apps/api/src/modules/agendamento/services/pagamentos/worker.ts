import { Queue, Worker } from "bullmq";
import type { DependencyContainer } from "tsyringe";
import { env } from "../../../../env";
import {
  aguardarRedis,
  criarConexaoRedis,
  estaEncerrando,
  vigiarFila
} from "../../../../shared/infra/redis/conexaoRedis";
import { opcoesDoWorker, vigiarWorker } from "../../../../shared/infra/redis/workerBullMq";
import { cobrancaConfigurada } from "../../../../shared/infra/stripe/StripeClient";
import { ReconciliarPagamentosService, linhaDeLogPagamentos } from "./ReconciliarPagamentosService";

/** Nome da fila. ⚠️ Sem `:` — o BullMQ 6 rejeita dois-pontos (0006). */
export const FILA_RECONCILIACAO_PAGAMENTOS = "agendamento-reconciliacao-pagamentos";

/** Id FIXO do agendamento repetível: um restart não soma um segundo agendamento (molde da 0013). */
const AGENDAMENTO = "rodada-periodica";

const ESPERA_NO_ARRANQUE_MS = 5_000;
const TENTATIVAS_POR_RODADA = 3;
const ESPERA_INICIAL_MS = 15_000;

/**
 * Sobe o job repetível dos pagamentos da reserva (agendamento/0029, plan T13), no molde exato do worker da
 * reconciliação de assinaturas (0013): só no `server.ts` (os testes não sobem Redis), só com o Stripe
 * configurado, tudo em `try/catch` (a api sobe sem Redis) e esperando o `ready` com prazo para o aviso de
 * "não subiu" sair de verdade.
 */
export async function iniciarWorkerPagamentos(container: DependencyContainer): Promise<Worker | null> {
  if (!cobrancaConfigurada()) return null;

  try {
    const connection = criarConexaoRedis("pagamentos", { maxRetriesPerRequest: null });

    const worker = new Worker(
      FILA_RECONCILIACAO_PAGAMENTOS,
      async () => {
        const resumo = await container.resolve(ReconciliarPagamentosService).execute();
        console.log(linhaDeLogPagamentos(resumo));
      },
      opcoesDoWorker({ connection, concurrency: 1 }) // core/0023: trava de 120 s
    );
    worker.on("failed", (_job, err) => {
      console.warn(`[pagamentos] rodada falhou: ${err.message}`);
    });
    vigiarWorker(worker, "pagamentos");

    const fila = new Queue(FILA_RECONCILIACAO_PAGAMENTOS, { connection });
    vigiarFila(fila, "pagamentos");

    const registro = fila.upsertJobScheduler(
      AGENDAMENTO,
      { every: env.PAGAMENTOS_RECONCILIACAO_MIN * 60 * 1000 },
      {
        name: "rodada",
        opts: {
          attempts: TENTATIVAS_POR_RODADA,
          backoff: { type: "exponential", delay: ESPERA_INICIAL_MS },
          removeOnComplete: { count: 50 },
          removeOnFail: { count: 50 }
        }
      }
    );

    if (!(await aguardarRedis(connection, ESPERA_NO_ARRANQUE_MS))) {
      registro.then(
        () => console.log("[pagamentos] ✅ Redis voltou — job repetível registrado."),
        (erro: Error) => {
          // core/0024: no desligamento sem Redis, o `disconnect()` rejeita o registro pendente — esperado, mudo.
          if (estaEncerrando()) return;
          console.error(`[pagamentos] registro do job repetível falhou: ${erro.message}`);
        }
      );
      avisarQueNaoSubiu("Redis não respondeu no arranque (ele sobe sozinho quando o Redis voltar)");
      return null;
    }

    await registro;
    return worker;
  } catch (erro) {
    avisarQueNaoSubiu((erro as Error).message);
    return null;
  }
}

function avisarQueNaoSubiu(motivo: string): void {
  console.warn(
    "\n[aurea-api] ⚠️  JOB DE PAGAMENTOS DA RESERVA NÃO SUBIU.\n" +
      `  Motivo: ${motivo}\n` +
      "  Sem ele, pagamento não avisado pelo webhook só confirma quando o cliente abrir a tela de\n" +
      "  retorno, e reembolsos pendentes não são retentados.\n"
  );
}

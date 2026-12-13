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
import { ESPERA_INICIAL_MS, TENTATIVAS_POR_RODADA, linhaDeFalha } from "./tentativas";
import { AlertarOperacaoService } from "../../../../shared/infra/alertas/AlertarOperacaoService";
import { cobrancaConfigurada } from "../../../../shared/infra/stripe/StripeClient";
import { ReconciliarAssinaturasService, linhaDeLog } from "../ReconciliarAssinaturasService";

/** Nome da fila. ⚠️ Sem `:` — o BullMQ 6 rejeita dois-pontos, como já documentado na 0006. */
export const FILA_RECONCILIACAO = "core-reconciliacao-assinaturas";

/**
 * Id FIXO do agendamento repetível.
 *
 * ⚠️ É o que torna o registro **idempotente**. Sem ele, cada restart da api (e cada réplica,
 * no dia em que houver duas) acrescentaria mais um agendamento com o mesmo horário, e a
 * reconciliação passaria a rodar N vezes por intervalo — multiplicando as chamadas ao Stripe
 * em silêncio. Com id fixo, `upsertJobScheduler` substitui o anterior em vez de somar.
 */
const AGENDAMENTO = "rodada-periodica";

/**
 * A partir de quantos erros numa rodada a SeabraTech é avisada (core/0035, D7). Um 429 isolado não é
 * notícia; três linhas falhando na mesma rodada é o Stripe fora, chave revogada ou algo do nosso lado.
 * Constante, não env: env só se o volume real pedir.
 */
export const ERROS_PARA_ALERTAR = 3;

/** Quanto o arranque espera o Redis responder antes de declarar "não subiu" e seguir. */
const ESPERA_NO_ARRANQUE_MS = 5_000;

/**
 * Sobe o job repetível da reconciliação (0013).
 *
 * Mesma forma da 0006 (worker só no `server.ts`, nunca em `createApp`), pelo mesmo motivo: os
 * testes não sobem worker nem tocam Redis.
 *
 * ⚠️ **Tudo em `try/catch`, e isso não é zelo genérico.** O fail-open do Redis nesta casa é do
 * CHAMADOR, não da fila: `BullMqFilaNotificacoes.enfileirar` **propaga** o erro, e quem engole
 * é cada gancho de negócio. Aqui não há gancho — é o arranque. Sem o `catch`, uma api subindo
 * sem Redis (que é um cenário suportado e documentado: "a api sobe sem Redis") morreria no
 * boot por causa de uma feature de cobrança.
 *
 * ⚠️ E quando o registro falha, a reconciliação **não existe** — em silêncio, que é exatamente
 * o defeito que esta spec veio consertar, um nível acima. Por isso o `catch` grita alto e
 * aponta a saída manual (`pnpm --filter @aurea/api reconciliar`), em vez de logar "erro" e
 * seguir.
 *
 * ⚠️ O `catch` sozinho não bastava: com `maxRetriesPerRequest: null` (exigência do Worker) o
 * `upsertJobScheduler` não FALHA sem Redis — fica na fila offline do ioredis esperando para
 * sempre, e o aviso nunca saía. Por isso o arranque espera o `ready` com prazo; estourado, avisa
 * e segue, deixando o registro pendente. Quando o Redis voltar ele completa sozinho (e diz).
 */
export async function iniciarWorkerReconciliacao(
  container: DependencyContainer
): Promise<Worker | null> {
  if (!cobrancaConfigurada()) {
    // Sem Stripe não há o que reconciliar. Não é degradação: é ambiente que não vende.
    return null;
  }

  try {
    const connection = criarConexaoRedis("reconciliacao", { maxRetriesPerRequest: null });

    const worker = new Worker(
      FILA_RECONCILIACAO,
      async () => {
        const resumo = await container.resolve(ReconciliarAssinaturasService).execute();
        console.log(linhaDeLog(resumo));

        /**
         * O alarme de silêncio mora AQUI, e não no arranque — o processo fica dias no ar, então
         * uma checagem no boot é avaliada uma vez e nunca mais. No incidente de 2026-09-24 a api
         * tinha subido em 18/08, quando ainda estava tudo bem; o aviso de boot teria sido
         * impresso naquele dia e ninguém teria sabido de nada nos 36 dias seguintes.
         */
        if (
          resumo.silencioDeWebhookDias !== null &&
          resumo.silencioDeWebhookDias >= env.WEBHOOK_SILENCIO_DIAS
        ) {
          console.warn(
            `\n[reconciliacao] ⚠️  NENHUM webhook do Stripe há ${resumo.silencioDeWebhookDias} ` +
              `dia(s).\n  Se isso não for esperado, confira o endpoint:\n` +
              `  pnpm --filter @aurea/api ressincronizar diagnostico\n`
          );
          // O log precisa de alguém olhando; o alerta não (core/0035, #73). Dedupe de 24 h.
          container.resolve(AlertarOperacaoService).execute({
            chave: "silencio",
            assunto: `Nenhum webhook do Stripe há ${resumo.silencioDeWebhookDias} dia(s)`,
            linhas: [
              "Se não for esperado, o endpoint pode ter sumido (o incidente de 2026-09-24). Confira:",
              "pnpm --filter @aurea/api ressincronizar diagnostico"
            ]
          });
        }

        if (resumo.erros >= ERROS_PARA_ALERTAR) {
          container.resolve(AlertarOperacaoService).execute({
            chave: "erros",
            assunto: `Reconciliação com ${resumo.erros} erro(s) numa rodada`,
            linhas: [linhaDeLog(resumo), "Os erros por estabelecimento estão no log ([reconciliacao] <slug>: …)."]
          });
        }
      },
      opcoesDoWorker({ connection, concurrency: 1 }) // core/0023: trava de 120 s
    );

    worker.on("failed", (job, err) => {
      const feitas = job?.attemptsMade ?? TENTATIVAS_POR_RODADA;
      const linha = linhaDeFalha(err, feitas, env.RECONCILIACAO_INTERVALO_MIN);
      if (feitas < TENTATIVAS_POR_RODADA) {
        console.warn(linha);
      } else {
        console.error(linha);
        // A rodada inteira caiu depois das tentativas: ninguém conferiu assinatura nenhuma (core/0035).
        container.resolve(AlertarOperacaoService).execute({
          chave: "erros",
          assunto: "Rodada da reconciliação falhou depois de todas as tentativas",
          linhas: [linha]
        });
      }
    });
    vigiarWorker(worker, "reconciliacao");

    const fila = new Queue(FILA_RECONCILIACAO, { connection });
    vigiarFila(fila, "reconciliacao");

    const registro = fila.upsertJobScheduler(
      AGENDAMENTO,
      { every: env.RECONCILIACAO_INTERVALO_MIN * 60 * 1000 },
      {
        name: "rodada",
        opts: {
          // Causa passageira (ex.: Postgres ainda subindo) não perde a rodada: 15s, 30s, 60s.
          attempts: TENTATIVAS_POR_RODADA,
          backoff: { type: "exponential", delay: ESPERA_INICIAL_MS },
          removeOnComplete: { count: 50 },
          removeOnFail: { count: 50 }
        }
      }
    );

    if (!(await aguardarRedis(connection, ESPERA_NO_ARRANQUE_MS))) {
      registro.then(
        () => console.log("[reconciliacao] ✅ Redis voltou — job repetível registrado."),
        (erro: Error) => {
          // core/0024: no desligamento sem Redis, o `disconnect()` rejeita o registro pendente — esperado, mudo.
          if (estaEncerrando()) return;
          console.error(`[reconciliacao] registro do job repetível falhou: ${erro.message}`);
        }
      );
      avisarQueNaoSubiu(
        "Redis não respondeu no arranque (ela sobe sozinha quando ele voltar)"
      );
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
    "\n[aurea-api] ⚠️  RECONCILIAÇÃO DE ASSINATURAS NÃO SUBIU.\n" +
      `  Motivo: ${motivo}\n` +
      "  Sem ela, um webhook perdido do Stripe NÃO é corrigido sozinho — e o teto do\n" +
      "  período pago corta o acesso de quem está pagando, em silêncio.\n" +
      "  Enquanto não houver Redis, rode à mão:\n" +
      "    pnpm --filter @aurea/api reconciliar\n"
  );
}

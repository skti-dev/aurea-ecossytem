import "dotenv/config";
import "reflect-metadata";
import { container } from "../src/container";
import { prisma } from "../src/shared/infra/prisma/client";
import { cobrancaConfigurada } from "../src/shared/infra/stripe/StripeClient";
import {
  ReconciliarAssinaturasService,
  linhaDeLog
} from "../src/core/subscriptions/services/ReconciliarAssinaturasService";

/**
 * Uma rodada de reconciliação, FORA do processo da api (0013).
 *
 * ## Por que existe, se o worker já roda sozinho
 *
 * Porque o worker depende do Redis, e "a api sobe sem Redis" é um cenário suportado desta
 * casa. Onde não há Redis, a reconciliação simplesmente não existe — e não existir em silêncio
 * é o defeito que esta spec veio consertar. Este script é a saída manual: a mesma varredura,
 * o mesmo serviço, as mesmas guardas (cooldown, teto, rodízio, freio de plataforma), sem
 * precisar de fila.
 *
 * Também é o ponto de entrada natural para um cron externo, no dia em que houver pipeline.
 *
 * ⚠️ NÃO escreve em `Subscription` diretamente — delega ao serviço. Isso é afirmado por gate
 * (`subscriptionWriters.gate.spec.ts`), e é a diferença entre uma ferramenta de operação e um
 * `UPDATE` à mão com outro nome.
 *
 * Uso:
 *   pnpm --filter @aurea/api reconciliar
 */
async function main() {
  if (!cobrancaConfigurada()) {
    console.log("\nCobrança não configurada (sem STRIPE_SECRET_KEY) — nada a reconciliar.\n");
    return;
  }

  const resumo = await container.resolve(ReconciliarAssinaturasService).execute();

  console.log("");
  console.log(linhaDeLog(resumo));
  console.log("");

  if (resumo.silencioDeWebhookDias !== null && resumo.silencioDeWebhookDias >= 3) {
    console.warn(
      `⚠️  Nenhum webhook do Stripe há ${resumo.silencioDeWebhookDias} dia(s).\n` +
        "   Confira o endpoint: pnpm --filter @aurea/api ressincronizar diagnostico\n"
    );
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());

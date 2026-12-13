import { Router } from "express";
import type Stripe from "stripe";
import { env } from "../../env";
import { container } from "../../container";
import { AppError } from "../../shared/errors/AppError";
import { prisma } from "../../shared/infra/prisma/client";
import { verificarEventoStripe } from "../../shared/infra/stripe/verificarEventoStripe";
import { rateLimitWebhookConnect } from "./http/rateLimitWebhookConnect";
import { ProcessarEventoConnectService } from "./services/ProcessarEventoConnectService";

/**
 * SUPERFÍCIE PÚBLICA e anônima do webhook CONNECT (core/0020) — eventos das contas de recebimento.
 * Endpoint SEPARADO do Billing (`/webhooks/stripe`): no Stripe ele é cadastrado como "Events on
 * Connected accounts" e tem segredo PRÓPRIO.
 *
 * INVARIANTES:
 * 1) Isolamento — o tenant sai do NOSSO banco pelo `event.account`, só depois da assinatura
 *    (`ProcessarEventoConnectService`). A conta é relida no Stripe; o corpo não vira escrita.
 * 2) Entitlement — não se aplica: não serve recurso de módulo. Montado fora de `/modules/*`.
 * 3) Endurecimento — as mesmas camadas do webhook da 0005, em ordem:
 *    a) rate-limit por IP (instância própria);
 *    b) teto de corpo (`limit: "1mb"`, no `express.raw` do `app.ts`);
 *    c) ⚠️ ASSINATURA com `STRIPE_CONNECT_WEBHOOK_SECRET` antes de QUALQUER banco. O segredo do
 *       Billing não valida evento daqui (teste afirmando);
 *    d) sem o segredo ⇒ 503 `RECEBIMENTOS_INDISPONIVEL`. Nunca aceitar sem verificar;
 *    e) idempotência pela PK de um ledger PRÓPRIO (`stripe_connect_eventos`) — não o da 0005, cuja
 *       última linha é o sinal de saúde do Billing (0013);
 *    f) resposta SEMPRE `{ recebido: true }`;
 *    g) payload NÃO persistido.
 */
const stripeConnectWebhookRoutes = Router();

function verificarAssinatura(corpo: unknown, header: string | undefined): Stripe.Event {
  if (!env.STRIPE_CONNECT_WEBHOOK_SECRET) {
    throw new AppError(
      "O recebimento online não está disponível no momento.",
      503,
      "RECEBIMENTOS_INDISPONIVEL"
    );
  }
  return verificarEventoStripe(corpo, header, env.STRIPE_CONNECT_WEBHOOK_SECRET);
}

/** Violação de unicidade pelo CÓDIGO — ver o porquê no webhook da 0005. */
function ehViolacaoDeUnicidade(erro: unknown): boolean {
  return (erro as { code?: unknown } | null)?.code === "P2002";
}

/** `true` = primeira vez: pode processar. A unicidade é da PK, não de um "consulta e escreve". */
async function reivindicar(evento: Stripe.Event): Promise<boolean> {
  try {
    await prisma.stripeConnectEvento.create({
      data: {
        id: evento.id,
        tipo: evento.type,
        stripeContaId: evento.account ?? null,
        resultado: "recebido"
      }
    });
    return true;
  } catch (erro) {
    if (ehViolacaoDeUnicidade(erro)) {
      return false;
    }
    throw erro;
  }
}

stripeConnectWebhookRoutes.post(
  "/",
  rateLimitWebhookConnect,
  async function webhookStripeConnect(req, res) {
    const evento = verificarAssinatura(req.body, req.header("stripe-signature"));

    if (!(await reivindicar(evento))) {
      res.json({ recebido: true });
      return;
    }

    let desfecho;
    try {
      desfecho = await container.resolve(ProcessarEventoConnectService).execute(evento);
    } catch (erro) {
      /**
       * ⚠️ DEVOLVE a reivindicação antes de propagar — inclusive no TIMEOUT da releitura (4 s por
       * chamada, plan T4.1). Sem isto, a linha ficaria gravada com o evento não aplicado, e a
       * reentrega do Stripe concluiria "já processei". A idempotência vale para o que DEU CERTO.
       */
      await prisma.stripeConnectEvento.delete({ where: { id: evento.id } }).catch(() => undefined);
      throw erro;
    }

    await prisma.stripeConnectEvento.update({
      where: { id: evento.id },
      data: { resultado: desfecho.resultado, tenantId: desfecho.tenantId }
    });

    res.json({ recebido: true });
  }
);

export { stripeConnectWebhookRoutes };

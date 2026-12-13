import { Router } from "express";
import type Stripe from "stripe";
import { env } from "../../env";
import { AppError } from "../../shared/errors/AppError";
import { prisma } from "../../shared/infra/prisma/client";
import { verificarEventoStripe } from "../../shared/infra/stripe/verificarEventoStripe";
import { container } from "../../container";
import { rateLimitWebhook } from "./http/rateLimitWebhook";
import { ProcessarEventoStripeService } from "./services/ProcessarEventoStripeService";

/**
 * SUPERFÍCIE PÚBLICA e anônima do webhook do Stripe (0005) — o ponto mais sensível da feature:
 * uma rota que ninguém autentica e que MUDA ESTADO DE COBRANÇA.
 *
 * INVARIANTES:
 * 1) Isolamento — o tenant é resolvido no NOSSO banco por `stripeCustomerId`
 *    (`ProcessarEventoStripeService.resolverAlvo`). Nada que o corpo do request afirme ser
 *    nosso vira escopo de escrita; o `metadata.tenantId` é só conferência cruzada.
 * 2) Entitlement — não se aplica: esta rota não SERVE recurso de módulo, ela ESCREVE o
 *    entitlement. Montada fora de `/modules/*`, ao lado de `/onboarding`.
 * 3) Endurecimento — as camadas, em ordem:
 *    a) rate-limit por IP;
 *    b) teto de corpo (`limit: "1mb"`, no `express.raw` do `app.ts`);
 *    c) ⚠️ ASSINATURA CRIPTOGRÁFICA antes de QUALQUER acesso ao banco — é a autenticação real
 *       desta superfície. HMAC + tolerância de timestamp (replay de corpo antigo é recusado);
 *    d) sem `STRIPE_WEBHOOK_SECRET` ⇒ 503. Nunca aceitar sem verificar;
 *    e) idempotência pela PK do ledger (`event.id`) — a reentrega do Stripe é garantida;
 *    f) exposição mínima: a resposta é SEMPRE `{ recebido: true }`. Não distingue customer
 *       desconhecido de evento aplicado, não devolve estado, não confirma se um tenant
 *       existe. Um anônimo não extrai informação nem por diferença de resposta.
 *    g) o payload NÃO é persistido: nada de dado de cartão ou de cliente entra no banco.
 */
const stripeWebhookRoutes = Router();

/**
 * Verifica a assinatura e devolve o evento.
 *
 * O 503 é DESTA rota (código `COBRANCA_INDISPONIVEL`); a verificação em si — com o colapso de todo
 * defeito no mesmo 400 — é do helper compartilhado com o webhook Connect (core/0020). Ver o
 * docstring de `verificarEventoStripe` para o porquê de o segredo lá ser obrigatório.
 */
function verificarAssinatura(corpo: unknown, header: string | undefined): Stripe.Event {
  if (!env.STRIPE_WEBHOOK_SECRET) {
    throw new AppError(
      "A cobrança online não está disponível no momento.",
      503,
      "COBRANCA_INDISPONIVEL"
    );
  }

  return verificarEventoStripe(corpo, header, env.STRIPE_WEBHOOK_SECRET);
}

/**
 * Reivindica o evento no ledger. `true` = é a primeira vez e pode processar.
 *
 * A unicidade é da PK, não de um "consulta e depois escreve": a reentrega do Stripe é
 * garantida acontecer, e duas entregas simultâneas não podem ambas concluir que o registro
 * não existe.
 */
async function reivindicar(evento: Stripe.Event): Promise<boolean> {
  try {
    await prisma.stripeWebhookEvent.create({
      data: { id: evento.id, tipo: evento.type, resultado: "recebido" }
    });
    return true;
  } catch (erro) {
    if (ehViolacaoDeUnicidade(erro)) {
      return false;
    }
    throw erro;
  }
}

/**
 * Violação de unicidade do Prisma (P2002)?
 *
 * Conferido pelo CÓDIGO, e não por `instanceof PrismaClientKnownRequestError`, de propósito:
 * `instanceof` depende de a instância do erro vir da mesma cópia do módulo `@prisma/client`
 * que este arquivo importou. Num monorepo com pnpm isso costuma valer, mas quando não vale
 * falha em silêncio — e aqui a consequência seria feia: a reentrega do Stripe deixaria de ser
 * reconhecida como duplicata, viraria 500, e o Stripe reentregaria de novo em laço. Um
 * `code === "P2002"` não tem essa dependência.
 */
function ehViolacaoDeUnicidade(erro: unknown): boolean {
  return (
    typeof erro === "object" &&
    erro !== null &&
    (erro as { code?: unknown }).code === "P2002"
  );
}

stripeWebhookRoutes.post("/", rateLimitWebhook, async function webhookStripe(req, res) {
  const evento = verificarAssinatura(req.body, req.header("stripe-signature"));

  /**
   * ⚠️ Evento de CONTA CONECTADA não é do Billing (core/0020, spec 16b).
   *
   * No dev, `stripe listen --forward-connect-to` assina os dois fluxos com o MESMO segredo, e um
   * evento Connect chega aqui com assinatura válida. Hoje ele daria `sem_tenant` (o `cus_…` de uma
   * conta conectada não é nosso), mas na 18b vão existir `checkout.session.completed` de conta
   * conectada — e esse evento NÃO pode ser lido como pagamento de assinatura.
   *
   * Descartado ANTES de reivindicar: não grava linha em `stripe_webhook_events`, cuja última linha
   * é o sinal de saúde do Billing (0013). É a regra espelhada do webhook Connect, que descarta
   * evento SEM `account`.
   */
  if (evento.account) {
    console.warn(
      `[webhook-billing] evento de conta conectada ignorado (${evento.type}, ${evento.id}).`
    );
    res.json({ recebido: true });
    return;
  }

  if (!(await reivindicar(evento))) {
    // Já processado. Responder 200 é o que faz o Stripe parar de reentregar.
    res.json({ recebido: true });
    return;
  }

  let desfecho;
  try {
    desfecho = await container.resolve(ProcessarEventoStripeService).execute(evento);
  } catch (erro) {
    /**
     * ⚠️ DEVOLVE a reivindicação antes de propagar.
     *
     * Sem isto, uma falha transitória no meio do processamento (banco fora do ar por um
     * instante, por exemplo) deixaria a linha do ledger gravada com o evento NÃO aplicado: a
     * reentrega do Stripe encontraria a linha, concluiria "já processei" e responderia 200.
     * O evento seria engolido para sempre — e se ele fosse o `checkout.session.completed`, o
     * lojista teria pagado sem nunca ser liberado. A idempotência precisa valer para o que
     * DEU CERTO, não para o que foi só tentado.
     */
    await prisma.stripeWebhookEvent
      .delete({ where: { id: evento.id } })
      .catch(() => undefined);
    throw erro;
  }

  await prisma.stripeWebhookEvent.update({
    where: { id: evento.id },
    data: { resultado: desfecho.resultado, tenantId: desfecho.tenantId }
  });

  // Sempre o mesmo corpo, qualquer que tenha sido o desfecho (exposição mínima).
  res.json({ recebido: true });
});

export { stripeWebhookRoutes };

import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import {
  CAMINHO_DO_RETORNO_PORTAL,
  MARCA_RETORNO_PORTAL,
  type FluxoPortal,
  type ModuleKey,
  type RetornoPortal,
  type SessaoCobranca
} from "@aurea/contracts";
import { env } from "../../../env";
import { AppError } from "../../../shared/errors/AppError";
import { obterStripe } from "../../../shared/infra/stripe/StripeClient";
import {
  erroDeFluxoDoPortalIndisponivel,
  mensagemStripe
} from "../../../shared/infra/stripe/errosStripe";

/**
 * Abre o Customer Portal do Stripe (0005): trocar cartão, ver faturas, cancelar.
 *
 * A razão de o portal existir em vez de telas nossas: nenhum dado de cartão passa pela nossa
 * origem, e não construímos (nem mantemos) UI de cobrança.
 *
 * core/0039: com `fluxo: "trocar_plano"`, abre DIRETO na troca de plano
 * (`flow_data.subscription_update`) — o "Mudar para o Premium" do recurso travado. Se a
 * configuração do portal não tem a troca de plano ligada, o Stripe recusa o fluxo e caímos no
 * portal comum (com aviso no log), em vez de deixar o lojista num erro. Só ESSE erro: qualquer
 * outro sobe como antes.
 *
 * INVARIANTE 1: o customer sai do `Tenant` e a assinatura da `Subscription`, os dois do tenant
 * resolvido pelo usuário autenticado; o `moduleKey` é a constante da rota. O corpo só escolhe o
 * fluxo. Não há caminho para abrir o portal (ou a troca de plano) de outro estabelecimento.
 */
@injectable()
export class CriarPortalSessionService {
  constructor(@inject("PrismaClient") private readonly prisma: PrismaClient) {}

  async execute({
    tenantId,
    moduleKey,
    fluxo,
    retorno = "assinatura"
  }: {
    tenantId: string;
    moduleKey: ModuleKey;
    fluxo?: FluxoPortal;
    /** agendamento/0044: a tela do painel para onde o Stripe devolve. Lista fechada — nunca URL do cliente. */
    retorno?: RetornoPortal;
  }): Promise<SessaoCobranca> {
    const stripe = obterStripe();

    const tenant = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { stripeCustomerId: true }
    });

    if (!tenant?.stripeCustomerId) {
      // Nunca passou pelo checkout: não existe cobrança para gerenciar. O painel só oferece o
      // botão quando `podeGerenciarCobranca`, então isto é a rede, não o caminho normal.
      throw new AppError("Ainda não há uma assinatura para gerenciar.", 409, "SEM_COBRANCA");
    }

    const customer = tenant.stripeCustomerId;
    // A tela de origem (lista fechada do contrato), com a marca para o painel reler a assinatura na volta.
    const returnUrl = `${env.APP_PAINEL_URL}${CAMINHO_DO_RETORNO_PORTAL[retorno]}?${MARCA_RETORNO_PORTAL}`;

    if (fluxo === "trocar_plano") {
      const sub = await this.prisma.subscription.findUnique({
        where: { tenantId_moduleKey: { tenantId, moduleKey } },
        select: { stripeSubscriptionId: true }
      });

      // Sem assinatura no Stripe não há o que trocar: o portal comum ainda serve (faturas).
      if (sub?.stripeSubscriptionId) {
        try {
          const sessao = await stripe.billingPortal.sessions.create({
            customer,
            return_url: returnUrl,
            flow_data: {
              type: "subscription_update",
              subscription_update: { subscription: sub.stripeSubscriptionId },
              after_completion: { type: "redirect", redirect: { return_url: returnUrl } }
            }
          });
          return { url: sessao.url };
        } catch (erro) {
          if (!erroDeFluxoDoPortalIndisponivel(erro)) {
            throw erro;
          }
          console.warn(
            `[portal] troca de plano indisponível no portal do Stripe; abrindo o portal comum (${mensagemStripe(erro)})`
          );
        }
      }
    }

    const sessao = await stripe.billingPortal.sessions.create({
      customer,
      return_url: returnUrl
    });

    return { url: sessao.url };
  }
}

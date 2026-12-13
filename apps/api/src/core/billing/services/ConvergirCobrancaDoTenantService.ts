import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import type Stripe from "stripe";
import type { ResultadoCobrancaSuspensao } from "@aurea/contracts";
import {
  carimboDaResposta,
  cobrancaConfigurada,
  idDoCustomer,
  obterStripe
} from "../../../shared/infra/stripe/StripeClient";
import { AplicarAssinaturaStripeService } from "./AplicarAssinaturaStripeService";

/** O módulo da v1, como na reconciliação. Quando houver o 2º, a convergência percorre todos. */
const MODULO = "agendamento";

/**
 * Prazo de CADA chamada ao Stripe (C7 do critique). O padrão do SDK é 80 s, e a alavanca do admin espera
 * esta resposta: um Stripe lento seguraria a tela por mais de um minuto. Estourou ⇒ lança, e a alavanca
 * responde `pendente` (a rodada da reconciliação tenta de novo).
 */
const PRAZO_STRIPE_MS = 10_000;

/** Status do Stripe em que existe cobrança para pausar. `incomplete` é checkout abandonado; o resto, morta. */
const COBRAVEIS: ReadonlySet<Stripe.Subscription.Status> = new Set(["active", "trialing", "past_due"]);

/**
 * Faz a pausa da cobrança no Stripe concordar com o `Tenant.status` (core/0035, D2/D3).
 *
 * ## Quem é dono do quê
 *
 * `Tenant.status` é nosso (a alavanca do admin). `pause_collection` no Stripe é DERIVADO dele: suspenso ⇒
 * pausada, ativo ⇒ não pausada. A `Subscription` continua espelho: este serviço não a escreve — pede ao
 * Stripe e aplica o objeto devolvido pelo caminho único (`AplicarAssinaturaStripeService`), o mesmo do
 * webhook e da ressincronização. Por isso não há colisão com a 0005: nada local é sobrescrito pelo webhook.
 *
 * ## Por que "convergir" e não "pausar"
 *
 * A chamada ao Stripe mora fora da transação da alavanca e pode falhar depois do commit. Em vez de uma
 * chamada e torcer, o serviço sempre compara o estado DESEJADO com o estado LIDO no Stripe e só escreve a
 * diferença. Roda na alavanca (logo depois do commit, inclusive no `semEfeito`) e na rodada da
 * reconciliação (que conserta a falha da alavanca e a corrida suspender→reativar, R-2).
 *
 * ## Reativar no meio do ciclo (E1 do guard)
 *
 * Com `behavior: "void"`, a fatura do ciclo que começa durante a suspensão é ANULADA, e o período avança
 * mesmo assim. Tirar só a pausa daria ao lojista o resto daquele ciclo de graça. Por isso, ao retomar com a
 * última fatura `void`, a mesma chamada reinicia o ciclo agora (`billing_cycle_anchor: "now"`, sem
 * proração): o período suspenso não é cobrado e o período ativo nunca fica de graça. Com a última fatura
 * paga (suspensão e reativação dentro de um ciclo pago), só a pausa sai.
 *
 * ## Invariante 1
 *
 * O tenant vem de quem chama (o id do path de uma rota do admin já listada, ou a varredura de sistema). A
 * assinatura é lida pelo `sub_…` da NOSSA linha, e o dono é conferido — `customer` não-nulo e igual ao
 * `Tenant.stripeCustomerId`, e `metadata.tenantId` (quando houver) igual ao tenant (I4) — ANTES de qualquer
 * escrita no Stripe. Divergiu ⇒ lança, sem escrever: recusar, nunca "corrigir", como `resolverAlvo`.
 *
 * Lança também em falha do Stripe. Quem chama decide: a alavanca traduz para `pendente`; a rodada conta e
 * alerta a SeabraTech.
 */
@injectable()
export class ConvergirCobrancaDoTenantService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject(AplicarAssinaturaStripeService)
    private readonly aplicador: AplicarAssinaturaStripeService
  ) {}

  async execute(tenantId: string): Promise<ResultadoCobrancaSuspensao> {
    if (!cobrancaConfigurada()) {
      return "sem_cobranca";
    }

    const tenant = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { status: true, stripeCustomerId: true }
    });
    const linha = await this.prisma.subscription.findUnique({
      where: { tenantId_moduleKey: { tenantId, moduleKey: MODULO } },
      select: { stripeSubscriptionId: true }
    });

    // Sem customer, nada a perguntar — e perguntar seria o furo do passo 0 da `Ressincronizar…`.
    if (!tenant || !tenant.stripeCustomerId || !linha?.stripeSubscriptionId) {
      return "sem_cobranca";
    }

    const enviadoEm = Date.now();
    const atual = await obterStripe().subscriptions.retrieve(
      linha.stripeSubscriptionId,
      { expand: ["latest_invoice"] },
      { timeout: PRAZO_STRIPE_MS }
    );

    // ⚠️ Não-nulidade explícita: `null === null` aprovaria justamente o par que a guarda recusa.
    const dono = idDoCustomer(atual.customer);
    if (dono === null || dono !== tenant.stripeCustomerId) {
      throw new Error("customer_divergente");
    }
    const declarado = atual.metadata?.tenantId;
    if (declarado && declarado !== tenantId) {
      throw new Error("tenant_divergente");
    }

    if (!COBRAVEIS.has(atual.status)) {
      // Morta ou `incomplete`: nada a pausar. Aplica mesmo assim (C3) — se o espelho ainda dizia `ativa`,
      // ele passa a dizer a verdade e a linha sai da seleção da varredura, em vez de voltar toda rodada.
      await this.aplicar(tenantId, atual, enviadoEm);
      return "sem_cobranca";
    }

    const quer = tenant.status === "suspenso";
    const esta = atual.pause_collection != null;

    if (quer === esta) {
      // Já convergida no Stripe; o espelho pode ter perdido o webhook — aplica para ele concordar.
      await this.aplicar(tenantId, atual, enviadoEm);
      return "inalterada";
    }

    const params: Stripe.SubscriptionUpdateParams = quer
      ? { pause_collection: { behavior: "void" } }
      : {
          pause_collection: "",
          ...(cicloAnulado(atual) ? { billing_cycle_anchor: "now", proration_behavior: "none" } : {})
        };

    const enviadoUpdateEm = Date.now();
    const nova = await obterStripe().subscriptions.update(atual.id, params, {
      timeout: PRAZO_STRIPE_MS
    });
    await this.aplicar(tenantId, nova, enviadoUpdateEm);

    return quer ? "pausada" : "retomada";
  }

  /**
   * Aplica pelo caminho único. Relê o `sincronizadoEm` AQUI, logo antes (C2): lido no começo, ele ficaria
   * velho depois de duas idas ao Stripe, e um webhook aplicado no meio seria comparado contra o valor errado.
   */
  private async aplicar(tenantId: string, assinatura: Stripe.Subscription, enviadoEm: number) {
    const linha = await this.prisma.subscription.findUnique({
      where: { tenantId_moduleKey: { tenantId, moduleKey: MODULO } },
      select: { sincronizadoEm: true }
    });
    if (!linha) {
      return;
    }

    const resultado = await this.aplicador.execute({
      tenantId,
      moduleKey: MODULO,
      linha,
      assinatura,
      carimbo: carimboDaResposta(
        assinatura as unknown as { lastResponse?: { headers?: Record<string, string> } },
        enviadoEm
      )
    });

    if (resultado !== "aplicado") {
      // `fora_de_ordem` é benigno (um webhook mais novo já chegou); `sub_de_outra_linha` pede gente, e a
      // rodada da reconciliação é quem alerta. Aqui só não pode passar calado.
      console.warn(`[cobranca:convergencia] tenant=${tenantId} aplicacao=${resultado}`);
    }
  }
}

/**
 * A última fatura da assinatura foi ANULADA pela pausa? — o sinal de que o ciclo corrente não foi pago (E1).
 *
 * Só em `active`/`past_due`: em `trialing` não há ciclo cobrado a reiniciar, e mexer na âncora encerraria o
 * trial do Stripe antes da hora.
 */
function cicloAnulado(assinatura: Stripe.Subscription): boolean {
  if (assinatura.status !== "active" && assinatura.status !== "past_due") {
    return false;
  }
  const fatura = assinatura.latest_invoice;
  return typeof fatura === "object" && fatura !== null && fatura.status === "void";
}

import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import type { EstadoAssinatura, ModuleKey, PlanoKey, SessaoCobranca } from "@aurea/contracts";
import { env } from "../../../env";
import { AppError } from "../../../shared/errors/AppError";
import { obterStripe, STATUS_VIVOS } from "../../../shared/infra/stripe/StripeClient";
import { EntitlementsService } from "./EntitlementsService";
import { PlanosService } from "./PlanosService";

interface Entrada {
  tenantId: string;
  moduleKey: ModuleKey;
  /**
   * Plano escolhido pelo lojista. É a ÚNICA entrada de cliente aceita nesta rota, e ela é
   * validada duas vezes: pelo enum (`CheckoutInput`, no router) e contra o CATÁLOGO aqui —
   * precisa existir, estar ativa no módulo e ter preço. Enum sozinho não bastaria: ele diria
   * que "premium" é uma palavra válida, não que este módulo vende premium.
   */
  planoKey: PlanoKey;
  /** Usuário logado. O e-mail dele preenche o checkout e nomeia o customer no dashboard. */
  userId: string;
}


/**
 * O Stripe recusa `subscription_data.trial_end` a menos de 48 h no Checkout; 1 h de folga para o relógio
 * e a viagem até o lojista clicar (core/0036).
 */
const MINIMO_TRIAL_STRIPE_MS = 49 * 60 * 60 * 1000;

/**
 * Até quando o Stripe NÃO cobra, para quem assina durante o teste (core/0036, D1, #35) — em segundos unix,
 * ou `null` para cobrar na hora.
 *
 * Sem isto, assinar no dia 3 do teste começava a cobrar no dia 3 e jogava fora 11 dias: o produto punia
 * exatamente quem decidiu cedo. Com isto, o checkout coleta o cartão e a primeira fatura sai no fim do
 * NOSSO teste (`trialEndsAt`, da linha do tenant — nunca do corpo da requisição).
 *
 * - Só com `em_teste`. Em `em_graca`/`vencida`/`encerrada` o teste já acabou: cobra na hora, como antes. O
 *   `em_teste` sem prazo (fail-open de `trialEndsAt` nulo) também cobra na hora (A10).
 * - Nas últimas 49 h, o mínimo do Stripe vence: o teste estende até `agora + 49 h` (R-1, até ~2 dias a mais
 *   para quem assinou — benefício, não brecha, porque exige cartão e assinatura).
 *
 * ⚠️ R-4 (aceito pelo Augusto): se a primeira cobrança falhar, a assinatura fica `past_due` (= `ativa`) e o
 * acesso segue até o Stripe desistir — mitigado pela regra da conta "cancelar quando todas as retentativas
 * falharem".
 */
export function fimDoTesteNoCheckout(
  situacao: { estado: EstadoAssinatura; trialEndsAt: Date | null },
  agora: Date
): number | null {
  if (situacao.estado !== "em_teste" || !situacao.trialEndsAt) {
    return null;
  }
  const minimo = agora.getTime() + MINIMO_TRIAL_STRIPE_MS;
  return Math.floor(Math.max(situacao.trialEndsAt.getTime(), minimo) / 1000);
}

/**
 * Cria a Checkout Session hospedada do Stripe (0005) e devolve a URL.
 *
 * INVARIANTE 1: o `tenantId` vem de `req.tenant`, resolvido do usuário autenticado. O
 * `moduleKey` vem do ROUTER (constante do servidor), nunca do corpo do request — validar só
 * pelo enum não bastaria no dia em que houver o 2º módulo: um tenant poderia pedir checkout de
 * um módulo e gravar assinatura em outro.
 *
 * INVARIANTE 2: esta rota é a 3ª exceção deliberada ao `ensureEntitlement`, justificada no
 * router. O outro lado da justificativa vale registrar aqui: ela não SERVE recurso de módulo
 * nenhum — devolve uma URL do Stripe.
 */
@injectable()
export class CriarCheckoutSessionService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject(EntitlementsService) private readonly entitlements: EntitlementsService,
    @inject(PlanosService) private readonly planos: PlanosService
  ) {}

  async execute({ tenantId, moduleKey, planoKey, userId }: Entrada): Promise<SessaoCobranca> {
    const stripe = obterStripe();

    const situacao = await this.entitlements.situacao(tenantId, moduleKey);
    if (!situacao) {
      throw new AppError(
        "Este estabelecimento não tem assinatura deste módulo.",
        404,
        "ASSINATURA_NOT_FOUND"
      );
    }

    // O painel já esconde o botão quando está em dia; a rota não confia no front.
    if (situacao.estado === "ativa") {
      throw new AppError("Sua assinatura já está ativa.", 409, "JA_ASSINADO");
    }

    // Valida o plano contra o CATÁLOGO — não contra o enum, que já passou no router. Um plano
    // desativado, ou sem preço configurado, não é vendável mesmo sendo uma chave conhecida.
    const plano = await this.planos.resolvido(moduleKey, planoKey);
    if (!plano) {
      throw new AppError(
        "Este plano não está disponível no momento.",
        503,
        "COBRANCA_INDISPONIVEL"
      );
    }

    const tenant = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { nome: true, slug: true, stripeCustomerId: true }
    });
    if (!tenant) {
      throw new AppError("Estabelecimento não encontrado.", 404, "TENANT_NOT_FOUND");
    }

    const customerId = tenant.stripeCustomerId
      ? await this.reusarCustomer(stripe, tenant.stripeCustomerId)
      : await this.criarCustomer(stripe, {
          tenantId,
          userId,
          nome: tenant.nome,
          slug: tenant.slug
        });

    const fimDoTeste = fimDoTesteNoCheckout(situacao, new Date());

    const sessao = await stripe.checkout.sessions.create({
      mode: "subscription",
      // Explícito (E1c do guard da core/0036): com trial, o cartão é a ÚNICA prova de que a primeira
      // fatura tem com o que ser paga. Se o padrão do Stripe mudasse para `if_required`, o trial nasceria
      // sem forma de pagamento.
      payment_method_collection: "always",
      customer: customerId,
      line_items: [{ price: plano.stripePriceId, quantity: 1 }],
      client_reference_id: tenantId,
      // Viaja de volta no webhook como CONFERÊNCIA CRUZADA — nunca como fonte do tenant.
      // Quem resolve o tenant lá é o `stripeCustomerId` no NOSSO banco.
      //
      // ⚠️ O PLANO de propósito NÃO viaja aqui como fonte: o webhook o deriva do `price_…` que
      // vier no evento. Se ficasse no metadata, uma troca de plano feita no portal do Stripe
      // manteria o metadata da compra original — o lojista pagaria premium e continuaríamos
      // achando que ele é básico.
      subscription_data: {
        metadata: { tenantId, moduleKey },
        // core/0036: assinar no teste não joga fora os dias que faltam.
        ...(fimDoTeste ? { trial_end: fimDoTeste } : {})
      },
      success_url: `${env.APP_PAINEL_URL}/assinatura?checkout=sucesso`,
      cancel_url: `${env.APP_PAINEL_URL}/assinatura?checkout=cancelado`,
      locale: "pt-BR"
    });

    if (!sessao.url) {
      throw new AppError(
        "Não foi possível iniciar a cobrança. Tente novamente em instantes.",
        502,
        "COBRANCA_INDISPONIVEL"
      );
    }

    return { url: sessao.url };
  }

  /**
   * Customer que já existe. Antes de devolvê-lo, uma guarda contra COBRANÇA DUPLICADA
   * (ajuste A2 do `critique.md`).
   *
   * O 409 por `estado === "ativa"` fecha o caso sequencial, mas não o concorrente: dois
   * cliques em duas abas, duas sessions criadas antes de qualquer webhook chegar, e o cliente
   * termina com DUAS assinaturas no Stripe — debitado duas vezes, enquanto nós guardamos só a
   * última. Perguntar ao Stripe antes de criar a sessão fecha quase toda a janela por uma
   * chamada de API. Não fura invariante nenhuma; é pior que isso, é dinheiro do cliente.
   */
  private async reusarCustomer(
    stripe: ReturnType<typeof obterStripe>,
    customerId: string
  ): Promise<string> {
    const assinaturas = await stripe.subscriptions.list({
      customer: customerId,
      status: "all",
      limit: 100
    });

    if (assinaturas.data.some((a) => STATUS_VIVOS.includes(a.status))) {
      throw new AppError(
        "Já existe uma assinatura em andamento. Use “Gerenciar assinatura” para alterá-la.",
        409,
        "JA_ASSINADO"
      );
    }

    return customerId;
  }

  /**
   * Primeiro checkout do tenant: cria o customer no Stripe.
   *
   * ⚠️ ORDEM: grava no `Tenant` ANTES de a sessão ser criada. Se gravássemos depois, uma falha
   * entre as duas chamadas deixaria um customer órfão no Stripe e o próximo checkout criaria
   * OUTRO — dois customers para um tenant, e o webhook resolveria o tenant por apenas um
   * deles. É a diferença entre "o pior caso é um customer sem uso" e "o pior caso é um
   * pagamento que não chega a lugar nenhum".
   */
  private async criarCustomer(
    stripe: ReturnType<typeof obterStripe>,
    { tenantId, userId, nome, slug }: {
      tenantId: string;
      userId: string;
      nome: string;
      slug: string;
    }
  ): Promise<string> {
    // INVARIANTE 1: `findFirst({ id, tenantId })`, nunca `findUnique({ id })`. O id vem do
    // JWT e já é do tenant, mas a query afirma o escopo em vez de depender disso — mesmo
    // padrão dos serviços de token do agendamento.
    const usuario = await this.prisma.user.findFirst({
      where: { id: userId, tenantId },
      select: { email: true }
    });

    const customer = await stripe.customers.create({
      // Sem e-mail o Stripe pede um no checkout: degrada, não quebra.
      ...(usuario?.email ? { email: usuario.email } : {}),
      name: nome,
      metadata: { tenantId, tenantSlug: slug }
    });

    await this.prisma.tenant.update({
      where: { id: tenantId },
      data: { stripeCustomerId: customer.id }
    });

    return customer.id;
  }
}

import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import type Stripe from "stripe";
import { ModuleKey } from "@aurea/contracts";
import { AlertarOperacaoService } from "../../../shared/infra/alertas/AlertarOperacaoService";
import { idDoCustomer, obterStripe } from "../../../shared/infra/stripe/StripeClient";
import {
  AplicarAssinaturaStripeService,
  // ⚠️ A MESMA guarda de ordem das duas trilhas (assinatura e fatura). Ela mora junto do
  // caminho de escrita porque é lá que a unidade do carimbo é definida; duas cópias divergiriam
  // no dia em que uma das duas passasse a comparar milissegundos.
  foraDeOrdem
} from "./AplicarAssinaturaStripeService";

/**
 * O que aconteceu com o evento. Vai para o ledger — é o rastro de auditoria de uma superfície
 * que ninguém observa em tempo real.
 */
export type ResultadoEvento =
  | "aplicado"
  | "ignorado"
  | "fora_de_ordem"
  | "sem_tenant"
  | "tenant_divergente"
  /**
   * O `sub_…` do evento já pertence a OUTRA linha (0013). Registrado em vez de virar 500:
   * reentregar não resolveria — não é falha transitória, é um casamento errado que precisa de
   * gente. Antes disto, o `P2002` subia até o router e o Stripe reentregava em laço.
   */
  | "sub_de_outra_linha"
  /**
   * Contestação aberta numa cobrança da assinatura (core/0035, #29). Registrada e alertada à
   * SeabraTech — NÃO corta acesso nem pausa sozinha (D8): quem decide suspender é o admin.
   */
  | "contestacao";

/** Recusas que exigem gente — alertadas à operação (core/0035, D7). */
const RECUSAS_ALERTADAS: ReadonlySet<ResultadoEvento> = new Set([
  "tenant_divergente",
  "sub_de_outra_linha"
]);

/** Desfecho + o tenant afetado, para o rastro de auditoria do ledger. */
export interface DesfechoEvento {
  resultado: ResultadoEvento;
  /** `null` quando o evento não chegou a apontar para um tenant nosso. */
  tenantId: string | null;
}

/** Módulo assumido quando o evento não trouxer metadata (v1 tem um módulo só). */
const MODULO_PADRAO = ModuleKey.parse("agendamento");

/**
 * Aplica um evento JÁ VERIFICADO do Stripe à assinatura do tenant (0005).
 *
 * ⚠️ Este serviço PRESSUPÕE que a assinatura criptográfica do evento foi conferida pelo
 * router (`stripe.webhooks.constructEvent`). Ele não é um validador — é o que roda depois de
 * a validação ter passado. Chamá-lo com um evento não verificado seria entregar a escrita de
 * cobrança a um anônimo.
 *
 * INVARIANTE 1 — o tenant sai do NOSSO banco, por `stripeCustomerId`; o `metadata.tenantId`
 * que nós mesmos gravamos no checkout serve só de conferência cruzada (divergiu ⇒ recusa).
 * Nenhum identificador do corpo do request vira escopo de escrita.
 *
 * INVARIANTE 2 — este serviço escreve `status`, e só. Quem traduz `status` + datas em
 * "pode ou não pode" continua sendo `derivarEstadoAssinatura`, em `@aurea/contracts`. E ele
 * nunca escreve `suspensa`: esse é o freio de plataforma (abuso), operado por gente.
 */
@injectable()
export class ProcessarEventoStripeService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject(AplicarAssinaturaStripeService)
    private readonly aplicador: AplicarAssinaturaStripeService,
    @inject(AlertarOperacaoService) private readonly alertas: AlertarOperacaoService
  ) {}

  async execute(evento: Stripe.Event): Promise<DesfechoEvento> {
    const desfecho = await this.despachar(evento);

    // Recusa por divergência não se resolve sozinha nem reentregando (core/0035, D7). Destacado: o
    // webhook responde igual, com ou sem e-mail.
    if (RECUSAS_ALERTADAS.has(desfecho.resultado)) {
      this.alertas.execute({
        chave: `webhook:${desfecho.resultado}:${desfecho.tenantId ?? "sem-tenant"}`,
        assunto: `Webhook de cobrança recusado: ${desfecho.resultado}`,
        linhas: [
          `Evento: ${evento.type} (${evento.id})`,
          `Tenant: ${desfecho.tenantId ?? "—"}`,
          "O evento foi gravado no ledger e NÃO aplicado. Diagnóstico:",
          "pnpm --filter @aurea/api ressincronizar diagnostico"
        ]
      });
    }

    return desfecho;
  }

  private async despachar(evento: Stripe.Event): Promise<DesfechoEvento> {
    switch (evento.type) {
      case "checkout.session.completed":
        return this.doCheckout(evento.data.object, evento.created);

      case "customer.subscription.created":
      case "customer.subscription.updated":
      case "customer.subscription.deleted":
        return this.daAssinatura(evento.data.object, evento.created);

      case "invoice.paid":
        return this.daFatura(evento.data.object, evento.created, false);

      case "invoice.payment_failed":
        return this.daFatura(evento.data.object, evento.created, true);

      case "charge.dispute.created":
        return this.daContestacao(evento.data.object);

      default:
        // 200 para o Stripe parar de reentregar algo que não vamos tratar.
        return { resultado: "ignorado", tenantId: null };
    }
  }

  /**
   * Checkout concluído. Em vez de escrever a partir do instantâneo da sessão, busca a
   * assinatura na API e converge para `daAssinatura`.
   *
   * Duas razões: (a) um único caminho de escrita — quatro caminhos para o mesmo estado é onde
   * as divergências nascem; (b) o `retrieve` traz o estado ATUAL, não o do momento do evento,
   * o que torna a transição mais importante da feature (a promoção para paga) imune à
   * desordem de entrega.
   */
  private async doCheckout(
    sessao: Stripe.Checkout.Session,
    criadoEm: number
  ): Promise<DesfechoEvento> {
    if (sessao.mode !== "subscription" || !sessao.subscription) {
      return { resultado: "ignorado", tenantId: null };
    }

    const id =
      typeof sessao.subscription === "string"
        ? sessao.subscription
        : sessao.subscription.id;

    const assinatura = await obterStripe().subscriptions.retrieve(id);
    return this.daAssinatura(assinatura, criadoEm);
  }

  /**
   * Estado da assinatura: status, fim do período e cancelamento agendado.
   *
   * O que sobrou aqui depois da 0013 é o que é PRÓPRIO do evento: descobrir de qual tenant ele
   * fala (a partir do `customer`, com a conferência cruzada) e traduzir o desfecho para o
   * vocabulário do ledger. A escrita em si mora em `AplicarAssinaturaStripeService`, junto com
   * a ressincronização — uma assinatura, um caminho de escrita.
   */
  private async daAssinatura(
    assinatura: Stripe.Subscription,
    criadoEm: number
  ): Promise<DesfechoEvento> {
    const alvo = await this.resolverAlvo(assinatura.customer, assinatura.metadata);
    if ("resultado" in alvo) {
      return alvo;
    }

    const atual = await this.prisma.subscription.findUnique({
      where: { tenantId_moduleKey: { tenantId: alvo.tenantId, moduleKey: alvo.moduleKey } },
      select: { sincronizadoEm: true }
    });
    if (!atual) {
      return { resultado: "sem_tenant", tenantId: alvo.tenantId };
    }

    const resultado = await this.aplicador.execute({
      tenantId: alvo.tenantId,
      moduleKey: alvo.moduleKey,
      linha: atual,
      assinatura,
      // O relógio do STRIPE, em segundos. É a base de tempo contra a qual a guarda de ordem
      // compara — e a razão de a ressincronização ter de ler o header `date` da resposta em vez
      // de usar o nosso relógio.
      carimbo: criadoEm
    });

    return { resultado, tenantId: alvo.tenantId };
  }

  /**
   * Fatura paga ou falhada: mexe SÓ no aviso.
   *
   * Não toca `status` de propósito. Falha de cobrança não corta acesso — quem tem calendário
   * de retentativa é o Stripe, e ele avisa o desfecho por `customer.subscription.*`. O que o
   * lojista precisa é saber que o cartão falhou enquanto ainda dá para resolver.
   */
  private async daFatura(
    fatura: Stripe.Invoice,
    criadoEm: number,
    pendente: boolean
  ): Promise<DesfechoEvento> {
    const alvo = await this.resolverAlvo(fatura.customer, null);
    if ("resultado" in alvo) {
      return alvo;
    }

    const atual = await this.prisma.subscription.findUnique({
      where: { tenantId_moduleKey: { tenantId: alvo.tenantId, moduleKey: alvo.moduleKey } },
      select: { cobrancaSincronizadaEm: true }
    });
    if (!atual) {
      return { resultado: "sem_tenant", tenantId: alvo.tenantId };
    }
    // Trilha de carimbo SEPARADA da assinatura: os dois fluxos são independentes, e um
    // carimbo único faria um bloquear o outro.
    if (foraDeOrdem(atual.cobrancaSincronizadaEm, criadoEm)) {
      return { resultado: "fora_de_ordem", tenantId: alvo.tenantId };
    }

    await this.prisma.subscription.update({
      where: { tenantId_moduleKey: { tenantId: alvo.tenantId, moduleKey: alvo.moduleKey } },
      data: {
        pagamentoPendente: pendente,
        cobrancaSincronizadaEm: new Date(criadoEm * 1000)
      }
    });

    return { resultado: "aplicado", tenantId: alvo.tenantId };
  }

  /**
   * Contestação aberta numa cobrança da ASSINATURA (core/0035, #29, D8).
   *
   * A disputa não traz o customer: relê a COBRANÇA para achá-lo, e o tenant sai do nosso banco por
   * `stripeCustomerId` (`resolverAlvo`, invariante 1). Só a PLATAFORMA chega aqui — evento de conta
   * conectada (a cobrança da reserva é direta na conta do lojista) foi descartado no router antes
   * do ledger.
   *
   * O alerta é AGUARDADO (C1 do critique): é evento único e tem prazo de resposta. Se o envio falha,
   * o erro sobe, o router devolve a reivindicação e o Stripe reentrega. A releitura da cobrança
   * falhando faz o mesmo. Sem tenant nosso, alerta do mesmo jeito: contestação sem dono também
   * pede gente.
   *
   * ⚠️ Não corta acesso nem pausa sozinho (D8): a contestação pode ser fraude do lojista, cartão
   * roubado ou engano do banco, e a resposta exige gente de qualquer forma.
   */
  private async daContestacao(disputa: Stripe.Dispute): Promise<DesfechoEvento> {
    const idDaCobranca = typeof disputa.charge === "string" ? disputa.charge : disputa.charge.id;
    const cobranca = await obterStripe().charges.retrieve(idDaCobranca);

    const alvo = await this.resolverAlvo(cobranca.customer, null);
    const tenantId = "resultado" in alvo ? null : alvo.tenantId;
    const tenant = tenantId
      ? await this.prisma.tenant.findUnique({ where: { id: tenantId }, select: { slug: true } })
      : null;

    const prazo = disputa.evidence_details?.due_by
      ? new Date(disputa.evidence_details.due_by * 1000).toISOString().replace(".000Z", " UTC")
      : "—";

    // Só o SLUG, nunca o nome do estabelecimento (I3): texto digitado pelo lojista não vai a e-mail interno.
    await this.alertas.executeAguardando({
      chave: `contestacao:${disputa.id}`,
      assunto: "Contestação aberta numa cobrança da assinatura",
      linhas: [
        `Estabelecimento: ${tenant?.slug ?? "não identificado (customer sem estabelecimento nosso)"}`,
        `Valor: ${(disputa.amount / 100).toFixed(2)} ${disputa.currency.toUpperCase()}`,
        `Motivo informado pelo banco: ${disputa.reason}`,
        `Prazo para enviar evidências: ${prazo}`,
        `Responder no Stripe: https://dashboard.stripe.com/disputes/${disputa.id}`,
        "Suspender pela área administrativa também pausa a cobrança."
      ]
    });

    return tenantId
      ? { resultado: "contestacao", tenantId }
      : { resultado: "sem_tenant", tenantId: null };
  }

  /**
   * De qual tenant/módulo este evento fala? — o coração da invariante 1 nesta superfície.
   *
   * O tenant sai de `findUnique({ stripeCustomerId })` no NOSSO banco. O `metadata.tenantId`
   * é conferência cruzada: se divergir, recusamos em vez de "corrigir". Mesmo num mundo em
   * que a verificação de assinatura falhasse, não haveria caminho para escrever na assinatura
   * de um tenant arbitrário sem antes conhecer um `cus_…` real — e ainda assim só se
   * escreveria no tenant dono daquele customer.
   */
  private async resolverAlvo(
    customer: string | Stripe.Customer | Stripe.DeletedCustomer | null,
    metadata: Stripe.Metadata | null
  ): Promise<{ tenantId: string; moduleKey: string } | DesfechoEvento> {
    const customerId = idDoCustomer(customer);
    if (!customerId) {
      return { resultado: "sem_tenant", tenantId: null };
    }

    const tenant = await this.prisma.tenant.findUnique({
      where: { stripeCustomerId: customerId },
      select: { id: true }
    });
    if (!tenant) {
      return { resultado: "sem_tenant", tenantId: null };
    }

    const declarado = metadata?.tenantId;
    if (declarado && declarado !== tenant.id) {
      // Recusa em vez de "corrigir": divergência aqui é sinal de que alguma premissa quebrou,
      // e escrever no tenant do customer mesmo assim seria decidir no escuro.
      return { resultado: "tenant_divergente", tenantId: tenant.id };
    }

    const moduloDeclarado = ModuleKey.safeParse(metadata?.moduleKey);

    return {
      tenantId: tenant.id,
      moduleKey: moduloDeclarado.success ? moduloDeclarado.data : MODULO_PADRAO
    };
  }
}

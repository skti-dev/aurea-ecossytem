import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import type Stripe from "stripe";
import {
  carimboDaResposta,
  escolherAssinatura,
  fimDoPeriodoDe,
  idDoCustomer,
  obterStripe
} from "../../../shared/infra/stripe/StripeClient";
import {
  AplicarAssinaturaStripeService,
  foraDeOrdem,
  type ResultadoAplicacao
} from "./AplicarAssinaturaStripeService";

/**
 * Janela em que um evento de FATURA ainda pode estar a caminho. Ver `pendenciaDe`.
 *
 * Uma hora é folgado para a entrega do Stripe (que é de segundos no caminho saudável) e curto
 * o bastante para o aviso falso não sobreviver a um dia de trabalho.
 */
const MARGEM_FATURA_MS = 60 * 60 * 1000;

export type ResultadoRessincronizacao =
  | ResultadoAplicacao
  /** O tenant não tem assinatura deste módulo. */
  | "sem_linha"
  /** O tenant nunca passou por cobrança — não há o que perguntar ao Stripe. */
  | "sem_cobranca"
  /** O Stripe não tem assinatura que corresponda a esta linha. */
  | "sem_assinatura"
  /** O objeto do Stripe pertence a outro customer. Recusa, não correção. */
  | "customer_divergente";

export interface DesfechoRessincronizacao {
  resultado: ResultadoRessincronizacao;
  /** O que passou a valer, para o operador ver sem abrir o banco. */
  status?: string;
  fimDoPeriodo?: Date | null;
}

interface Entrada {
  tenantId: string;
  moduleKey: string;
}

/**
 * Puxa do Stripe o estado ATUAL de uma assinatura e o grava (0013).
 *
 * ## Por que existe
 *
 * Até aqui o Stripe **empurrava** a verdade e nós a recebíamos — ou não. Em 2026-09-24
 * descobrimos que "ou não" é um estado alcançável e permanente: o `demo` renovou em 18/09, os
 * eventos existiam na conta, nunca foram entregues (não havia endpoint cadastrado, e sem
 * endpoint o Stripe não enfileira nem retenta), e o `fimDoPeriodo` congelou no passado. Aí o
 * teto do período pago — que existe para impedir acesso grátis eterno — cortou um cliente
 * **pagante**. A defesa correta amplificou a falha de sincronia.
 *
 * ⚠️ E cadastrar o endpoint não bastava: o Stripe **não reentrega retroativamente**. Sem um
 * caminho de puxar, consertar um incidente já ocorrido é `UPDATE` à mão — que é o que a 0008
 * aboliu da operação.
 *
 * ## Invariante 1
 *
 * O escopo por tenant vale **no gateway, não só no Postgres**. O passo 0 é a parte disso que
 * não é óbvia: sem `stripeCustomerId`, `subscriptions.list({ customer: undefined })` volta
 * **sem filtro nenhum** — até 100 assinaturas de todos os tenants da conta. Uma listagem sem
 * escopo é a mesma consulta que a invariante proíbe, só que do outro lado da borda. A guarda é
 * a mesma de `CriarPortalSessionService`.
 *
 * O alvo nunca vem de fora: `(tenantId, moduleKey)` é de quem chama, o `sub_…` é da nossa
 * linha, e o objeto que volta do Stripe é conferido contra o nosso customer antes de qualquer
 * escrita — **recusando, nunca corrigindo**, como o `resolverAlvo` do webhook.
 *
 * ## Invariante 2
 *
 * Não concede acesso nem por valor nem por alvo: `status` só vira `ativa` se o Stripe disser, e
 * a assinatura de que ele sai tem de ser a **deste módulo** (`escolherAssinatura`). Sem essa
 * segunda metade, o pagamento de um módulo liberaria outro.
 */
@injectable()
export class RessincronizarAssinaturaService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject(AplicarAssinaturaStripeService)
    private readonly aplicador: AplicarAssinaturaStripeService
  ) {}

  async execute({ tenantId, moduleKey }: Entrada): Promise<DesfechoRessincronizacao> {
    const linha = await this.prisma.subscription.findUnique({
      where: { tenantId_moduleKey: { tenantId, moduleKey } },
      select: {
        stripeSubscriptionId: true,
        sincronizadoEm: true,
        cobrancaSincronizadaEm: true,
        tenant: { select: { stripeCustomerId: true } }
      }
    });

    if (!linha) {
      return { resultado: "sem_linha" };
    }

    const customerDoTenant = linha.tenant.stripeCustomerId;

    /**
     * PASSO 0 — invariante 1, não conveniência.
     *
     * Sem customer não há o que perguntar, e perguntar mesmo assim é o furo: o ramo `list`
     * abaixo rodaria sem escopo. E o estado `(ativa, sem customer)` não é teórico — o seed e os
     * alvos do script de desenvolvimento o produzem.
     */
    if (!customerDoTenant) {
      return { resultado: "sem_cobranca" };
    }

    const enviadoEm = Date.now();
    const assinatura = linha.stripeSubscriptionId
      ? await obterStripe().subscriptions.retrieve(linha.stripeSubscriptionId)
      : await this.buscarPorCustomer(customerDoTenant, moduleKey);

    if (!assinatura) {
      return { resultado: "sem_assinatura" };
    }

    /**
     * ⚠️ Não é redundante com o passo anterior. O `stripeSubscriptionId` é dado nosso, mas foi
     * escrito a partir de um objeto externo — conferir o dono fecha o caso em que ele esteja
     * errado, por qualquer motivo.
     *
     * A comparação é por **não-nulidade explícita** de propósito: `idDoCustomer` e
     * `stripeCustomerId` são ambos anuláveis, e um `===` simples faria `null === null` passar,
     * aprovando exatamente o par que a guarda existe para recusar.
     */
    const dono = idDoCustomer(assinatura.customer);
    if (dono === null || dono !== customerDoTenant) {
      return { resultado: "customer_divergente" };
    }

    const carimbo = carimboDaResposta(
      assinatura as unknown as { lastResponse?: { headers?: Record<string, string> } },
      enviadoEm
    );

    const resultado = await this.aplicador.execute({
      tenantId,
      moduleKey,
      linha,
      assinatura,
      carimbo
    });

    if (resultado === "aplicado") {
      await this.conciliarPendencia(tenantId, moduleKey, assinatura, linha, carimbo);
    }

    return {
      resultado,
      status: assinatura.status,
      // Lido pelo MESMO helper que a escrita usa — o script não pode imprimir um número que
      // saiu de outro lugar que não o gravado.
      fimDoPeriodo: fimDoPeriodoDe(assinatura)
    };
  }

  /**
   * Não sabemos o `sub_…` — e é precisamente por isso que este serviço existe: saber dele
   * dependia do webhook que se perdeu. O único fio é o `stripeCustomerId`, gravado **antes** da
   * sessão de checkout (ordem deliberada da 0005, para nunca haver pagamento órfão).
   *
   * `status: "all"` porque o filtro de quais servem é NOSSO (`escolherAssinatura`), e ele é mais
   * restritivo que o do Stripe em dois pontos que importam: descarta o checkout abandonado e
   * descarta a assinatura morta.
   */
  private async buscarPorCustomer(
    customer: string,
    moduleKey: string
  ): Promise<Stripe.Subscription | null> {
    const lista = await obterStripe().subscriptions.list({
      customer,
      status: "all",
      limit: 100
    });

    return escolherAssinatura(lista.data, moduleKey);
  }

  /**
   * O aviso de cobrança — a trilha da FATURA, que é independente da assinatura.
   *
   * ⚠️ Esta é a parte do serviço que **quase não existiu**, e por pouco não nasceu errada. A
   * defesa do caminho principal ("o estado lido já reflete tudo que é anterior a ele") vale para
   * o objeto `Subscription`; **não vale para faturas** — uma `Subscription` não é projeção do
   * estado de fatura. Uma `invoice.payment_failed` de proração nascida há trinta segundos e
   * ainda na fila de entrega seria apagada por uma ressincronização otimista, **e blindada
   * contra a reentrega** se avançássemos o carimbo. O aviso verdadeiro sumiria para sempre —
   * o mesmo bug desta spec, com o sinal invertido.
   *
   * Daí as três assimetrias:
   *
   * - **liga livremente** (`past_due` ⇒ há cobrança pendente, e o lojista precisa saber);
   * - **só desliga** quando nenhum evento de fatura plausivelmente está a caminho, isto é,
   *   quando a última notícia da trilha já é velha;
   * - **nunca avança `cobrancaSincronizadaEm`**, para um evento legítimo que chegue depois
   *   ainda aplicar e reacender o aviso.
   *
   * Errar para "mostrar o aviso" é barulho. Errar para "esconder uma cobrança que falhou" é
   * dinheiro.
   */
  private async conciliarPendencia(
    tenantId: string,
    moduleKey: string,
    assinatura: Stripe.Subscription,
    linha: { cobrancaSincronizadaEm: Date | null },
    carimbo: number
  ): Promise<void> {
    const pendente = pendenciaDe(assinatura.status);

    if (!pendente) {
      const trilhaRecente =
        linha.cobrancaSincronizadaEm !== null &&
        carimbo * 1000 - linha.cobrancaSincronizadaEm.getTime() < MARGEM_FATURA_MS;

      if (trilhaRecente || foraDeOrdem(linha.cobrancaSincronizadaEm, carimbo)) {
        return;
      }
    }

    await this.prisma.subscription.update({
      where: { tenantId_moduleKey: { tenantId, moduleKey } },
      // ⚠️ `cobrancaSincronizadaEm` de fora, de propósito. Ver o docstring acima.
      data: { pagamentoPendente: pendente }
    });
  }
}

/**
 * O status da assinatura indica cobrança pendente?
 *
 * `past_due` é o sinal: o Stripe move a assinatura para lá na primeira falha de cobrança da
 * renovação e a tira de lá quando a retentativa dá certo — ou seja, o status já carrega a
 * resposta, sem custar uma chamada a mais.
 *
 * ⚠️ `unpaid` NÃO liga o aviso, embora também seja inadimplência. Ele traduz para `cancelada`
 * (`STATUS_STRIPE`), então a tela já vai dizer "sua assinatura foi encerrada" — somar a faixa
 * "não conseguimos fazer a cobrança" seria um par que o painel nunca foi desenhado para exibir,
 * e que só seria limpo por um `invoice.paid` que nunca virá para uma assinatura morta.
 */
function pendenciaDe(status: Stripe.Subscription.Status): boolean {
  return status === "past_due";
}

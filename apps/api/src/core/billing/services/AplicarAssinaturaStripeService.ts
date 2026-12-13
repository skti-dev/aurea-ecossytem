import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import type Stripe from "stripe";
import { ModuleKey, statusStripeConcedePlano, traduzirStatusStripe } from "@aurea/contracts";
import {
  cancelamentoAgendadoDe,
  fimDoPeriodoDe,
  precoDaAssinatura
} from "../../../shared/infra/stripe/StripeClient";
import { PlanosService } from "../../subscriptions/services/PlanosService";

/**
 * O que a aplicação fez com a assinatura.
 *
 * ⚠️ Tipo PRÓPRIO, e não o `DesfechoEvento` do webhook (0013). Aquele está documentado como
 * "rastro de auditoria do LEDGER", e o ledger só existe do lado do webhook — uma
 * ressincronização devolvendo `"fora_de_ordem"` num vocabulário de eventos usaria um nome que
 * mente, porque ali não há evento nenhum. O serviço de webhook traduz este resultado para o
 * dele antes de gravar.
 */
export type ResultadoAplicacao =
  | "aplicado"
  | "fora_de_ordem"
  /** O `sub_…` já pertence a OUTRA linha (`@unique` global). Ver a defesa em `ehColisaoDeSub`. */
  | "sub_de_outra_linha";

export interface EntradaAplicacao {
  tenantId: string;
  moduleKey: string;
  /**
   * A linha ATUAL, já lida por quem chama. Vem por parâmetro em vez de ser buscada aqui porque
   * os dois chamadores já a têm em mãos — a ressincronização precisa dela inteira (para saber
   * se há `stripeSubscriptionId`), e reler seria uma segunda consulta por escrita.
   */
  linha: { sincronizadoEm: Date | null };
  assinatura: Stripe.Subscription;
  /**
   * Instante da verdade que está sendo aplicada, em **segundos unix** — a mesma unidade de
   * `event.created`, porque é contra ele que a guarda de ordem compara.
   *
   * ⚠️ A unidade não é detalhe de gosto. Passar milissegundos aqui faria `foraDeOrdem`
   * descartar praticamente todo evento legítimo, em silêncio.
   */
  carimbo: number;
}

/**
 * Aplica um `Stripe.Subscription` na nossa linha de assinatura — o ÚNICO caminho de escrita do
 * estado de cobrança vindo do gateway (0013).
 *
 * ## Por que foi extraído
 *
 * Até a 0013, isto vivia dentro de `ProcessarEventoStripeService.daAssinatura`, colado à
 * descoberta do tenant a partir do `customer` do evento. A ressincronização precisa só desta
 * metade — ela já sabe de qual tenant está falando, porque parte de uma linha nossa.
 *
 * ⚠️ **É extração, não segunda implementação**, e a distinção é o ponto inteiro. Se a
 * ressincronização traduzisse o Stripe por conta própria, webhook e varredura poderiam
 * discordar sobre a mesma assinatura e venceria quem escrevesse por último — um bug de
 * dinheiro, silencioso. Mesmo argumento que criou `situacaoDaLinha` em `EntitlementsService`
 * na 0008.
 *
 * INVARIANTE 1 — este serviço **não descobre** tenant nenhum: ele recebe `(tenantId,
 * moduleKey)` de quem já os provou e escreve pela PK composta. Quem confere que o objeto do
 * Stripe pertence mesmo a esse tenant é o chamador (`resolverAlvo` no webhook; a conferência
 * de dono na ressincronização), e essa divisão é deliberada — um serviço de escrita que também
 * resolvesse escopo teria dois motivos para mudar.
 *
 * INVARIANTE 2 — escreve `status`, e só. Quem traduz status+datas em "pode ou não pode"
 * continua sendo `derivarEstadoAssinatura`. E nunca escreve `suspensa`: esse é o freio de
 * plataforma, operado por gente.
 */
@injectable()
export class AplicarAssinaturaStripeService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject(PlanosService) private readonly planos: PlanosService
  ) {}

  async execute({
    tenantId,
    moduleKey,
    linha,
    assinatura,
    carimbo
  }: EntradaAplicacao): Promise<ResultadoAplicacao> {
    if (foraDeOrdem(linha.sincronizadoEm, carimbo)) {
      return "fora_de_ordem";
    }

    const status = traduzirStatusStripe(assinatura.status);

    /**
     * O plano vem do PREÇO que o Stripe mandou, não do metadata da compra.
     *
     * É o que faz upgrade/downgrade feito no portal do Stripe chegar até nós: o evento carrega
     * `price_…`, não a nossa chave, e o metadata continuaria congelado no plano da compra
     * original. Sem esta tradução, o lojista subiria para premium, pagaria premium, e nós
     * continuaríamos achando que ele é básico — inclusive nas travas por plano, quando elas
     * existirem.
     *
     * Preço desconhecido (apagado do catálogo, ou de outro módulo) ⇒ não mexe no plano. Errar
     * para "mantém o que estava" é melhor do que rebaixar um lojista pagante por um dado que
     * nós deixamos de cadastrar.
     *
     * ⚠️ E só com a assinatura VALENDO (core/0039, D4). Até a 0039 o plano era gravado em
     * qualquer status — inclusive `incomplete`, o checkout começado e não pago, que de propósito
     * não mexe no `status`. Com recurso por plano, quem está na tolerância e abandona o checkout
     * do Premium no 3DS ganharia o Premium sem fatura paga. `STATUS_COM_PLANO` é exatamente o
     * conjunto que vira `ativa` (travado por teste no contrato).
     */
    const priceId = statusStripeConcedePlano(assinatura.status)
      ? precoDaAssinatura(assinatura)
      : null;
    const planoKey = priceId
      ? await this.planos.planoDoPreco(moduleKey as ModuleKey, priceId)
      : null;

    try {
      await this.prisma.subscription.update({
        where: { tenantId_moduleKey: { tenantId, moduleKey } },
        data: {
          // `null` = status que não conhecemos: NÃO mexe no acesso, só registra o resto.
          ...(status ? { status } : {}),
          ...(planoKey ? { planoKey } : {}),
          stripeSubscriptionId: assinatura.id,
          // Ver `fimDoPeriodoDe`: nesta versão da API o campo vive nos ITENS, não na
          // assinatura. É o teto do acesso pago e a âncora da carve-out — ler do lugar errado
          // desligaria os dois em silêncio.
          fimDoPeriodo: fimDoPeriodoDe(assinatura),
          // Ver `cancelamentoAgendadoDe`: o portal grava a data em `cancel_at` e deixa
          // `cancel_at_period_end` em false — ler só o campo óbvio perde todo cancelamento.
          cancelaNoFimDoPeriodo: cancelamentoAgendadoDe(assinatura),
          // A pausa da cobrança (core/0035). Espelho como o resto: quem DECIDE pausar é o
          // `Tenant.status`, via `ConvergirCobrancaDoTenantService`, que pede ao Stripe e aplica por aqui.
          cobrancaPausada: assinatura.pause_collection != null,
          sincronizadoEm: new Date(carimbo * 1000)
        }
      });
    } catch (erro) {
      if (ehColisaoDeSub(erro)) {
        return "sub_de_outra_linha";
      }
      throw erro;
    }

    return "aplicado";
  }
}

/**
 * O evento é mais velho que o último aplicado nesta trilha?
 *
 * O Stripe não garante ordem de entrega. Sem esta guarda, um `subscription.updated` atrasado
 * ressuscitaria um cancelamento — bug de dinheiro, e silencioso.
 *
 * Comparação NÃO estrita: `event.created` tem resolução de segundos, e dois eventos no mesmo
 * segundo não são distinguíveis. Empate passa, para não descartar um evento legítimo por
 * causa do arredondamento.
 *
 * ⚠️ É por causa deste empate que o `carimbo` da ressincronização é truncado a segundos. Um
 * carimbo com milissegundos anularia a tolerância para toda a janela de um segundo — e o que
 * morreria ali seriam eventos reais. Ver `carimboDaResposta` em `StripeClient`.
 */
export function foraDeOrdem(ultimo: Date | null, carimbo: number): boolean {
  if (!ultimo) {
    return false;
  }
  return carimbo * 1000 < ultimo.getTime();
}

/**
 * Violação da unicidade GLOBAL de `stripeSubscriptionId` (`P2002` no campo).
 *
 * Existe porque o `@unique` é global, não por tenant: duas linhas não podem apontar para o
 * mesmo `sub_…`. Isso é uma **guarda**, não um acidente — ela é a última defesa contra uma
 * linha ficar casada com a assinatura de outra (de outro módulo do mesmo tenant, por exemplo,
 * se a busca por customer escolhesse errado).
 *
 * ⚠️ Mas até a 0013 ela era uma guarda que **derrubava o webhook**: o erro subia até o router,
 * que devolvia a reivindicação do ledger e propagava ⇒ 500 ⇒ o Stripe reentrega ⇒ 500 de novo,
 * em laço, e o evento nunca chega a ser registrado. Virar desfecho nomeado é o que transforma
 * "quebra em laço e ninguém vê" em "recusa registrada no ledger": reentregar não resolveria,
 * porque o problema não é transitório — é um `sub_…` que pertence a outra linha, e isso exige
 * intervenção.
 *
 * Conferido pelo CÓDIGO em vez de `instanceof`, pelo mesmo motivo que `webhookRoutes.ts`
 * documenta: num monorepo com pnpm, `instanceof` depende de a instância vir da mesma cópia do
 * `@prisma/client`, e quando não vem falha em silêncio.
 */
function ehColisaoDeSub(erro: unknown): boolean {
  if (typeof erro !== "object" || erro === null) {
    return false;
  }
  const e = erro as { code?: unknown; meta?: { target?: unknown } };
  if (e.code !== "P2002") {
    return false;
  }
  // `target` vem como array de colunas no Postgres. Não restringir a coluna faria esta função
  // engolir qualquer outra violação de unicidade que aparecesse aqui no futuro.
  const alvo = e.meta?.target;
  return Array.isArray(alvo)
    ? alvo.includes("stripeSubscriptionId")
    : String(alvo ?? "").includes("stripeSubscriptionId");
}

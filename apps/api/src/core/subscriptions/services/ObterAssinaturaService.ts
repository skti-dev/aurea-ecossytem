import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import type { AssinaturaPainel, ModuleKey } from "@aurea/contracts";
import { AppError } from "../../../shared/errors/AppError";
import { env } from "../../../env";
import { cobrancaConfigurada } from "../../../shared/infra/stripe/StripeClient";
import { RessincronizarAssinaturaService } from "../../billing/services/RessincronizarAssinaturaService";
import { EntitlementsService } from "./EntitlementsService";
import { suspeitaDa } from "./ReconciliarAssinaturasService";

interface Entrada {
  tenantId: string;
  moduleKey: ModuleKey;
}

/**
 * Situação da assinatura para o painel do assinante (0004).
 *
 * INVARIANTE 1: lê pela PK composta `(tenantId, moduleKey)`, com o `tenantId` vindo de
 * `req.tenant` — que em rota privada é resolvido do usuário autenticado, nunca de
 * header/param. Não existe caminho para ler a assinatura de outro tenant.
 *
 * Exposição mínima: devolve só o que a tela precisa. Nem `id`, nem `tenantId`, nem
 * `createdAt` atravessam a borda.
 */
@injectable()
export class ObterAssinaturaService {
  constructor(
    @inject(EntitlementsService) private readonly entitlements: EntitlementsService,
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject(RessincronizarAssinaturaService)
    private readonly ressincronizar: RessincronizarAssinaturaService
  ) {}

  async execute({ tenantId, moduleKey }: Entrada): Promise<AssinaturaPainel> {
    await this.ressincronizarSeSuspeita(tenantId, moduleKey);

    const situacao = await this.entitlements.situacao(tenantId, moduleKey);

    if (!situacao) {
      throw new AppError(
        "Este estabelecimento não tem assinatura deste módulo.",
        404,
        "ASSINATURA_NOT_FOUND"
      );
    }

    // Só para saber se existe cobrança criada — o valor do `cus_…` NUNCA sai daqui
    // (exposição mínima: o painel não precisa dele, então ele não atravessa a borda).
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { stripeCustomerId: true }
    });

    return {
      moduleKey,
      status: situacao.status,
      estado: situacao.estado,
      // Os dois prazos vão juntos porque a tela conta histórias diferentes com eles:
      // "seu teste acaba em X" durante o teste, "você perde o acesso em Y" na graça.
      trialEndsAt: situacao.trialEndsAt?.toISOString() ?? null,
      fimDoAcesso: situacao.fimDoAcesso?.toISOString() ?? null,
      // 0013 — QUAL dos dois prazos gerou o `fimDoAcesso`. A tela recebe as duas datas e
      // poderia comparar, mas isso duplicaria `graca()` no app mais distante da fonte; e o
      // atalho `trialEndsAt !== null` está errado (existe tenant `ativa` com teste passado).
      origemDoPrazo: situacao.origemDoPrazo,
      // 0005 — o que a tela precisa para oferecer o caminho de pagamento e avisar do que
      // deu errado. Booleanos e datas; nenhum identificador do Stripe.
      pagamentoPendente: situacao.pagamentoPendente,
      cancelaNoFimDoPeriodo: situacao.cancelaNoFimDoPeriodo,
      fimDoPeriodo: situacao.fimDoPeriodo?.toISOString() ?? null,
      podeGerenciarCobranca: Boolean(tenant?.stripeCustomerId),
      planoKey: situacao.planoKey
    };
  }

  /**
   * A DISPARADA OPORTUNISTA (0013): antes de responder, pergunta ao Stripe — mas só quando há
   * motivo, e só de vez em quando.
   *
   * ## Por que dentro do `GET`
   *
   * A varredura periódica corrige sozinha, mas leva o tempo do rodízio. Há um caso em que esse
   * tempo é caro demais: o lojista que **acabou de pagar**. O painel já reconsulta em laço
   * depois do checkout (`useAssinaturaAguardandoPagamento`), só que relia o NOSSO banco — se o
   * `checkout.session.completed` não chegou, ele girava contra dado velho e o cliente ficava
   * olhando o paywall depois de ter pago. É a tela em que ele está olhando; é aqui que a
   * pergunta vale a latência.
   *
   * ## As quatro guardas, e por que cada uma existe
   *
   * 1. **desligável por env** — não é kill-switch em tempo real (exige restart; `env` é
   *    `schema.parse` na importação), e a spec diz isso com todas as letras em vez de prometer
   *    o que a arquitetura não entrega;
   * 2. **só sob suspeita** — o MESMO predicado da varredura, importado, não reescrito. Duas
   *    noções de "parece dessincronizado" divergiriam, e a daqui é a que custa latência;
   * 3. **cooldown carimbado ANTES da chamada** — inclusive quando ela falha. Com o carimbo
   *    depois do sucesso, um 429 do Stripe deixaria a linha sem freio e o próximo F5 tentaria
   *    de novo, martelando o gateway exatamente quando ele está recusando. Esta tela convida
   *    ao F5 ("estamos confirmando seu pagamento");
   * 4. **fail-open** — qualquer erro do gateway responde com o que temos. Uma indisponibilidade
   *    do Stripe não pode derrubar a única tela alcançável com o acesso vencido.
   *
   * ⚠️ **E o que esta disparada NÃO faz: encostar em `EntitlementsService.assertAtiva`.** Aquele
   * é o caminho quente de TODO recurso de módulo; rede ali trocaria uma dessincronia rara por
   * latência constante e, num timeout, por indisponibilidade do produto inteiro. Há gate
   * afirmando isso (`EntitlementsService.gate.spec.ts`).
   */
  private async ressincronizarSeSuspeita(
    tenantId: string,
    moduleKey: string
  ): Promise<void> {
    if (!env.RECONCILIACAO_OPORTUNISTA || !cobrancaConfigurada()) {
      return;
    }

    /**
     * ⚠️ O `try` envolve TUDO, não só a ida ao Stripe.
     *
     * A primeira versão só protegia a chamada ao gateway, e isso era pensar pequeno: qualquer
     * defeito ANTES dela — uma consulta que devolve forma inesperada, um campo ausente — subia
     * e virava 500. Numa rota qualquer isso seria um bug comum; nesta é o pior caso possível,
     * porque é a ÚNICA tela alcançável com o acesso vencido: o lojista bloqueado abriria a
     * página que existe para explicar o bloqueio e receberia um erro.
     *
     * A regra, dita de uma vez: **este método é um atalho, não uma etapa.** Se ele falhar por
     * qualquer motivo, a resposta é a de antes da 0013 — correta, só possivelmente velha. O
     * que ele nunca pode fazer é impedir a resposta.
     */
    try {
      const linha = await this.prisma.subscription.findUnique({
        where: { tenantId_moduleKey: { tenantId, moduleKey } },
        select: {
          tenantId: true,
          status: true,
          fimDoPeriodo: true,
          reconciliadoEm: true,
          tenant: { select: { slug: true, stripeCustomerId: true } }
        }
      });
      if (!linha?.tenant) {
        return;
      }

      const agora = new Date();
      const cooldown = agora.getTime() - env.RECONCILIACAO_COOLDOWN_MIN * 60 * 1000;
      if (linha.reconciliadoEm && linha.reconciliadoEm.getTime() > cooldown) {
        return;
      }
      if (suspeitaDa(linha, agora) === null) {
        return;
      }

      // Guarda 3: o carimbo é o compromisso de não tentar de novo tão cedo, e ele vale mesmo
      // se o que vem a seguir falhar.
      await this.prisma.subscription.update({
        where: { tenantId_moduleKey: { tenantId, moduleKey } },
        data: { reconciliadoEm: agora }
      });

      await this.ressincronizar.execute({ tenantId, moduleKey });
    } catch (erro) {
      // Guarda 4. O log é o rastro; a tela responde com o que temos.
      console.error(
        `[assinatura] ressincronização oportunista falhou (tenant ${tenantId}): ` +
          `${(erro as Error).message}`
      );
    }
  }
}

import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import {
  CODIGO_PLANO_INSUFICIENTE,
  NOME_PLANO,
  PlanoKey,
  PLANO_TRIAL,
  RECURSOS_DE_PLANO,
  recursoLiberado,
  RecursoPlano,
  derivarEstadoAssinatura,
  type SituacaoAssinatura,
  type SubscriptionStatus
} from "@aurea/contracts";
import { AppError } from "../../../shared/errors/AppError";

/** Situação derivada + os campos crus que a tela de assinatura e a cobrança precisam. */
export type SituacaoCompleta = SituacaoAssinatura & {
  status: SubscriptionStatus;
  trialEndsAt: Date | null;
  fimDoPeriodo: Date | null;
  cancelaNoFimDoPeriodo: boolean;
  pagamentoPendente: boolean;
  planoKey: PlanoKey;
};

/**
 * A tradução de UMA linha de `Subscription` em situação derivada — pura, sem ir ao banco.
 *
 * ## Por que foi extraída (0008)
 *
 * `situacao()` abaixo consulta **um** tenant por chamada, e isso está certo para o gate. Mas a
 * área administrativa lista N estabelecimentos com o estado da assinatura de cada um: chamar
 * `situacao()` em laço seria N consultas para uma tela. A saída é a leitura fazer **um**
 * `findMany` e chamar esta função por linha.
 *
 * ⚠️ **É extração pura, não uma segunda implementação.** `situacao()` passa a delegar aqui, e
 * o mapeamento (o `safeParse` do plano, quais campos entram na regra) fica num lugar só. Se
 * fossem duas, o admin veria "ativa" onde o gate diz "vencida" — e agiria sobre uma verdade que
 * não é a do sistema.
 *
 * `agora` entra por parâmetro pelo mesmo motivo que em `derivarEstadoAssinatura`: regra com
 * relógio embutido é regra que o teste não alcança.
 */
export function situacaoDaLinha(
  sub: {
    status: string;
    trialEndsAt: Date | null;
    fimDoPeriodo: Date | null;
    cancelaNoFimDoPeriodo: boolean;
    pagamentoPendente: boolean;
    planoKey: string;
  },
  agora: Date
): SituacaoCompleta {
  const status = sub.status as SubscriptionStatus;
  return {
    status,
    trialEndsAt: sub.trialEndsAt,
    fimDoPeriodo: sub.fimDoPeriodo,
    cancelaNoFimDoPeriodo: sub.cancelaNoFimDoPeriodo,
    pagamentoPendente: sub.pagamentoPendente,
    // Coluna livre no banco (o Prisma não tem enum aqui): um valor que o contrato não
    // conhece cai no plano do teste em vez de derrubar a tela.
    planoKey: PlanoKey.safeParse(sub.planoKey).data ?? PLANO_TRIAL,
    ...derivarEstadoAssinatura({
      status,
      trialEndsAt: sub.trialEndsAt,
      // 0005: o fim do período pago entra na regra pura como TETO do acesso pago (um
      // `past_due` que nunca termina não vira acesso eterno) e como ÂNCORA da carve-out.
      // `pagamentoPendente` de propósito NÃO entra: falha de cobrança é aviso, não corte —
      // quem tem calendário de retentativa é o Stripe.
      fimDoPeriodo: sub.fimDoPeriodo,
      agora
    })
  };
}

/**
 * Fonte de verdade da INVARIANTE 2 (entitlement): um tenant só consome um módulo se a
 * assinatura estiver valendo. Todo módulo de negócio passa por aqui.
 *
 * O que mudou na 0004: "estar valendo" deixou de ser só o `status` e passou a incluir o
 * PRAZO. Antes, qualquer linha `trial` liberava para sempre — o portão existia, mas nunca
 * fechava. Quem traduz status+data em "pode ou não pode" é `derivarEstadoAssinatura`, em
 * `@aurea/contracts`: a MESMA função que o painel usa para rotular a tela, para não haver
 * duas verdades sobre a mesma assinatura.
 */
@injectable()
export class EntitlementsService {
  constructor(@inject("PrismaClient") private readonly prisma: PrismaClient) {}

  /**
   * Situação derivada da assinatura do tenant no módulo. `null` se não existe assinatura.
   * Reusada pelo gate (402), pela tela de assinatura do painel e pela carve-out.
   */
  async situacao(
    tenantId: string,
    moduleKey: string
  ): Promise<SituacaoCompleta | null> {
    const sub = await this.prisma.subscription.findUnique({
      where: { tenantId_moduleKey: { tenantId, moduleKey } }
    });
    if (!sub) {
      return null;
    }

    return situacaoDaLinha(sub, new Date());
  }

  /** Lança 402 se o tenant não tem direito ao módulo. */
  async assertAtiva(tenantId: string, moduleKey: string): Promise<void> {
    const situacao = await this.situacao(tenantId, moduleKey);

    if (!situacao?.liberado) {
      throw new AppError(
        "Assinatura do módulo inativa para este estabelecimento.",
        402,
        "ENTITLEMENT_REQUIRED"
      );
    }
  }

  /**
   * O recurso de plano vale para o tenant AGORA? (core/0039)
   *
   * É a checagem do USO EFETIVO — preço na superfície pública, job, e-mail: o "pausar" da D2
   * acontece aqui, na hora do uso, nunca na criação. Não lança: quem chama decide o que fazer
   * sem o recurso (na superfície pública, só deixa de aplicar — nunca responde um erro que revele
   * o plano).
   *
   * O `moduleKey` sai do catálogo do recurso, nunca de quem chama: a assinatura lida é sempre a do
   * módulo a que o recurso pertence. Recurso fora da lista ⇒ falso (a regra trava na dúvida).
   */
  async recursoLiberado(tenantId: string, recurso: string): Promise<boolean> {
    const chave = RecursoPlano.safeParse(recurso);
    if (!chave.success) {
      return false;
    }
    const situacao = await this.situacao(tenantId, RECURSOS_DE_PLANO[chave.data].moduleKey);
    return situacao !== null && recursoLiberado(situacao, chave.data);
  }

  /**
   * O portão do recurso de plano (core/0039) — o que o `ensureRecurso` chama.
   *
   * Duas respostas, de propósito diferentes:
   * - módulo não liberado (ou sem assinatura) ⇒ `402 ENTITLEMENT_REQUIRED`, o MESMO do portão do
   *   módulo: o painel leva ao bloqueio, e a carve-out nunca vira recurso de plano;
   * - módulo liberado, plano abaixo ⇒ `402 PLANO_INSUFICIENTE`: o painel mostra o recurso travado.
   */
  async assertRecurso(tenantId: string, recurso: RecursoPlano): Promise<void> {
    const definicao = RECURSOS_DE_PLANO[RecursoPlano.parse(recurso)];
    const situacao = await this.situacao(tenantId, definicao.moduleKey);

    if (!situacao?.liberado) {
      throw new AppError(
        "Assinatura do módulo inativa para este estabelecimento.",
        402,
        "ENTITLEMENT_REQUIRED"
      );
    }

    if (!recursoLiberado(situacao, recurso)) {
      throw new AppError(
        `Este recurso faz parte do plano ${NOME_PLANO[definicao.planoMinimo]}.`,
        402,
        CODIGO_PLANO_INSUFICIENTE
      );
    }
  }
}

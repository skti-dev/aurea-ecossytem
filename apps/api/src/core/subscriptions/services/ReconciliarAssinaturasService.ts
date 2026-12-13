import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import { env } from "../../../env";
import { AlertarOperacaoService } from "../../../shared/infra/alertas/AlertarOperacaoService";
import { cobrancaConfigurada } from "../../../shared/infra/stripe/StripeClient";
import { ConvergirCobrancaDoTenantService } from "../../billing/services/ConvergirCobrancaDoTenantService";
import { RessincronizarAssinaturaService } from "../../billing/services/RessincronizarAssinaturaService";
import { TenantAtivoService } from "../../tenants/services/TenantAtivoService";

const MIN_MS = 60 * 1000;
const DIA_MS = 24 * 60 * 60 * 1000;

/** O módulo da v1. Quando houver o 2º, a varredura passa a percorrer todos. */
const MODULO = "agendamento";

/** O que a linha nos fez desconfiar. Vai para o log — é o que explica uma rodada barulhenta. */
export type Suspeita =
  /** `ativa` com o período já vencido: a renovação não chegou. */
  | "renovacao_perdida"
  /** `trial` num tenant que já passou por checkout: pode ter pago e não ter sido liberado. */
  | "pagou_e_nao_liberou"
  /** `ativa` sem ser perguntada há muito tempo: o rodízio que enxerga o corte silencioso. */
  | "silencio";

export interface ResumoRodada {
  visitadas: number;
  corrigidas: number;
  suspeitas: number;
  erros: number;
  puladas: number;
  /** core/0035: linhas cuja pausa da cobrança divergia do `Tenant.status` e foram convergidas sem erro. */
  convergidas: number;
  /** core/0035: convergências que falharam nesta rodada (cada uma vira alerta à operação). */
  falhasDeConvergencia: number;
  /** Dias desde o último webhook recebido. `null` = ledger vazio. */
  silencioDeWebhookDias: number | null;
  /** Intervalo máximo, em dias, entre duas visitas da MESMA linha, no ritmo atual. */
  intervaloDeVisitaDias: number;
}

/** A linha como a varredura a lê, mais o que o predicado precisa do tenant. */
interface LinhaCandidata {
  tenantId: string;
  status: string;
  /**
   * ⚠️ `| undefined` nos campos de data, e não só `| null`.
   *
   * O Prisma devolve `null`, mas o predicado é chamado com o resultado de `select` PARCIAIS —
   * e um campo ausente chega como `undefined`. Tipar só `| null` fazia o `!== null` passar e
   * o `.getTime()` seguinte estourar em runtime, transformando a tela de assinatura em 500.
   * Uma regra que roda dentro de um `GET` não pode presumir a forma da linha que recebe.
   */
  fimDoPeriodo: Date | null | undefined;
  reconciliadoEm: Date | null | undefined;
  tenant: { stripeCustomerId: string | null | undefined };
}

/**
 * A linha parece dessincronizada? — e, se sim, por quê.
 *
 * Pura e com `agora` por parâmetro, pelo mesmo motivo de `derivarEstadoAssinatura`: regra com
 * relógio embutido é regra que o teste não alcança.
 *
 * ⚠️ **O ramo `silencio` é o que torna esta feature honesta**, e ele quase não existiu. Os
 * outros dois só acendem depois de algo visível dar errado — e as duas coisas visíveis são,
 * ambas, do tipo que DEVOLVE acesso (a renovação que não chegou, o pagamento que não liberou).
 * Um webhook perdido que CORTARIA acesso — cancelamento feito no portal, downgrade,
 * cancelamento agendado — não tem sintoma nenhum: o banco fica `ativa` com o período no futuro,
 * os dois primeiros ramos são falsos, e ninguém reclama de continuar usando de graça. Sem o
 * terceiro ramo, a reconciliação consertaria a metade barulhenta e deixaria a silenciosa
 * exatamente onde estava — o que é a assimetria oposta à que o teto do período pago
 * (ajuste A1 da 0005) foi desenhado para ter.
 */
export function suspeitaDa(linha: LinhaCandidata, agora: Date): Suspeita | null {
  if (
    linha.status === "ativa" &&
    linha.fimDoPeriodo &&
    linha.fimDoPeriodo.getTime() < agora.getTime()
  ) {
    return "renovacao_perdida";
  }

  /**
   * ⚠️ `trial`, e não "qualquer coisa que não seja `ativa`". A versão larga arrastava
   * `cancelada` (todo o churn, para sempre) e `suspensa` — que é freio de PLATAFORMA e o
   * contrato declara inalcançável pelo gateway. Gastar chamada ao Stripe com eles é custo
   * garantido para um retorno que não existe.
   */
  if (linha.status === "trial" && Boolean(linha.tenant.stripeCustomerId)) {
    return "pagou_e_nao_liberou";
  }

  if (linha.status === "ativa") {
    const limite = agora.getTime() - env.RECONCILIACAO_DIAS_C * DIA_MS;
    if (!linha.reconciliadoEm || linha.reconciliadoEm.getTime() < limite) {
      return "silencio";
    }
  }

  return null;
}

/**
 * Varre as assinaturas e puxa do Stripe o que estiver desatualizado (0013, fatia B).
 *
 * ## O desenho, em uma frase: RODÍZIO, não predicado
 *
 * A varredura **não** filtra por `suspeitaDa`. Ela visita as linhas em ordem de "quem foi
 * perguntada há mais tempo", limitada por um teto por rodada. O predicado serve à disparada
 * oportunista (onde cada chamada custa latência na tela de alguém) e ao **log** — é ele que
 * explica por que uma rodada corrigiu o que corrigiu.
 *
 * A diferença importa: um predicado perfeito é uma coisa que a gente acha que tem. O rodízio
 * garante que toda linha é visitada em no máximo `linhas / teto × intervalo`, sem depender de
 * ninguém ter previsto a forma da próxima falha — e esse número vai no log de toda rodada, para
 * "dentro de um intervalo declarado" ser uma medida e não uma esperança.
 *
 * ## Invariante 1 — exceção DECLARADA
 *
 * Este é o **terceiro** leitor cross-tenant do sistema (`findMany` sem `tenantId`), depois de
 * `StripeWebhookEvent` e da área administrativa. Como os outros dois, é declarado por escrito
 * (`specs/core/features/0013-…/spec.md` §Invariantes) e não é um router que dispensa
 * `withTenant`: a **escrita** continua sendo linha a linha, pela PK composta, dentro de
 * `RessincronizarAssinaturaService` — que confere o dono antes de tocar em qualquer coisa.
 *
 * ⚠️ E fora do HTTP não existe `withTenant`, então o freio de PLATAFORMA não vem de graça:
 * cada linha passa por `TenantAtivoService`, que é a decisão que o worker de notificação já
 * tinha tomado pelo mesmo motivo.
 */
@injectable()
export class ReconciliarAssinaturasService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject(RessincronizarAssinaturaService)
    private readonly ressincronizar: RessincronizarAssinaturaService,
    @inject(TenantAtivoService) private readonly tenantAtivo: TenantAtivoService,
    @inject(ConvergirCobrancaDoTenantService)
    private readonly convergir: ConvergirCobrancaDoTenantService,
    @inject(AlertarOperacaoService) private readonly alertas: AlertarOperacaoService
  ) {}

  async execute(agora = new Date()): Promise<ResumoRodada> {
    const resumo: ResumoRodada = {
      visitadas: 0,
      corrigidas: 0,
      suspeitas: 0,
      erros: 0,
      puladas: 0,
      convergidas: 0,
      falhasDeConvergencia: 0,
      silencioDeWebhookDias: await this.silencioDeWebhook(agora),
      intervaloDeVisitaDias: 0
    };

    // Sem cobrança configurada não há o que reconciliar — e sair aqui evita um 503 por linha.
    if (!cobrancaConfigurada()) {
      return resumo;
    }

    await this.convergirCobrancas(resumo);

    const candidatas = await this.prisma.subscription.findMany({
      where: {
        moduleKey: MODULO,
        // Quem nunca encostou no Stripe não tem o que ressincronizar. Sem este filtro, a
        // varredura gastaria o teto de cada rodada com tenants em teste puro, e as linhas que
        // importam demorariam a chegar na vez.
        OR: [
          { stripeSubscriptionId: { not: null } },
          { tenant: { stripeCustomerId: { not: null } } }
        ]
      },
      /**
       * O RODÍZIO. ⚠️ `{ sort, nulls }` e não `{ campo: "asc", nulls: "first" }` — o segundo
       * nem compila neste Prisma (`nulls` é chave do CAMPO, não do `orderBy`), e sem o `nulls`
       * o Postgres põe NULL por ÚLTIMO, invertendo a ordem pretendida: as linhas nunca
       * perguntadas, que são as que mais precisam, ficariam no fim da fila.
       */
      orderBy: { reconciliadoEm: { sort: "asc", nulls: "first" } },
      take: env.RECONCILIACAO_TETO,
      select: {
        tenantId: true,
        status: true,
        fimDoPeriodo: true,
        reconciliadoEm: true,
        stripeSubscriptionId: true,
        tenant: { select: { slug: true, stripeCustomerId: true } }
      }
    });

    const cooldown = agora.getTime() - env.RECONCILIACAO_COOLDOWN_MIN * MIN_MS;

    for (const linha of candidatas) {
      if (linha.reconciliadoEm && linha.reconciliadoEm.getTime() > cooldown) {
        resumo.puladas += 1;
        continue;
      }

      // Freio de plataforma: o rodízio de RESSINCRONIZAÇÃO pula o suspenso. A pausa da cobrança dele
      // não depende disto — é o passo próprio `convergirCobrancas`, acima (core/0035).
      if (!(await this.tenantAtivo.execute(linha.tenantId))) {
        resumo.puladas += 1;
        continue;
      }

      if (suspeitaDa(linha, agora) !== null) {
        resumo.suspeitas += 1;
      }
      resumo.visitadas += 1;

      /**
       * ⚠️ Carimba ANTES de chamar, e fora do `try`. Se o carimbo fosse depois do sucesso, uma
       * recusa do Stripe (429, timeout) deixaria a linha sem cooldown, e ela voltaria a ser
       * escolhida na rodada seguinte — martelando o gateway exatamente quando ele já está
       * dizendo "pare".
       */
      await this.marcarPerguntada(linha.tenantId, agora);

      try {
        const desfecho = await this.ressincronizar.execute({
          tenantId: linha.tenantId,
          moduleKey: MODULO
        });
        if (desfecho.resultado === "aplicado") {
          resumo.corrigidas += 1;
        }
        // Estados que EXIGEM gente e não se resolvem sozinhos (core/0035, D7, #73).
        if (
          desfecho.resultado === "customer_divergente" ||
          desfecho.resultado === "sub_de_outra_linha"
        ) {
          this.alertas.execute({
            chave: `reconciliacao:${desfecho.resultado}:${linha.tenantId}`,
            assunto: `Assinatura presa em ${desfecho.resultado}`,
            linhas: [
              `Estabelecimento: ${linha.tenant.slug} (tenant ${linha.tenantId})`,
              "A reconciliação recusou a escrita e vai recusar de novo a cada rodada. Diagnóstico:",
              `pnpm --filter @aurea/api ressincronizar ${linha.tenant.slug}`
            ]
          });
        }
      } catch (erro) {
        // ⚠️ Fail-open POR LINHA: um tenant com problema não pode impedir a reconciliação dos
        // outros. O erro vai para o log da rodada, não para cima.
        resumo.erros += 1;
        console.error(
          `[reconciliacao] ${linha.tenant.slug}: ${(erro as Error).message}`
        );
      }
    }

    resumo.intervaloDeVisitaDias = await this.intervaloDeVisita();
    return resumo;
  }

  /**
   * O passo da COBRANÇA PAUSADA (core/0035, D3 passo 2).
   *
   * Seleciona as linhas em que o espelho diverge do `Tenant.status` — suspenso e não pausada, ou ativo e
   * pausada — e converge cada uma. É o que conserta a falha da alavanca (Stripe fora na hora), a corrida
   * suspender→reativar (R-2) e os tenants suspensos antes desta spec.
   *
   * Invariante 1: varredura de sistema, a mesma exceção declarada da 0013 — seleciona só `{ tenantId }`
   * e não devolve dado a ninguém; a convergência relê tudo por esse id e confere o dono no Stripe.
   *
   * `status: "ativa"` cobre `active`/`trialing`/`past_due` (`STATUS_STRIPE`). A linha morta no Stripe com
   * espelho `ativa` é aplicada pela convergência e sai da seleção (C3). `orderBy` estável para o teto não
   * prender sempre as mesmas linhas na frente de uma que falha.
   */
  private async convergirCobrancas(resumo: ResumoRodada): Promise<void> {
    const divergentes = await this.prisma.subscription.findMany({
      where: {
        moduleKey: MODULO,
        stripeSubscriptionId: { not: null },
        status: "ativa",
        OR: [
          { cobrancaPausada: false, tenant: { status: "suspenso" } },
          { cobrancaPausada: true, tenant: { status: "ativo" } }
        ]
      },
      orderBy: { tenantId: "asc" },
      take: env.RECONCILIACAO_TETO,
      select: { tenantId: true }
    });

    for (const { tenantId } of divergentes) {
      try {
        await this.convergir.execute(tenantId);
        resumo.convergidas += 1;
      } catch (erro) {
        // Fail-open por linha, como o rodízio. Mas aqui a falha é DINHEIRO: suspenso ainda cobrável, ou
        // ativo usando sem pagar — alerta (dedupe de 24 h por tenant).
        resumo.falhasDeConvergencia += 1;
        const mensagem = (erro as Error).message;
        console.error(`[reconciliacao] convergência da cobrança falhou (tenant ${tenantId}): ${mensagem}`);
        this.alertas.execute({
          chave: `convergencia:${tenantId}`,
          assunto: "A pausa da cobrança não convergiu",
          linhas: [
            `Tenant: ${tenantId}`,
            `Erro: ${mensagem}`,
            "Suspenso com cobrança viva, ou ativo com a cobrança pausada. Confira a assinatura no Stripe;",
            "repetir a alavanca (suspender/reativar) pela área administrativa tenta de novo na hora."
          ]
        });
      }
    }
  }

  /** Cooldown + rodízio num carimbo só. Não é registro de sucesso — ver o schema. */
  private async marcarPerguntada(tenantId: string, agora: Date): Promise<void> {
    await this.prisma.subscription.update({
      where: { tenantId_moduleKey: { tenantId, moduleKey: MODULO } },
      data: { reconciliadoEm: agora }
    });
  }

  /**
   * Há quantos dias não chega NENHUM webhook.
   *
   * Mora na rodada, e não no arranque, de propósito: o processo fica dias no ar, então uma
   * checagem no boot é avaliada uma vez e nunca mais. No incidente de 2026-09-24 a api tinha
   * subido em 18/08 — um aviso de boot teria sido impresso naquele dia, quando ainda estava
   * tudo bem, e nunca mais.
   */
  private async silencioDeWebhook(agora: Date): Promise<number | null> {
    const ultimo = await this.prisma.stripeWebhookEvent.findFirst({
      orderBy: { recebidoEm: "desc" },
      select: { recebidoEm: true }
    });
    if (!ultimo) {
      return null;
    }
    return Math.floor((agora.getTime() - ultimo.recebidoEm.getTime()) / DIA_MS);
  }

  /**
   * O número que o critério de aceite exige: em quantos dias, no pior caso, toda linha elegível
   * é visitada. Calculado, não estimado — e logado, para "intervalo declarado" ser verificável
   * por quem lê o log em vez de por quem leu a spec.
   */
  private async intervaloDeVisita(): Promise<number> {
    const elegiveis = await this.prisma.subscription.count({
      where: {
        moduleKey: MODULO,
        OR: [
          { stripeSubscriptionId: { not: null } },
          { tenant: { stripeCustomerId: { not: null } } }
        ]
      }
    });

    const rodadasPorDia = (24 * 60) / env.RECONCILIACAO_INTERVALO_MIN;
    const porDia = env.RECONCILIACAO_TETO * rodadasPorDia;
    return porDia === 0 ? Infinity : Math.ceil(elegiveis / porDia);
  }
}

/** Linha única do log da rodada — é por ela que a dessincronia deixa de ser invisível. */
export function linhaDeLog(r: ResumoRodada): string {
  return (
    `[reconciliacao] visitadas=${r.visitadas} corrigidas=${r.corrigidas} ` +
    `suspeitas=${r.suspeitas} erros=${r.erros} puladas=${r.puladas} ` +
    `convergidas=${r.convergidas} falhasDeConvergencia=${r.falhasDeConvergencia} ` +
    `silencioDeWebhookDias=${r.silencioDeWebhookDias ?? "—"} ` +
    `intervaloDeVisitaDias=${r.intervaloDeVisitaDias}`
  );
}

import { inject, injectable } from "tsyringe";
import type { PrismaClient, SessaoPagamento } from "@prisma/client";
import type Stripe from "stripe";
import { obterStripe } from "../../../../shared/infra/stripe/StripeClient";
import { comChaveDeIdempotencia } from "../../../../shared/infra/stripe/idempotencia";
import type { Relogio } from "../../motor/Relogio";
import { RelerContaStripeService } from "../../../../core/recebimentos/services/RelerContaStripeService";
import {
  CONTESTACAO_BLOQUEIA_INTEGRAL,
  CONTESTACAO_BLOQUEIA_PARCIAL,
  EscritorPagamentoReserva
} from "./EscritorPagamentoReserva";
import {
  ESPERA_FALHA_GENERICA_MS,
  ESPERA_REEMBOLSO_PENDENTE_MS,
  JANELA_REEMBOLSO_POR_SALDO_MS,
  MAX_TENTATIVAS_REEMBOLSO,
  esperaPorSaldoMs
} from "./constantes";
import {
  codigoStripe,
  erroContaInacessivel,
  erroDeContestacao,
  erroDeRequisicaoInvalida,
  erroDeSaldo,
  mensagemStripe
} from "../../../../shared/infra/stripe/errosStripe";

/** O reembolso relido falhou porque a cobrança foi contestada com ele pendente (`Refunds.d.ts`). */
const FALHA_POR_CONTESTACAO = "charge_for_pending_refund_disputed";

export type DesfechoReembolso = "reembolsada" | "pendente" | "adiada" | "falhou" | "nada";

/**
 * Reembolsa INTEGRALMENTE uma sessão `reembolso_pendente` (agendamento/0029, plan T12). Chamado pelo
 * cancelamento do painel (inline, fail-open), pela finalização fora do webhook e pelo job, que retenta.
 *
 * - Valor OMITIDO = integral (preço + taxa). `refund_application_fee: true` em todos os motivos: G1 do gate
 *   (cancelado pelo lojista devolve o 1%) e, nos demais, a falha não foi do cliente. A tarifa do Stripe não
 *   volta (docs.stripe.com/refunds): é custo da conta do lojista (D1).
 * - Antes de criar, LISTA os reembolsos do PaymentIntent e adota um que já exista (um `create` anterior que
 *   estourou o tempo mas foi feito) — achado 11 da api.
 * - A chave de idempotência leva a TENTATIVA: um reembolso que volta `failed` é RESPOSTA DE SUCESSO em cache,
 *   não erro, e uma chave fixa o repetiria por 24 h (rodada 3, N2 do Stripe).
 * - Saldo indisponível (comum logo depois do pagamento) é adiado com espera crescente por até 85 dias; o
 *   cliente vê "em andamento" o tempo todo (achado 3 do Stripe).
 *
 * agendamento/0030:
 * - valor e devolução do 1% vêm da SESSÃO (`reembolsoValorCentavos`, `reembolsoDevolveTarifa`): o cancelamento
 *   pelo cliente pede o preço, sem o 1% (Q1); os motivos da 0029 seguem integrais (valor omitido) com o 1% (G1);
 * - ANTES de qualquer chamada ao Stripe, contestação que bloqueia (aberta/perdida; no parcial, também a consulta)
 *   ⇒ `falharReembolso("contestada")` — um reembolso adiado por saldo não pode sair depois de o cliente contestar,
 *   ou ele receberia duas vezes (guard 1). Com um reembolso já criado (`reembolsoId`), só relê;
 * - disputa e saldo são testados ANTES do ramo genérico `invalid_request` (rev. 2, B1 do Stripe — defeito herdado
 *   da 0029: a recusa do Pix por saldo nunca chegava ao adiamento).
 */
@injectable()
export class ReembolsarSessaoService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject(EscritorPagamentoReserva) private readonly escritor: EscritorPagamentoReserva,
    @inject("Relogio") private readonly relogio: Relogio,
    @inject(RelerContaStripeService) private readonly relerConta: RelerContaStripeService
  ) {}

  async execute({
    tenantId,
    sessaoId,
    timeoutMs
  }: {
    tenantId: string;
    sessaoId: string;
    timeoutMs: number;
  }): Promise<DesfechoReembolso> {
    const sessao = await this.prisma.sessaoPagamento.findFirst({
      where: { id: sessaoId, tenantId, status: "reembolso_pendente" }
    });
    const agora = this.relogio.agora();
    if (!sessao || (sessao.proximaTentativaEm && sessao.proximaTentativaEm > agora)) return "nada";
    if (!sessao.paymentIntentId) {
      console.error(`[pagamentos] reembolso sem PaymentIntent (sessão ${sessao.id}, tenant ${tenantId}).`);
      await this.escritor.falharReembolso(tenantId, sessao.id, "recusado_pelo_stripe");
      return "falhou";
    }

    // 0030 (H7): contestação no NOSSO banco barra o reembolso antes de qualquer chamada — em todos os motivos.
    if (!sessao.reembolsoId && (await this.contestada(tenantId, sessao))) {
      await this.escritor.falharReembolso(tenantId, sessao.id, "contestada");
      return "falhou";
    }

    const stripe = obterStripe();
    const opcoes = { stripeAccount: sessao.stripeContaId, timeout: timeoutMs, maxNetworkRetries: 0 };

    let reembolso: Stripe.Refund;
    let externo = false;
    // Etapa em que o erro aconteceu: só um erro do CREATE significa "talvez já devolvido". Um 404 no
    // `retrieve` não pode virar "reembolsada" nem devolver o 1% sem prova (achado dos testes unitários).
    let etapa: "leitura" | "criacao" = "leitura";
    try {
      if (sessao.reembolsoId) {
        reembolso = await stripe.refunds.retrieve(sessao.reembolsoId, {}, opcoes);
      } else {
        const existente = await this.reembolsoExistente(stripe, sessao, opcoes);
        etapa = "criacao";
        reembolso =
          existente ??
          (await comChaveDeIdempotencia(
            `aurea-reembolso:${sessao.id}:${sessao.reembolsoTentativas}`,
            (idempotencyKey) =>
              stripe.refunds.create(
                {
                  payment_intent: sessao.paymentIntentId!,
                  // 0030: parcial no cancelamento pelo cliente; OMITIDO (= integral) nos demais. Nunca `null`.
                  ...(sessao.reembolsoValorCentavos != null ? { amount: sessao.reembolsoValorCentavos } : {}),
                  refund_application_fee: sessao.reembolsoDevolveTarifa,
                  reason: "requested_by_customer"
                },
                { ...opcoes, idempotencyKey }
              ),
            `reembolso, sessão ${sessao.id}`
          ));
      }
    } catch (erro) {
      if (erroContaInacessivel(erro)) {
        console.error(`[pagamentos] conta inacessível ao reembolsar (sessão ${sessao.id}, tenant ${tenantId}).`);
        // T12: a releitura da 0020 confirma e marca a perda de acesso (best-effort).
        try {
          await this.relerConta.execute({ tenantId, stripeContaId: sessao.stripeContaId, timeoutMs });
        } catch (e) {
          console.warn(`[pagamentos] releitura da conta após account_invalid falhou: ${mensagemStripe(e)}`);
        }
        await this.escritor.falharReembolso(tenantId, sessao.id, "conta_inacessivel");
        return "falhou";
      }
      // 0030: contestação e saldo ANTES do ramo genérico — os dois chegam como `invalid_request_error`.
      if (etapa === "criacao" && erroDeContestacao(erro)) {
        await this.escritor.falharReembolso(tenantId, sessao.id, "contestada");
        return "falhou";
      }
      if (erroDeSaldo(erro)) {
        return this.adiarPorSaldo(sessao, agora);
      }
      if (etapa === "leitura" && sessao.reembolsoId && codigoStripe(erro) === "resource_missing") {
        // O reembolso registrado não existe mais para esta conta: esquece o id e cria outro na próxima.
        await this.escritor.adiarReembolso(tenantId, sessao.id, {
          proximaTentativaEm: agora,
          falha: null,
          zerarReembolsoId: true
        });
        return "adiada";
      }
      if (
        etapa === "criacao" &&
        (codigoStripe(erro) === "charge_already_refunded" || erroDeRequisicaoInvalida(erro))
      ) {
        // Talvez já devolvido (o lojista pelo dashboard, ou um create anterior): lista de novo e adota. Sem
        // reembolso ENCONTRADO não há prova: nada é marcado e o 1% não volta (T2, guard R3-2).
        try {
          const existente = await this.reembolsoExistente(stripe, sessao, opcoes);
          if (!existente) return this.falhaGenerica(sessao, erro, agora);
          reembolso = existente;
          externo = true;
        } catch (erro2) {
          return this.falhaGenerica(sessao, erro2, agora);
        }
      } else {
        return this.falhaGenerica(sessao, erro, agora);
      }
    }

    switch (reembolso.status) {
      case "succeeded": {
        const n = await this.escritor.concluirReembolso(tenantId, sessao.id, {
          reembolsoId: reembolso.id,
          externo,
          agora
        });
        // O 1% volta pelo `refund_application_fee` do NOSSO reembolso; se o adotado não o devolveu, o
        // `DevolverTarifaPlataformaService` confere o `amount_refunded` da tarifa e completa. Só com a
        // conclusão gravada (há um reembolso LIDO no Stripe).
        if (n === 1) await this.escritor.pedirDevolucaoTarifa(tenantId, sessao.id);
        return "reembolsada";
      }
      case "failed":
      case "canceled":
        if (reembolso.failure_reason === "insufficient_funds") {
          return this.adiarPorSaldo(sessao, agora);
        }
        if (reembolso.failure_reason === FALHA_POR_CONTESTACAO) {
          await this.escritor.falharReembolso(tenantId, sessao.id, "contestada");
          return "falhou";
        }
        console.error(
          `[pagamentos] reembolso recusado pelo Stripe (${reembolso.failure_reason ?? "sem motivo"}; sessão ${sessao.id}).`
        );
        await this.escritor.falharReembolso(tenantId, sessao.id, "recusado_pelo_stripe");
        return "falhou";
      default:
        // `pending` / `requires_action`: fecha pelo `refund.updated` ou pelo job.
        await this.escritor.registrarReembolso(
          tenantId,
          sessao.id,
          reembolso.id,
          new Date(agora.getTime() + ESPERA_REEMBOLSO_PENDENTE_MS)
        );
        return "pendente";
    }
  }

  /** 0030: há contestação que bloqueia este pedido (no parcial, a consulta também — rodada 2 do guard)? */
  private async contestada(tenantId: string, sessao: SessaoPagamento): Promise<boolean> {
    const bloqueia =
      sessao.reembolsoValorCentavos != null ? CONTESTACAO_BLOQUEIA_PARCIAL : CONTESTACAO_BLOQUEIA_INTEGRAL;
    const n = await this.prisma.contestacaoPagamento.count({
      where: { tenantId, sessaoId: sessao.id, situacao: { in: [...bloqueia] } }
    });
    return n > 0;
  }

  /**
   * Um reembolso não falho do PaymentIntent que cubra o valor DEVIDO, se existir — o preço na parcial do cliente,
   * o total nos demais (0030). Um reembolso maior feito pelo lojista também cobre.
   */
  private async reembolsoExistente(
    stripe: Stripe,
    sessao: SessaoPagamento,
    opcoes: Stripe.RequestOptions
  ): Promise<Stripe.Refund | null> {
    const lista = await stripe.refunds.list({ payment_intent: sessao.paymentIntentId!, limit: 10 }, opcoes);
    const vivos = lista.data.filter((r) => r.status !== "failed" && r.status !== "canceled");
    const total = vivos.reduce((s, r) => s + r.amount, 0);
    if (total < (sessao.reembolsoValorCentavos ?? sessao.totalCentavos)) return null;
    return vivos.find((r) => r.status !== "succeeded") ?? vivos[0] ?? null;
  }

  private async adiarPorSaldo(sessao: SessaoPagamento, agora: Date): Promise<DesfechoReembolso> {
    const desde = (sessao.pagaEm ?? sessao.reembolsoSolicitadoEm ?? sessao.criadoEm).getTime();
    if (agora.getTime() - desde > JANELA_REEMBOLSO_POR_SALDO_MS) {
      await this.escritor.falharReembolso(sessao.tenantId, sessao.id, "saldo");
      return "falhou";
    }
    await this.escritor.adiarReembolso(sessao.tenantId, sessao.id, {
      proximaTentativaEm: new Date(agora.getTime() + esperaPorSaldoMs(sessao.reembolsoTentativas)),
      falha: "saldo",
      zerarReembolsoId: true
    });
    return "adiada";
  }

  private async falhaGenerica(
    sessao: SessaoPagamento,
    erro: unknown,
    agora: Date
  ): Promise<DesfechoReembolso> {
    console.warn(
      `[pagamentos] falha ao reembolsar (sessão ${sessao.id}, tenant ${sessao.tenantId}): ${mensagemStripe(erro)}`
    );
    if (sessao.reembolsoTentativas + 1 >= MAX_TENTATIVAS_REEMBOLSO) {
      await this.escritor.falharReembolso(sessao.tenantId, sessao.id, "sem_resposta");
      return "falhou";
    }
    await this.escritor.adiarReembolso(sessao.tenantId, sessao.id, {
      proximaTentativaEm: new Date(agora.getTime() + ESPERA_FALHA_GENERICA_MS),
      falha: null,
      zerarReembolsoId: false
    });
    return "adiada";
  }
}

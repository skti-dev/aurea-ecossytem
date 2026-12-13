import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import type Stripe from "stripe";
import { ContaDivergenteError, EscritorContaRecebimento } from "./EscritorContaRecebimento";
import { RelerContaStripeService } from "./RelerContaStripeService";
import {
  TIPOS_EVENTO_PAGAMENTO,
  TOKEN_PROCESSADOR_PAGAMENTO_CONNECT,
  ehEventoDeContestacao,
  objetoIdValido,
  type ProcessadorPagamentoConnect,
  type ResultadoPagamentoConnect,
  type TipoEventoPagamento
} from "../ProcessadorPagamentoConnect";

/** Teto POR CHAMADA no webhook: duas em série (releitura + confirmação) ⇒ 8 s no pior caso. */
export const TIMEOUT_WEBHOOK_MS = 4000;

export type ResultadoConnect =
  | "aplicado"
  | "desconectado"
  | "ignorado"
  | "sem_conta"
  | "conta_divergente"
  | "sem_acesso"
  // agendamento/0029 — eventos de pagamento, decididos pelo processador do módulo.
  | ResultadoPagamentoConnect;

export interface DesfechoConnect {
  resultado: ResultadoConnect;
  tenantId: string | null;
}

/**
 * Processa um evento do webhook CONNECT, já com a assinatura verificada (core/0020, plan T5).
 *
 * INVARIANTE 1 — o estabelecimento sai do NOSSO banco: `ContaRecebimento.stripeContaId =
 * event.account`. O `event.account` é campo do corpo, e só é confiável porque a assinatura foi
 * verificada com o segredo do endpoint de CONTAS CONECTADAS. Nada mais do corpo é usado: nem
 * metadata, nem o `data.object` — a conta é RELIDA no Stripe (plan T3), o que também dispensa
 * qualquer lógica de ordem de eventos.
 */
@injectable()
export class ProcessarEventoConnectService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject(EscritorContaRecebimento) private readonly escritor: EscritorContaRecebimento,
    @inject(RelerContaStripeService) private readonly reler: RelerContaStripeService,
    @inject(TOKEN_PROCESSADOR_PAGAMENTO_CONNECT)
    private readonly pagamentos: ProcessadorPagamentoConnect
  ) {}

  async execute(evento: Stripe.Event): Promise<DesfechoConnect> {
    const conta = evento.account;
    // Evento da PRÓPRIA plataforma no endpoint de contas conectadas: erro de configuração, não
    // nosso problema resolver aqui. Espelha a regra do Billing, que ignora evento COM `account`.
    if (!conta) {
      return { resultado: "sem_conta", tenantId: null };
    }

    /**
     * Conta desconhecida ⇒ nada a escrever. Inclui um caso legítimo e inofensivo: o
     * `account.updated` da conta recém-criada pode chegar ANTES do `vincular` gravar a linha
     * (achado 12 da crítica) — a primeira abertura da tela relê de qualquer forma.
     */
    const linha = await this.prisma.contaRecebimento.findUnique({
      where: { stripeContaId: conta },
      select: { tenantId: true, desconectadaEm: true }
    });
    if (!linha) {
      return { resultado: "sem_conta", tenantId: null };
    }

    // Terminal: não há mais o que ler (e reler daria `account_invalid` em laço).
    if (linha.desconectadaEm) {
      return { resultado: "ignorado", tenantId: linha.tenantId };
    }

    switch (evento.type) {
      case "account.application.deauthorized":
        // core/0041: a data do EVENTO decide se ele é da conexão atual (C12c).
        await this.escritor.desconectar(linha.tenantId, conta, new Date(evento.created * 1000));
        return { resultado: "desconectado", tenantId: linha.tenantId };

      case "account.updated":
      case "capability.updated":
        return { resultado: await this.relerConta(linha.tenantId, conta), tenantId: linha.tenantId };

      default:
        if ((TIPOS_EVENTO_PAGAMENTO as readonly string[]).includes(evento.type)) {
          return {
            resultado: await this.eventoDePagamento(evento, linha.tenantId, conta),
            tenantId: linha.tenantId
          };
        }
        return { resultado: "ignorado", tenantId: linha.tenantId };
    }
  }

  /**
   * agendamento/0029 (plan T8): eventos de PAGAMENTO das contas conectadas. Só o `id` do objeto é lido do
   * corpo (para saber o que reler), com o prefixo amarrado ao tipo; no `charge.refunded`, também o
   * `payment_intent`, e só como pré-filtro no banco. Quem decide é o processador do módulo, que procura no
   * NOSSO banco antes de qualquer chamada ao Stripe e relê o objeto com o `acct_` gravado. As sessões e
   * reembolsos que o próprio lojista faz no dashboard dele morrem em `sem_pagamento`.
   */
  private async eventoDePagamento(
    evento: Stripe.Event,
    tenantId: string,
    conta: string
  ): Promise<ResultadoConnect> {
    const tipo = evento.type as TipoEventoPagamento;
    const objeto = evento.data.object as { id?: unknown; payment_intent?: unknown };
    if (!objetoIdValido(tipo, objeto.id)) {
      return "ignorado";
    }
    const piDoCorpo =
      (tipo === "charge.refunded" || ehEventoDeContestacao(tipo)) &&
      typeof objeto.payment_intent === "string" && /^pi_[A-Za-z0-9_]+$/.test(objeto.payment_intent)
        ? objeto.payment_intent
        : null;
    return this.pagamentos.processar({
      tenantId,
      stripeContaId: conta,
      tipo,
      objetoId: objeto.id,
      paymentIntentDoCorpo: piDoCorpo,
      timeoutMs: TIMEOUT_WEBHOOK_MS
    });
  }

  /**
   * Erro de rede ou timeout PROPAGA: a rota devolve a reivindicação do ledger e o Stripe reentrega.
   * Os desfechos de perda de acesso respondem 200 — reentregar não mudaria nada, e o GET da tela
   * continua relendo.
   */
  private async relerConta(tenantId: string, conta: string): Promise<ResultadoConnect> {
    try {
      const desfecho = await this.reler.execute({
        tenantId,
        stripeContaId: conta,
        timeoutMs: TIMEOUT_WEBHOOK_MS
      });
      return desfecho === "aplicado" ? "aplicado" : "sem_acesso";
    } catch (erro) {
      if (erro instanceof ContaDivergenteError) {
        console.error(`[webhook-connect] ${erro.message} (tenant ${tenantId}).`);
        return "conta_divergente";
      }
      throw erro;
    }
  }
}

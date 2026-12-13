import { inject, injectable } from "tsyringe";
import type {
  MeioPagamento,
  MotivoEncerramentoPagamento,
  MotivoReembolso,
  PagamentoReserva,
  Prisma,
  PrismaClient,
  SessaoPagamento,
  SituacaoContestacao
} from "@prisma/client";
import { MAX_SESSOES_POR_RESERVA } from "./constantes";
import { comTransacaoDeOcupacao, garantirOcupacaoLivre } from "../reservas/ocupacao";

/** Estados de sessão em que ainda pode entrar dinheiro (o QR do Pix incluso). */
export const SESSOES_VIVAS = ["criando", "aberta", "processando"] as const;

/**
 * 0030 (H7): contestação que BLOQUEIA qualquer reembolso automático — o dinheiro já está com o banco/cliente, e
 * devolver de novo pagaria duas vezes. A `consulta` (pré-disputa) só bloqueia o reembolso PARCIAL: o integral a
 * encerra sem tarifa, o parcial não (rodada 2 do guard).
 */
export const CONTESTACAO_BLOQUEIA_INTEGRAL = ["aberta", "perdida"] as const;
export const CONTESTACAO_BLOQUEIA_PARCIAL = ["consulta", "aberta", "perdida"] as const;

export interface DadosContestacao {
  stripeContaId: string;
  stripeDisputeId: string;
  situacao: SituacaoContestacao;
  statusStripe: string;
  motivo: string;
  valorCentavos: number;
  prazoRespostaEm: Date | null;
  abertaEm: Date;
  encerradaEm: Date | null;
}

/** Uma transição condicional não casou (`count 0`): a `$transaction` é desfeita. */
class TransicaoRecusada extends Error {}

type Tx = Prisma.TransactionClient;

export interface DadosConsumidorPagamento {
  nome: string;
  telefone: string;
  email: string;
}

/**
 * O ESCRITOR ÚNICO de `PagamentoReserva` e `SessaoPagamento` (agendamento/0029, plan T2).
 *
 * ⚠️ Desvia do "um `execute()` por serviço" do `apps/api/CLAUDE.md`, como o `EscritorContaRecebimento` da
 * core/0020, e pelo mesmo motivo: é a FRONTEIRA DE ESCRITA de duas tabelas de dinheiro, e o valor dele é
 * ser o único lugar a revisar. O gate `pagamentoWriters.gate.spec.ts` trava que ninguém mais escreve.
 *
 * Regras de todos os métodos:
 * - `tenantId` em TODO `where` (invariante 1);
 * - toda transição é CONDICIONAL no status de origem (`updateMany`; o `count` decide): webhook, tela de
 *   retorno, job e painel concorrem pela mesma linha, e quem chega depois não desfaz o que chegou antes;
 * - transições que tocam reserva E pagamento são UMA `$transaction`, e um `count 0` em qualquer lado a
 *   desfaz (achado 17 da api) — exceto os lados declarados como best-effort.
 */
@injectable()
export class EscritorPagamentoReserva {
  constructor(@inject("PrismaClient") private readonly prisma: PrismaClient) {}

  // -------------------------------------------------------------------------------------------------
  // Pagamento e sessões

  /** Cria o pagamento da reserva. `P2002` (clique duplo) sobe: o chamador relê por `{ tenantId, reservaId }`. */
  abrirPagamento(dados: {
    tenantId: string;
    reservaId: string;
    valorServicosCentavos: number;
    segredoHash: string;
    consumidor: DadosConsumidorPagamento;
    consumidorId: string | null;
    prazoMaximo: Date;
  }): Promise<PagamentoReserva> {
    return this.prisma.pagamentoReserva.create({
      data: {
        tenantId: dados.tenantId,
        reservaId: dados.reservaId,
        valorServicosCentavos: dados.valorServicosCentavos,
        segredoHash: dados.segredoHash,
        consumidorNome: dados.consumidor.nome,
        consumidorTelefone: dados.consumidor.telefone,
        consumidorEmail: dados.consumidor.email,
        consumidorId: dados.consumidorId,
        prazoMaximo: dados.prazoMaximo
      }
    });
  }

  /** O cliente corrige os dados (depois de um 422/503), só sem sessão aberta ou com Pix pendente. */
  async atualizarDados(
    tenantId: string,
    pagamentoId: string,
    consumidor: DadosConsumidorPagamento
  ): Promise<number> {
    const r = await this.prisma.pagamentoReserva.updateMany({
      where: {
        id: pagamentoId,
        tenantId,
        status: "em_andamento",
        sessoes: { none: { status: { in: ["aberta", "processando"] } } }
      },
      data: {
        consumidorNome: consumidor.nome,
        consumidorTelefone: consumidor.telefone,
        consumidorEmail: consumidor.email
      }
    });
    return r.count;
  }

  /**
   * Nova sessão, com o teto de 3 conferido NA MESMA transação (E2). `null` = teto atingido ou pagamento
   * fora de `em_andamento`.
   */
  async novaSessao(dados: {
    tenantId: string;
    pagamentoId: string;
    stripeContaId: string;
    meio: MeioPagamento;
    taxaCentavos: number;
    totalCentavos: number;
    tarifaPlataformaCentavos: number;
    tabelaTarifas: string;
    expiraEm: Date;
    /** 0030 (H2): o prazo de devolução da oferta que abriu esta sessão. */
    prazoReembolsoHoras?: number | null;
  }): Promise<SessaoPagamento | null> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const r = await tx.pagamentoReserva.updateMany({
          where: {
            id: dados.pagamentoId,
            tenantId: dados.tenantId,
            status: "em_andamento",
            sessoesCriadas: { lt: MAX_SESSOES_POR_RESERVA }
          },
          data: { sessoesCriadas: { increment: 1 } }
        });
        if (r.count !== 1) throw new TransicaoRecusada();
        return tx.sessaoPagamento.create({
          data: {
            tenantId: dados.tenantId,
            pagamentoId: dados.pagamentoId,
            stripeContaId: dados.stripeContaId,
            meio: dados.meio,
            taxaCentavos: dados.taxaCentavos,
            totalCentavos: dados.totalCentavos,
            tarifaPlataformaCentavos: dados.tarifaPlataformaCentavos,
            tabelaTarifas: dados.tabelaTarifas,
            expiraEm: dados.expiraEm,
            prazoReembolsoHoras: dados.prazoReembolsoHoras ?? null
          }
        });
      });
    } catch (erro) {
      if (erro instanceof TransicaoRecusada) return null;
      throw erro;
    }
  }

  /** `criando ⇒ aberta`, com o id e a URL do Stripe. */
  async registrarSessao(
    tenantId: string,
    sessaoId: string,
    checkoutSessionId: string,
    checkoutUrl: string
  ): Promise<number> {
    const r = await this.prisma.sessaoPagamento.updateMany({
      where: { id: sessaoId, tenantId, status: "criando" },
      data: { status: "aberta", checkoutSessionId, checkoutUrl }
    });
    return r.count;
  }

  /** `aberta ⇒ processando` (Pix: QR gerado, dinheiro ainda não chegou). */
  async marcarProcessando(
    tenantId: string,
    sessaoId: string,
    dados: { paymentIntentId: string | null; pixExpiraEm: Date | null; pixInstrucoesUrl: string | null }
  ): Promise<number> {
    const r = await this.prisma.sessaoPagamento.updateMany({
      where: { id: sessaoId, tenantId, status: "aberta" },
      data: { status: "processando", ...dados }
    });
    return r.count;
  }

  /**
   * Sessão viva ⇒ `encerrada` (expirada, recusada, substituída, cancelada). Com `liberarReserva`, e se
   * não houver OUTRA sessão viva no pagamento, devolve o horário na hora (`expiraEm = agora`). ⚠️ O lado
   * da reserva é best-effort: `count 0` (reserva já cancelada ou confirmada) NÃO desfaz o encerramento da
   * sessão — senão o job a repescaria para sempre (rodada 2, N5 da api). Troca de meio e "no local" NÃO
   * liberam (achado 3 da api).
   */
  async encerrarSessao(
    tenantId: string,
    sessaoId: string,
    liberarReserva?: { pagamentoId: string; reservaId: string; agora: Date }
  ): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const r = await tx.sessaoPagamento.updateMany({
        where: { id: sessaoId, tenantId, status: { in: [...SESSOES_VIVAS] } },
        data: { status: "encerrada", encerradaEm: liberarReserva?.agora ?? new Date() }
      });
      if (r.count !== 1) return false;
      if (liberarReserva) {
        const outras = await tx.sessaoPagamento.count({
          where: {
            tenantId,
            pagamentoId: liberarReserva.pagamentoId,
            id: { not: sessaoId },
            status: { in: [...SESSOES_VIVAS] }
          }
        });
        if (outras === 0) {
          await tx.reserva.updateMany({
            where: { id: liberarReserva.reservaId, tenantId, status: "hold" },
            data: { expiraEm: liberarReserva.agora }
          });
        }
      }
      return true;
    });
  }

  /**
   * 0037 (#172): devolve o prazo do hold depois de uma falha do `create` — SÓ ENCURTA (`para >= gravado` ⇒ 0, sem
   * escrita). Condicional pelo valor exato que o Iniciar gravou: outra execução que estendeu depois não é tocada. E
   * só sem NENHUMA sessão viva no pagamento (rodada 2, A1): o `gravado` tem resolução de segundo, e outra execução com
   * a trava `pagamento:<id>` perdida pode ter gravado o mesmo valor e ter um Checkout vivo. Não toma a trava da
   * ocupação: encurtar não sobrepõe ninguém (`ESCRITOR_LIBERA_COM_PRAZO` em `ocupacao.gate.spec.ts`, G2c).
   */
  async encurtarPrazoDoHold(d: {
    tenantId: string;
    pagamentoId: string;
    reservaId: string;
    gravado: Date;
    para: Date;
  }): Promise<number> {
    const { tenantId, reservaId, gravado, para } = d;
    if (para.getTime() >= gravado.getTime()) return 0;
    return this.prisma.$transaction(async (tx) => {
      const vivas = await tx.sessaoPagamento.count({
        where: { tenantId, pagamentoId: d.pagamentoId, status: { in: [...SESSOES_VIVAS] } }
      });
      if (vivas > 0) return 0;
      const r = await tx.reserva.updateMany({
        where: { id: reservaId, tenantId, status: "hold", expiraEm: gravado },
        data: { expiraEm: para }
      });
      return r.count;
    });
  }

  /**
   * `em_andamento ⇒ encerrado` (+ motivo). Com `semSessaoViva`, só se não houver sessão viva — a condição
   * vai NO `where` (job de órfãos, rodada 3, R3-6 da api).
   */
  async encerrarPagamento(
    tenantId: string,
    pagamentoId: string,
    motivo: MotivoEncerramentoPagamento,
    semSessaoViva = false
  ): Promise<number> {
    const r = await this.prisma.pagamentoReserva.updateMany({
      where: {
        id: pagamentoId,
        tenantId,
        status: "em_andamento",
        ...(semSessaoViva ? { sessoes: { none: { status: { in: [...SESSOES_VIVAS] } } } } : {})
      },
      data: { status: "encerrado", motivoEncerramento: motivo }
    });
    return r.count;
  }

  // -------------------------------------------------------------------------------------------------
  // Confirmação

  /**
   * Pagou: sessão `aberta|processando ⇒ paga`, pagamento `em_andamento ⇒ pago`, reserva `hold ⇒ confirmada`
   * com os dados do pagamento — numa transação. Sem `tardio`, a reserva precisa estar DENTRO do prazo
   * (`expiraEm > agora`, achado 9 da api); com ele (E3), a reserva vencida é revivida.
   * 0034: as duas formas OCUPAM a agenda — a transação começa pela trava da ocupação, relendo por intervalo (a própria
   * reserva fora). Sobreposição ⇒ `OcupacaoIndisponivel`; trava em disputa ⇒ `OcupacaoEmDisputa` (os dois propagam).
   * `false` = alguma transição não casou (nada foi gravado).
   */
  async confirmarPago(dados: {
    tenantId: string;
    sessaoId: string;
    pagamentoId: string;
    reservaId: string;
    paymentIntentId: string | null;
    consumidor: DadosConsumidorPagamento;
    agora: Date;
    tardio: boolean;
  }): Promise<boolean> {
    return this.emTransacaoDeOcupacao(dados.tenantId, dados.reservaId, dados.agora, async (tx) => {
      await this.exigir(
        tx.sessaoPagamento.updateMany({
          where: { id: dados.sessaoId, tenantId: dados.tenantId, status: { in: ["aberta", "processando"] } },
          data: { status: "paga", paymentIntentId: dados.paymentIntentId, pagaEm: dados.agora }
        })
      );
      await this.exigir(
        tx.pagamentoReserva.updateMany({
          where: { id: dados.pagamentoId, tenantId: dados.tenantId, status: "em_andamento" },
          data: { status: "pago", sessaoPagaId: dados.sessaoId }
        })
      );
      await this.exigir(
        tx.reserva.updateMany({
          where: {
            id: dados.reservaId,
            tenantId: dados.tenantId,
            status: "hold",
            ...(dados.tardio ? {} : { expiraEm: { gt: dados.agora } })
          },
          data: {
            status: "confirmada",
            consumidorNome: dados.consumidor.nome,
            consumidorTelefone: dados.consumidor.telefone,
            consumidorEmail: dados.consumidor.email,
            expiraEm: null
          }
        })
      );
    });
  }

  /**
   * O cliente escolheu "no local" e a reserva já está confirmada, mas o Stripe diz que ele pagou: honra-se
   * o pago sem tocar na reserva. Transição condicional `encerrado(no_local) ⇒ pago` (rodada 2, N10 da api).
   */
  async confirmarPagoSemReserva(dados: {
    tenantId: string;
    sessaoId: string;
    pagamentoId: string;
    paymentIntentId: string | null;
    agora: Date;
  }): Promise<boolean> {
    return this.emTransacao(async (tx) => {
      await this.exigir(
        tx.sessaoPagamento.updateMany({
          where: {
            id: dados.sessaoId,
            tenantId: dados.tenantId,
            status: { in: ["aberta", "processando", "encerrada"] }
          },
          data: { status: "paga", paymentIntentId: dados.paymentIntentId, pagaEm: dados.agora }
        })
      );
      await this.exigir(
        tx.pagamentoReserva.updateMany({
          where: {
            id: dados.pagamentoId,
            tenantId: dados.tenantId,
            status: "encerrado",
            motivoEncerramento: "no_local"
          },
          data: { status: "pago", sessaoPagaId: dados.sessaoId, motivoEncerramento: null }
        })
      );
    });
  }

  /**
   * "Pagar no local" depois de ter tentado pagar: reserva `hold ⇒ confirmada` (dentro do prazo) e
   * pagamento `em_andamento ⇒ encerrado(no_local)`, numa transação (rodada 2, N4 da api; prazo no `where`,
   * rodada 3, R3-3). 0034: ocupa a agenda — começa pela trava da ocupação, como o `confirmarPago`.
   */
  async confirmarNoLocal(dados: {
    tenantId: string;
    pagamentoId: string;
    reservaId: string;
    consumidor: DadosConsumidorPagamento;
    agora: Date;
  }): Promise<boolean> {
    return this.emTransacaoDeOcupacao(dados.tenantId, dados.reservaId, dados.agora, async (tx) => {
      await this.exigir(
        tx.reserva.updateMany({
          where: { id: dados.reservaId, tenantId: dados.tenantId, status: "hold", expiraEm: { gt: dados.agora } },
          data: {
            status: "confirmada",
            consumidorNome: dados.consumidor.nome,
            consumidorTelefone: dados.consumidor.telefone,
            consumidorEmail: dados.consumidor.email,
            expiraEm: null
          }
        })
      );
      await this.exigir(
        tx.pagamentoReserva.updateMany({
          where: { id: dados.pagamentoId, tenantId: dados.tenantId, status: "em_andamento" },
          data: { status: "encerrado", motivoEncerramento: "no_local" }
        })
      );
    });
  }

  // -------------------------------------------------------------------------------------------------
  // Reembolso

  /**
   * Devolve o dinheiro de uma sessão que NÃO confirmou a reserva (E3, divergência, sessão substituída,
   * tenant suspenso, reserva cancelada no meio). ⚠️ NUNCA a partir de `paga` — senão uma reserva
   * confirmada ficaria com o dinheiro devolvido (achado 6 da api). Os lados da reserva e do pagamento
   * são best-effort: a devolução vale de qualquer forma.
   */
  async devolverSessao(dados: {
    tenantId: string;
    sessaoId: string;
    motivo: MotivoReembolso;
    paymentIntentId: string | null;
    agora: Date;
    cancelarReserva?: { reservaId: string };
    encerrarPagamento?: { pagamentoId: string; motivo: MotivoEncerramentoPagamento };
  }): Promise<boolean> {
    return this.emTransacao(async (tx) => {
      await this.exigir(
        tx.sessaoPagamento.updateMany({
          where: {
            id: dados.sessaoId,
            tenantId: dados.tenantId,
            status: { in: ["aberta", "processando", "encerrada"] }
          },
          data: {
            status: "reembolso_pendente",
            motivoReembolso: dados.motivo,
            paymentIntentId: dados.paymentIntentId,
            reembolsoSolicitadoEm: dados.agora,
            proximaTentativaEm: null
          }
        })
      );
      if (dados.cancelarReserva) {
        await tx.reserva.updateMany({
          where: { id: dados.cancelarReserva.reservaId, tenantId: dados.tenantId, status: "hold" },
          data: { status: "cancelada", expiraEm: null }
        });
      }
      if (dados.encerrarPagamento) {
        await tx.pagamentoReserva.updateMany({
          where: { id: dados.encerrarPagamento.pagamentoId, tenantId: dados.tenantId, status: "em_andamento" },
          data: { status: "encerrado", motivoEncerramento: dados.encerrarPagamento.motivo }
        });
      }
    });
  }

  /**
   * O lojista cancela uma reserva paga (D6): reserva `≠ cancelada ⇒ cancelada` e sessão `paga ⇒
   * reembolso_pendente(cancelada_pelo_estabelecimento)`, na MESMA transação — o cancelamento nunca fica sem
   * o pedido de reembolso registrado (critério 18). `false` = alguma transição não casou.
   */
  async solicitarReembolsoDoPago(dados: {
    tenantId: string;
    reservaId: string;
    sessaoId: string;
    agora: Date;
  }): Promise<boolean> {
    return this.emTransacao(async (tx) => {
      await this.exigir(
        tx.reserva.updateMany({
          where: { id: dados.reservaId, tenantId: dados.tenantId, status: { not: "cancelada" } },
          data: { status: "cancelada", expiraEm: null }
        })
      );
      await this.exigir(
        tx.sessaoPagamento.updateMany({
          where: {
            id: dados.sessaoId,
            tenantId: dados.tenantId,
            status: "paga",
            // 0030 (H7): com contestação aberta/perdida o lojista cancela SEM reembolso (o chamador decide antes;
            // este filtro é a defesa na corrida com o webhook).
            contestacoes: {
              none: { tenantId: dados.tenantId, situacao: { in: [...CONTESTACAO_BLOQUEIA_INTEGRAL] } }
            }
          },
          data: {
            status: "reembolso_pendente",
            motivoReembolso: "cancelada_pelo_estabelecimento",
            reembolsoSolicitadoEm: dados.agora,
            proximaTentativaEm: null
          }
        })
      );
    });
  }

  /**
   * 0030 — o CLIENTE cancela dentro do prazo (D6): reserva `confirmada ⇒ cancelada` e sessão `paga ⇒
   * reembolso_pendente(cancelada_pelo_cliente)` com o valor PARCIAL (o preço) e a devolução do 1% decidida no gate
   * (Q1), na MESMA transação. Qualquer contestação que bloqueie o parcial (inclusive `consulta`) desfaz. O valor sai
   * da prévia do servidor, nunca do corpo da requisição. `false` = alguma transição não casou.
   */
  async cancelarPeloCliente(dados: {
    tenantId: string;
    reservaId: string;
    sessaoId: string;
    reembolsoValorCentavos: number;
    devolveTarifa: boolean;
    agora: Date;
  }): Promise<boolean> {
    return this.emTransacao(async (tx) => {
      await this.exigir(
        tx.reserva.updateMany({
          where: { id: dados.reservaId, tenantId: dados.tenantId, status: "confirmada" },
          data: { status: "cancelada", expiraEm: null }
        })
      );
      await this.exigir(
        tx.sessaoPagamento.updateMany({
          where: {
            id: dados.sessaoId,
            tenantId: dados.tenantId,
            status: "paga",
            contestacoes: {
              none: { tenantId: dados.tenantId, situacao: { in: [...CONTESTACAO_BLOQUEIA_PARCIAL] } }
            }
          },
          data: {
            status: "reembolso_pendente",
            motivoReembolso: "cancelada_pelo_cliente",
            reembolsoValorCentavos: dados.reembolsoValorCentavos,
            reembolsoDevolveTarifa: dados.devolveTarifa,
            reembolsoSolicitadoEm: dados.agora,
            proximaTentativaEm: null
          }
        })
      );
    });
  }

  /**
   * 0030 — reserva paga cancelada SEM devolução (fora do prazo, ou com contestação): só a reserva muda; a sessão
   * continua `paga`. Transição condicional (o `aoCancelar` sai uma vez). Devolve o `count`.
   */
  async cancelarPagoSemReembolso(tenantId: string, reservaId: string): Promise<number> {
    const r = await this.prisma.reserva.updateMany({
      where: { id: reservaId, tenantId, status: { not: "cancelada" } },
      data: { status: "cancelada", expiraEm: null }
    });
    return r.count;
  }

  /**
   * 0050 — devolução de CORTESIA pelo dono: sessão `paga ⇒ reembolso_pendente(cortesia)` com o valor escolhido, numa
   * reserva JÁ cancelada sem devolução. Um `updateMany` só, com tudo no `where` (a reserva e o pagamento pela relação,
   * sempre com `tenantId`):
   * - a sessão é a PAGA do pagamento desta reserva (`sessaoPagaId`), ainda sem reembolso e com `payment_intent`;
   * - a reserva está `cancelada` (estado final: não volta);
   * - NENHUMA contestação, em qualquer situação (AJ-2: a consulta bloqueia o parcial; a reserva cancelada com contestação
   *   depois ganha/encerrada foi cancelada pelo próprio lojista sem devolver de propósito);
   * - o teto (o preço dos serviços, limitado ao total pago) também aqui, além do serviço (defesa em profundidade).
   * A taxa e o 1% não voltam (`reembolsoDevolveTarifa: false`, C2/C3). `false` = não casou (segundo clique, corrida).
   */
  async devolverCortesia(dados: {
    tenantId: string;
    reservaId: string;
    sessaoId: string;
    valorCentavos: number;
    agora: Date;
  }): Promise<boolean> {
    if (!dados.tenantId) throw new Error("tenantId obrigatório para a devolução de cortesia.");
    if (!Number.isInteger(dados.valorCentavos) || dados.valorCentavos < 1) {
      throw new Error("valor da devolução de cortesia inválido.");
    }
    const r = await this.prisma.sessaoPagamento.updateMany({
      where: {
        id: dados.sessaoId,
        tenantId: dados.tenantId,
        status: "paga",
        reembolsoId: null,
        paymentIntentId: { not: null },
        totalCentavos: { gte: dados.valorCentavos },
        pagamento: {
          tenantId: dados.tenantId,
          reservaId: dados.reservaId,
          status: "pago",
          sessaoPagaId: dados.sessaoId,
          valorServicosCentavos: { gte: dados.valorCentavos },
          reserva: { tenantId: dados.tenantId, status: "cancelada" }
        },
        contestacoes: { none: { tenantId: dados.tenantId } }
      },
      data: {
        status: "reembolso_pendente",
        motivoReembolso: "cortesia",
        reembolsoValorCentavos: dados.valorCentavos,
        reembolsoDevolveTarifa: false,
        reembolsoSolicitadoEm: dados.agora,
        proximaTentativaEm: null
      }
    });
    return r.count === 1;
  }

  async registrarReembolso(
    tenantId: string,
    sessaoId: string,
    reembolsoId: string,
    proximaTentativaEm: Date
  ): Promise<number> {
    const r = await this.prisma.sessaoPagamento.updateMany({
      where: { id: sessaoId, tenantId, status: "reembolso_pendente" },
      data: { reembolsoId, proximaTentativaEm }
    });
    return r.count;
  }

  /**
   * Tenta de novo mais tarde. Incrementa a tentativa — que entra na chave de idempotência do reembolso
   * (rodada 3, N2 do Stripe) — e, se o reembolso anterior FALHOU, zera o `reembolsoId` para a próxima
   * rodada criar outro.
   */
  async adiarReembolso(
    tenantId: string,
    sessaoId: string,
    dados: { proximaTentativaEm: Date; falha: string | null; zerarReembolsoId: boolean }
  ): Promise<number> {
    const r = await this.prisma.sessaoPagamento.updateMany({
      where: { id: sessaoId, tenantId, status: "reembolso_pendente" },
      data: {
        reembolsoTentativas: { increment: 1 },
        proximaTentativaEm: dados.proximaTentativaEm,
        reembolsoFalha: dados.falha,
        ...(dados.zerarReembolsoId ? { reembolsoId: null } : {})
      }
    });
    return r.count;
  }

  async concluirReembolso(
    tenantId: string,
    sessaoId: string,
    dados: { reembolsoId: string; externo: boolean; agora: Date }
  ): Promise<number> {
    const r = await this.prisma.sessaoPagamento.updateMany({
      where: { id: sessaoId, tenantId, status: "reembolso_pendente" },
      data: {
        status: "reembolsada",
        reembolsoId: dados.reembolsoId,
        reembolsoExterno: dados.externo,
        reembolsadaEm: dados.agora,
        reembolsoFalha: null,
        proximaTentativaEm: null
      }
    });
    return r.count;
  }

  /** Desistiu: o lojista reembolsa pelo Stripe (aviso na Agenda). Zera o `reembolsoId` (rodada 3, R3-8). */
  async falharReembolso(tenantId: string, sessaoId: string, falha: string): Promise<number> {
    const r = await this.prisma.sessaoPagamento.updateMany({
      where: { id: sessaoId, tenantId, status: "reembolso_pendente" },
      data: {
        status: "reembolso_falhou",
        reembolsoFalha: falha,
        reembolsoId: null,
        proximaTentativaEm: null,
        reembolsoFalhouEm: new Date()
      }
    });
    return r.count;
  }

  /** Um reembolso `succeeded` falhou depois (até 30 dias): volta a pendente, com chave nova. */
  async reembolsoFalhouDepois(tenantId: string, sessaoId: string, agora: Date): Promise<number> {
    const r = await this.prisma.sessaoPagamento.updateMany({
      where: { id: sessaoId, tenantId, status: "reembolsada", reembolsoExterno: false },
      data: {
        status: "reembolso_pendente",
        reembolsoId: null,
        reembolsadaEm: null,
        reembolsoTentativas: { increment: 1 },
        proximaTentativaEm: agora
      }
    });
    return r.count;
  }

  /**
   * O lojista reembolsou pelo Stripe dele (adotado pela `refunds.list` ou lido do `charge.refunded`). Só
   * sem reembolso nosso registrado (rodada 3, N9 da api).
   */
  async reembolsoExterno(
    tenantId: string,
    sessaoId: string,
    dados: { reembolsoId: string | null; agora: Date; integral?: boolean }
  ): Promise<number> {
    const r = await this.prisma.sessaoPagamento.updateMany({
      where: {
        id: sessaoId,
        tenantId,
        status: { in: ["paga", "reembolso_pendente", "reembolso_falhou"] },
        reembolsoId: null
      },
      data: {
        status: "reembolsada",
        reembolsoExterno: true,
        reembolsoId: dados.reembolsoId,
        reembolsadaEm: dados.agora,
        proximaTentativaEm: null,
        // 0030 (M7 da api): o lojista devolveu TUDO sobre um pedido parcial ⇒ o resumo e o e-mail dizem integral.
        ...(dados.integral ? { reembolsoValorCentavos: null } : {})
      }
    });
    return r.count;
  }

  /**
   * O dono DECLARA "já devolvi pelo Stripe" com a conta inacessível (nenhum evento chega). Fica registrado
   * quem e quando. ⚠️ NUNCA marca a devolução do 1%: declaração sem prova não move dinheiro da plataforma
   * (guard R3-2).
   */
  async reembolsoManual(
    tenantId: string,
    sessaoId: string,
    dados: { userId: string; agora: Date }
  ): Promise<number> {
    const r = await this.prisma.sessaoPagamento.updateMany({
      where: { id: sessaoId, tenantId, status: "reembolso_falhou" },
      data: {
        status: "reembolsada",
        reembolsoExterno: true,
        reembolsoDeclaradoPor: dados.userId,
        reembolsoDeclaradoEm: dados.agora,
        reembolsadaEm: dados.agora
      }
    });
    return r.count;
  }

  /** O 1% da plataforma é devido de volta (só com reembolso LIDO no Stripe). O job retenta. */
  async pedirDevolucaoTarifa(tenantId: string, sessaoId: string): Promise<number> {
    const r = await this.prisma.sessaoPagamento.updateMany({
      // Só numa sessão REEMBOLSADA: o 1% nunca volta com o reembolso do cliente ainda pendente.
      // 0030: e nunca num reembolso PARCIAL (o complemento devolveria a tarifa inteira) nem num pedido que não
      // devolve a tarifa (Q1).
      where: {
        id: sessaoId,
        tenantId,
        status: "reembolsada",
        tarifaPlataformaDevolvidaEm: null,
        reembolsoValorCentavos: null,
        reembolsoDevolveTarifa: true
      },
      data: { tarifaPlataformaPendente: true }
    });
    return r.count;
  }

  async concluirDevolucaoTarifa(tenantId: string, sessaoId: string, agora: Date): Promise<number> {
    const r = await this.prisma.sessaoPagamento.updateMany({
      where: { id: sessaoId, tenantId, tarifaPlataformaPendente: true },
      data: { tarifaPlataformaPendente: false, tarifaPlataformaDevolvidaEm: agora }
    });
    return r.count;
  }

  // -------------------------------------------------------------------------------------------------
  // Contestação (0030)

  /**
   * Grava/atualiza a contestação pela disputa RELIDA. `create`; já existindo (P2002), `updateMany` com `tenantId` E
   * `sessaoId` no `where` — a disputa de outra sessão ou outro estabelecimento nunca é tocada. Fora de transação de
   * propósito (o Postgres aborta a transação depois de um P2002). Devolve se gravou.
   */
  async registrarContestacao(
    tenantId: string,
    sessaoId: string,
    dados: DadosContestacao,
    agora: Date
  ): Promise<boolean> {
    try {
      await this.prisma.contestacaoPagamento.create({
        data: { tenantId, sessaoId, ...dados, verificadoEm: agora }
      });
      return true;
    } catch (erro) {
      if ((erro as { code?: string }).code !== "P2002") throw erro;
    }
    const r = await this.prisma.contestacaoPagamento.updateMany({
      where: { stripeDisputeId: dados.stripeDisputeId, tenantId, sessaoId },
      data: {
        situacao: dados.situacao,
        statusStripe: dados.statusStripe,
        motivo: dados.motivo,
        valorCentavos: dados.valorCentavos,
        prazoRespostaEm: dados.prazoRespostaEm,
        // Encerrada de novo ⇒ não move a data; reaberta ⇒ limpa.
        ...(dados.encerradaEm ? {} : { encerradaEm: null }),
        verificadoEm: agora
      }
    });
    if (r.count === 1 && dados.encerradaEm) {
      await this.prisma.contestacaoPagamento.updateMany({
        where: { stripeDisputeId: dados.stripeDisputeId, tenantId, sessaoId, encerradaEm: null },
        data: { encerradaEm: dados.encerradaEm }
      });
    }
    return r.count === 1;
  }

  async carimbarContestacao(tenantId: string, contestacaoId: string, agora: Date): Promise<void> {
    await this.prisma.contestacaoPagamento.updateMany({
      where: { id: contestacaoId, tenantId },
      data: { verificadoEm: agora }
    });
  }

  /**
   * Disputa ganha/encerrada: a devolução que ela travou volta a andar, com tentativa nova. Só a falha `contestada`,
   * e só sem contestação aberta/perdida restante (rodada 2 do guard).
   */
  async reabrirReembolso(tenantId: string, sessaoId: string, agora: Date): Promise<number> {
    const r = await this.prisma.sessaoPagamento.updateMany({
      where: {
        id: sessaoId,
        tenantId,
        status: "reembolso_falhou",
        reembolsoFalha: "contestada",
        contestacoes: { none: { tenantId, situacao: { in: [...CONTESTACAO_BLOQUEIA_INTEGRAL] } } }
      },
      data: {
        status: "reembolso_pendente",
        reembolsoFalha: null,
        reembolsoFalhouEm: null,
        reembolsoTentativas: { increment: 1 },
        proximaTentativaEm: agora
      }
    });
    return r.count;
  }

  /** Disputa perdida: o cliente já recebeu pelo banco; a falha sai das pendências. */
  async encerrarFalhaPorContestacaoPerdida(tenantId: string, sessaoId: string): Promise<number> {
    const r = await this.prisma.sessaoPagamento.updateMany({
      where: { id: sessaoId, tenantId, status: "reembolso_falhou", reembolsoFalha: "contestada" },
      data: { reembolsoFalha: "contestacao_perdida" }
    });
    return r.count;
  }

  /**
   * #136: reivindica o envio do e-mail "pagamento devolvido". `true` = esta chamada ganhou (exatamente uma vez por
   * sessão; a marca vem ANTES de enfileirar — perder um aviso é melhor que mandar dois).
   */
  async marcarDevolucaoAvisada(tenantId: string, sessaoId: string, agora: Date): Promise<boolean> {
    const r = await this.prisma.sessaoPagamento.updateMany({
      where: { id: sessaoId, tenantId, status: "reembolsada", devolucaoAvisadaEm: null },
      data: { devolucaoAvisadaEm: agora }
    });
    return r.count === 1;
  }

  // -------------------------------------------------------------------------------------------------
  // Carimbos

  /** Cooldown da releitura pela situação. `true` = esta requisição ganhou a vez (molde da 0020). */
  async reivindicarVerificacao(
    tenantId: string,
    pagamentoId: string,
    limite: Date,
    agora: Date
  ): Promise<boolean> {
    const r = await this.prisma.pagamentoReserva.updateMany({
      where: {
        id: pagamentoId,
        tenantId,
        OR: [{ verificadoEm: null }, { verificadoEm: { lt: limite } }]
      },
      data: { verificadoEm: agora }
    });
    return r.count === 1;
  }

  /** O job carimba ANTES de processar: as mesmas 50 linhas não voltam em toda rodada (achado 12 da api). */
  async carimbarSessao(tenantId: string, sessaoId: string, agora: Date): Promise<void> {
    await this.prisma.sessaoPagamento.updateMany({
      where: { id: sessaoId, tenantId },
      data: { verificadoEm: agora }
    });
  }

  async carimbarPagamento(tenantId: string, pagamentoId: string, agora: Date): Promise<void> {
    await this.prisma.pagamentoReserva.updateMany({
      where: { id: pagamentoId, tenantId },
      data: { verificadoEm: agora }
    });
  }

  // -------------------------------------------------------------------------------------------------
  // Eliminação dos dados do cliente (0046)

  /**
   * Apaga os dados do cliente dos pagamentos, a pedido dele (agendamento/0046, C6). Nome, telefone e e-mail viram texto
   * vazio (as colunas são obrigatórias) e o vínculo com a sessão do consumidor sai. Não muda status, valores, sessões
   * nem contestações: o registro do dinheiro fica.
   *
   * ⚠️ Único método público que recebe a `tx` do CHAMADOR: a eliminação é uma transação só (D3 da spec). Só o
   * `EliminarClienteService` chama (`eliminacao.gate.spec.ts`, G3 do guard). `tenantId` vazio lança antes de qualquer
   * chamada (G1); lista vazia não escreve.
   */
  async anonimizarConsumidor(tx: Tx, d: { tenantId: string; pagamentoIds: string[] }): Promise<number> {
    if (!d.tenantId) throw new Error("tenantId obrigatório para anonimizar pagamentos.");
    if (d.pagamentoIds.length === 0) return 0;
    const r = await tx.pagamentoReserva.updateMany({
      where: { tenantId: d.tenantId, id: { in: d.pagamentoIds } },
      data: { consumidorNome: "", consumidorTelefone: "", consumidorEmail: "", consumidorId: null }
    });
    return r.count;
  }

  // -------------------------------------------------------------------------------------------------

  /**
   * 0034 — transação de um método que OCUPA a agenda: `comTransacaoDeOcupacao` (READ COMMITTED, repetida em disputa),
   * e o 1º passo é a trava da ocupação sobre os itens da reserva, lidos aqui com `tenantId`. Os itens de um hold não
   * mudam (o único que move item é o reagendar, que exige `confirmada`). `TransicaoRecusada` ⇒ `false`, como no
   * `emTransacao`; os erros da ocupação propagam.
   */
  private async emTransacaoDeOcupacao(
    tenantId: string,
    reservaId: string,
    agora: Date,
    corpo: (tx: Tx) => Promise<void>
  ): Promise<boolean> {
    try {
      await comTransacaoDeOcupacao(this.prisma, { tenantId, reservaId }, async (tx) => {
        const itens = await tx.reservaServico.findMany({
          where: { tenantId, reservaId },
          select: { profissionalId: true, inicio: true, fim: true }
        });
        // Reserva sem itens (ou de outro tenant): nada a travar — a transição condicional abaixo decide (`count 0`).
        if (itens.length > 0) {
          await garantirOcupacaoLivre(tx, { tenantId, agora, itens, ignorar: { reservaId } });
        }
        await corpo(tx);
      });
      return true;
    } catch (erro) {
      if (erro instanceof TransicaoRecusada) return false;
      throw erro;
    }
  }

  private async emTransacao(corpo: (tx: Tx) => Promise<void>): Promise<boolean> {
    try {
      await this.prisma.$transaction(async (tx) => {
        await corpo(tx);
      });
      return true;
    } catch (erro) {
      if (erro instanceof TransicaoRecusada) return false;
      throw erro;
    }
  }

  private async exigir(p: Promise<{ count: number }>): Promise<void> {
    const r = await p;
    if (r.count !== 1) throw new TransicaoRecusada();
  }
}

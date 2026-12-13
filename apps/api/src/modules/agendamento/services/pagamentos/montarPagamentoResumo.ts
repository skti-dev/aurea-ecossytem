import type { PrismaClient, SituacaoContestacao, StatusSessaoPagamento } from "@prisma/client";
import type { ContestacaoResumo, PagamentoResumo, SituacaoPagamentoResumo } from "@aurea/contracts";
import { instanteISO } from "../../motor/tempo";
import { CONTESTACAO_BLOQUEIA_INTEGRAL } from "./EscritorPagamentoReserva";

/** Quem vai ler o resumo: o cliente final (agendar) ou o estabelecimento (painel). */
export type VisaoPagamento = "cliente" | "painel";

/** Sessões que contam para o resumo: a paga e as devolvidas. As demais nunca moveram dinheiro. */
export const COM_DINHEIRO: StatusSessaoPagamento[] = [
  "paga",
  "reembolso_pendente",
  "reembolsada",
  "reembolso_falhou"
];

/** O contexto que a 0030 acrescenta à tabela: devolução parcial, reserva cancelada e contestação. */
export interface ContextoResumo {
  /** A devolução pedida é parcial (`reembolsoValorCentavos` não nulo). */
  parcial: boolean;
  /** A reserva está cancelada. */
  reservaCancelada: boolean;
  /** Há contestação aberta ou perdida na sessão. */
  contestado: boolean;
}

const SEM_CONTEXTO: ContextoResumo = { parcial: false, reservaCancelada: false, contestado: false };

/**
 * Tabela pura: status da sessão × visão (× contexto, 0030) ⇒ situação mostrada. Para o CLIENTE, `reembolso_falhou`
 * sai como "em andamento" (ele não tem o que fazer com "falhou"); para o PAINEL, como está, e o lojista é orientado.
 *
 * 0030 (T10), nesta ordem: `paga` + reserva cancelada + contestação ⇒ `contestado` (as duas visões); `paga` + reserva
 * cancelada ⇒ `sem_devolucao` (fora do prazo); `reembolsada` + parcial ⇒ `reembolsado_parcial`. Numa reserva ATIVA
 * contestada a situação segue `pago` — o selo vem do campo `contestacao`.
 */
export function situacaoDoResumo(
  status: StatusSessaoPagamento,
  visao: VisaoPagamento,
  ctx: ContextoResumo = SEM_CONTEXTO
): SituacaoPagamentoResumo | null {
  switch (status) {
    case "paga":
      if (ctx.reservaCancelada) return ctx.contestado ? "contestado" : "sem_devolucao";
      return "pago";
    case "reembolso_pendente":
      return "reembolso_em_andamento";
    case "reembolsada":
      return ctx.parcial ? "reembolsado_parcial" : "reembolsado";
    case "reembolso_falhou":
      return visao === "painel" ? "reembolso_falhou" : "reembolso_em_andamento";
    default:
      return null;
  }
}

/** Quanto volta (ou voltou): o pedido parcial, ou o total. Só nos estados de devolução. */
export function valorDevolvido(
  status: StatusSessaoPagamento,
  reembolsoValorCentavos: number | null,
  totalCentavos: number
): number | null {
  if (status === "reembolso_pendente" || status === "reembolso_falhou" || status === "reembolsada") {
    return reembolsoValorCentavos ?? totalCentavos;
  }
  return null;
}

/** Os campos de sessão que o resumo usa. */
export const SELECT_SESSAO_RESUMO = {
  id: true,
  status: true,
  meio: true,
  taxaCentavos: true,
  totalCentavos: true,
  reembolsoValorCentavos: true
} as const;

export interface ContestacaoLida {
  situacao: SituacaoContestacao;
  prazoRespostaEm: Date | null;
}

/** Monta o resumo de uma sessão já lida (usado pela reserva e pela lista de pagamentos). */
export function resumirSessao(
  sessao: {
    status: StatusSessaoPagamento;
    meio: PagamentoResumo["meio"];
    taxaCentavos: number;
    totalCentavos: number;
    reembolsoValorCentavos: number | null;
  },
  dados: {
    valorServicosCentavos: number;
    reservaCancelada: boolean;
    contestacao: ContestacaoLida | null;
    visao: VisaoPagamento;
    tz: string;
  }
): PagamentoResumo | null {
  const contestado =
    dados.contestacao !== null &&
    (CONTESTACAO_BLOQUEIA_INTEGRAL as readonly string[]).includes(dados.contestacao.situacao);
  const situacao = situacaoDoResumo(sessao.status, dados.visao, {
    parcial: sessao.reembolsoValorCentavos != null,
    reservaCancelada: dados.reservaCancelada,
    contestado
  });
  if (!situacao) return null;
  return {
    situacao,
    meio: sessao.meio,
    valorServicosCentavos: dados.valorServicosCentavos,
    taxaCentavos: sessao.taxaCentavos,
    totalCentavos: sessao.totalCentavos,
    valorDevolvidoCentavos: valorDevolvido(sessao.status, sessao.reembolsoValorCentavos, sessao.totalCentavos),
    contestacao:
      dados.visao === "painel" && dados.contestacao ? contestacaoResumo(dados.contestacao, dados.tz) : null
  };
}

export function contestacaoResumo(c: ContestacaoLida, tz: string): ContestacaoResumo {
  return {
    situacao: c.situacao,
    prazoRespostaEm: c.prazoRespostaEm ? instanteISO(c.prazoRespostaEm.getTime(), tz) : null
  };
}

/**
 * O pagamento online de uma reserva como as telas o mostram (agendamento/0029; 0030). Nunca carrega id do Stripe
 * nem o hash do segredo. INVARIANTE 1: lido SEMPRE por `{ reservaId, tenantId }`, e as sessões, a reserva e a
 * contestação também com `tenantId` (guard R2-8: as FKs não amarram o tenant).
 *
 * Qual sessão: a que pagou a reserva (`sessaoPagaId`); sem ela, a devolvida mais recente (reserva que o
 * estabelecimento cancelou enquanto o cliente pagava). `null` = não pago online.
 *
 * `tz` só é usado no prazo da contestação (visão do painel).
 */
export async function lerPagamentoResumo(
  prisma: PrismaClient,
  tenantId: string,
  reservaId: string,
  visao: VisaoPagamento,
  tz = "America/Sao_Paulo"
): Promise<PagamentoResumo | null> {
  const pagamento = await prisma.pagamentoReserva.findFirst({
    where: { reservaId, tenantId },
    select: {
      valorServicosCentavos: true,
      sessaoPagaId: true,
      sessoes: {
        where: { tenantId, status: { in: COM_DINHEIRO } },
        orderBy: { criadoEm: "desc" },
        select: SELECT_SESSAO_RESUMO
      }
    }
  });
  if (!pagamento || pagamento.sessoes.length === 0) return null;

  const sessao =
    pagamento.sessoes.find((s) => s.id === pagamento.sessaoPagaId) ?? pagamento.sessoes[0]!;
  const [reserva, contestacao] = await Promise.all([
    prisma.reserva.findFirst({ where: { id: reservaId, tenantId }, select: { status: true } }),
    prisma.contestacaoPagamento.findFirst({
      where: { tenantId, sessaoId: sessao.id },
      orderBy: { criadoEm: "desc" },
      select: { situacao: true, prazoRespostaEm: true }
    })
  ]);

  return resumirSessao(sessao, {
    valorServicosCentavos: pagamento.valorServicosCentavos,
    reservaCancelada: reserva?.status === "cancelada",
    contestacao,
    visao,
    tz
  });
}

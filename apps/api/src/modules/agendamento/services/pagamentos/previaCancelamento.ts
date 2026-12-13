import type { PrismaClient } from "@prisma/client";
import { PRAZO_REEMBOLSO_HORAS, type PreviaCancelamento } from "@aurea/contracts";
import { instanteISO } from "../../motor/tempo";
import { CONTESTACAO_BLOQUEIA_PARCIAL } from "./EscritorPagamentoReserva";

const HORA_MS = 60 * 60 * 1000;

/** A prévia antes de virar contrato (datas como `Date`). */
export type Previa =
  | { tipo: "com_devolucao"; reembolsoCentavos: number; taxaRetidaCentavos: number; prazoAte: Date }
  | { tipo: "fora_do_prazo"; reembolsoCentavos: 0; taxaRetidaCentavos: 0; prazoAte: Date }
  | { tipo: "contestado"; reembolsoCentavos: 0; taxaRetidaCentavos: 0; prazoAte: null };

/**
 * O que acontece com o dinheiro se o CLIENTE cancelar agora (agendamento/0030, H3–H5, D6). Pura.
 *
 * - contestação que bloqueia o parcial (consulta, aberta, perdida) ⇒ `contestado`: nada volta por nós (H7);
 * - `agora ≤ primeiroInicio − prazo` (fronteira INCLUSIVA) ⇒ volta o preço dos serviços, a taxa fica (Q1: o 1%
 *   também fica — está dentro da taxa);
 * - senão ⇒ `fora_do_prazo`, nada volta.
 */
export function calcularPreviaCancelamento(e: {
  valorServicosCentavos: number;
  totalCentavos: number;
  primeiroInicio: Date;
  prazoHoras: number;
  contestado: boolean;
  agora: Date;
}): Previa {
  if (e.contestado) return { tipo: "contestado", reembolsoCentavos: 0, taxaRetidaCentavos: 0, prazoAte: null };
  const prazoAte = new Date(e.primeiroInicio.getTime() - e.prazoHoras * HORA_MS);
  if (e.agora.getTime() <= prazoAte.getTime()) {
    const reembolso = Math.min(e.valorServicosCentavos, e.totalCentavos);
    return {
      tipo: "com_devolucao",
      reembolsoCentavos: reembolso,
      taxaRetidaCentavos: e.totalCentavos - reembolso,
      prazoAte
    };
  }
  return { tipo: "fora_do_prazo", reembolsoCentavos: 0, taxaRetidaCentavos: 0, prazoAte };
}

/** O que o cancelamento por token precisa saber da sessão paga, além da prévia. */
export interface ContextoCancelamentoPago {
  sessaoId: string;
  previa: Previa;
}

/**
 * Lê no banco o contexto do cancelamento de uma reserva PAGA e confirmada. `null` quando a reserva não está
 * `confirmada` ou não tem uma sessão `paga` (sem pagamento online, já devolvida, em andamento).
 *
 * INVARIANTE 1: tudo por `tenantId` — pagamento por `{ reservaId, tenantId }`, sessão por `{ id, tenantId }`, itens e
 * contestações com `tenantId`. Só leitura, sem Stripe (o cancelar por token está na carve-out e fora do grafo do
 * `StripeClient` — `cobranca.gate.spec.ts`).
 */
export async function lerContextoCancelamentoPago(
  prisma: PrismaClient,
  tenantId: string,
  reserva: { id: string; status: string },
  agora: Date
): Promise<ContextoCancelamentoPago | null> {
  if (reserva.status !== "confirmada") return null;
  const pagamento = await prisma.pagamentoReserva.findFirst({
    where: { reservaId: reserva.id, tenantId, status: "pago" },
    select: { valorServicosCentavos: true, sessaoPagaId: true }
  });
  if (!pagamento?.sessaoPagaId) return null;
  const sessao = await prisma.sessaoPagamento.findFirst({
    where: { id: pagamento.sessaoPagaId, tenantId, status: "paga" },
    select: { id: true, totalCentavos: true, prazoReembolsoHoras: true }
  });
  if (!sessao) return null;

  const [primeiro, contestacoes, config] = await Promise.all([
    prisma.reservaServico.findFirst({
      where: { tenantId, reservaId: reserva.id },
      orderBy: { inicio: "asc" },
      select: { inicio: true }
    }),
    prisma.contestacaoPagamento.count({
      where: { tenantId, sessaoId: sessao.id, situacao: { in: [...CONTESTACAO_BLOQUEIA_PARCIAL] } }
    }),
    sessao.prazoReembolsoHoras === null
      ? prisma.agendamentoConfig.findUnique({ where: { tenantId }, select: { prazoReembolsoHoras: true } })
      : Promise.resolve(null)
  ]);
  if (!primeiro) return null;

  // H2: o prazo que o cliente viu ao pagar; sessões da 0029 (sem carimbo) usam o da config.
  const prazoHoras = sessao.prazoReembolsoHoras ?? config?.prazoReembolsoHoras ?? PRAZO_REEMBOLSO_HORAS.padrao;
  return {
    sessaoId: sessao.id,
    previa: calcularPreviaCancelamento({
      valorServicosCentavos: pagamento.valorServicosCentavos,
      totalCentavos: sessao.totalCentavos,
      primeiroInicio: primeiro.inicio,
      prazoHoras,
      contestado: contestacoes > 0,
      agora
    })
  };
}

/** A prévia no formato do contrato (datas ISO no fuso do estabelecimento). */
export function previaParaContrato(previa: Previa, tz: string): PreviaCancelamento {
  return {
    tipo: previa.tipo,
    reembolsoCentavos: previa.reembolsoCentavos,
    taxaRetidaCentavos: previa.taxaRetidaCentavos,
    prazoAte: previa.prazoAte ? instanteISO(previa.prazoAte.getTime(), tz) : null
  };
}

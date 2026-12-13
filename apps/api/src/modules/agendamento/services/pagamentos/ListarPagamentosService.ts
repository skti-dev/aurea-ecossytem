import { inject, injectable } from "tsyringe";
import type { Prisma, PrismaClient } from "@prisma/client";
import {
  ITENS_POR_PAGINA_PAGAMENTOS,
  type FiltroPagamentos,
  type ItemPagamento,
  type PaginaPagamentos
} from "@aurea/contracts";
import { instanteISO } from "../../motor/tempo";
import { ObterConfigService } from "../config/ObterConfigService";
import { COM_DINHEIRO, SELECT_SESSAO_RESUMO, resumirSessao } from "./montarPagamentoResumo";
import { nomeOuNulo } from "./nomeOuNulo";

/** O filtro da tela ⇒ o `where` da sessão. "pago" e "contestado" se sobrepõem de propósito (rótulo da tela). */
export function whereDoFiltro(tenantId: string, filtro: FiltroPagamentos): Prisma.SessaoPagamentoWhereInput {
  switch (filtro) {
    case "pago":
      return { status: "paga" };
    case "devolvido":
      return { status: "reembolsada", reembolsoValorCentavos: null };
    case "parcial":
      return { status: "reembolsada", reembolsoValorCentavos: { not: null } };
    case "em_andamento":
      return { status: { in: ["reembolso_pendente", "reembolso_falhou"] } };
    case "contestado":
      return { contestacoes: { some: { tenantId } } };
    case "todos":
      return {};
  }
}

/**
 * `GET /modules/agendamento/pagamentos` (agendamento/0030, T9) — só o DONO (`ensurePapel("owner")` na rota), como os
 * itens das pendências da 0029. Nenhum id do Stripe; paginado por `temMais` (lê um a mais).
 *
 * INVARIANTE 1: cada salto com `tenantId` explícito — sessões, pagamentos, reservas, itens e contestações (as FKs
 * não amarram o tenant, guard R2-8). Ordenado por `pagaEm` (nulos por último: sessões do E3) com desempate por id.
 */
@injectable()
export class ListarPagamentosService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject(ObterConfigService) private readonly obterConfig: ObterConfigService
  ) {}

  async execute({
    tenantId,
    filtro,
    pagina
  }: {
    tenantId: string;
    filtro: FiltroPagamentos;
    pagina: number;
  }): Promise<PaginaPagamentos> {
    const porPagina = ITENS_POR_PAGINA_PAGAMENTOS;
    const sessoes = await this.prisma.sessaoPagamento.findMany({
      where: { tenantId, status: { in: COM_DINHEIRO }, ...whereDoFiltro(tenantId, filtro) },
      orderBy: [{ pagaEm: { sort: "desc", nulls: "last" } }, { id: "desc" }],
      skip: (pagina - 1) * porPagina,
      take: porPagina + 1,
      select: { ...SELECT_SESSAO_RESUMO, pagamentoId: true }
    });
    const temMais = sessoes.length > porPagina;
    const daPagina = sessoes.slice(0, porPagina);
    if (daPagina.length === 0) return { itens: [], temMais: false };

    const pagamentos = await this.prisma.pagamentoReserva.findMany({
      where: { tenantId, id: { in: daPagina.map((s) => s.pagamentoId) } },
      select: { id: true, reservaId: true, consumidorNome: true, valorServicosCentavos: true }
    });
    const pagamentoDe = new Map(pagamentos.map((p) => [p.id, p]));
    const reservaIds = pagamentos.map((p) => p.reservaId);
    const [reservas, itens, contestacoes, config] = await Promise.all([
      this.prisma.reserva.findMany({
        where: { tenantId, id: { in: reservaIds } },
        select: { id: true, status: true, consumidorNome: true }
      }),
      this.prisma.reservaServico.findMany({
        where: { tenantId, reservaId: { in: reservaIds } },
        select: { reservaId: true, inicio: true }
      }),
      this.prisma.contestacaoPagamento.findMany({
        where: { tenantId, sessaoId: { in: daPagina.map((s) => s.id) } },
        orderBy: { criadoEm: "desc" },
        select: { sessaoId: true, situacao: true, prazoRespostaEm: true }
      }),
      this.obterConfig.execute({ tenantId })
    ]);
    const reservaDe = new Map(reservas.map((r) => [r.id, r]));
    const inicioDe = new Map<string, number>();
    for (const i of itens) {
      const atual = inicioDe.get(i.reservaId);
      if (atual === undefined || i.inicio.getTime() < atual) inicioDe.set(i.reservaId, i.inicio.getTime());
    }
    const contestacaoDe = new Map<string, { situacao: (typeof contestacoes)[number]["situacao"]; prazoRespostaEm: Date | null }>();
    for (const c of contestacoes) if (!contestacaoDe.has(c.sessaoId)) contestacaoDe.set(c.sessaoId, c);

    const saida: ItemPagamento[] = [];
    for (const s of daPagina) {
      const p = pagamentoDe.get(s.pagamentoId);
      if (!p) continue;
      const reserva = reservaDe.get(p.reservaId);
      const resumo = resumirSessao(s, {
        valorServicosCentavos: p.valorServicosCentavos,
        reservaCancelada: reserva?.status === "cancelada",
        contestacao: contestacaoDe.get(s.id) ?? null,
        visao: "painel",
        tz: config.timezone
      });
      if (!resumo) continue;
      const inicio = inicioDe.get(p.reservaId);
      saida.push({
        reservaId: p.reservaId,
        consumidorNome: nomeOuNulo(reserva?.consumidorNome ?? p.consumidorNome),
        inicio: inicio !== undefined ? instanteISO(inicio, config.timezone) : null,
        meio: resumo.meio,
        totalCentavos: resumo.totalCentavos,
        valorServicosCentavos: resumo.valorServicosCentavos,
        valorDevolvidoCentavos: resumo.valorDevolvidoCentavos,
        situacao: resumo.situacao,
        contestacao: resumo.contestacao
      });
    }
    return { itens: saida, temMais };
  }
}

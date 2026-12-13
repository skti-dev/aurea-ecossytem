import { inject, injectable } from "tsyringe";
import type { MeioPagamento, PrismaClient } from "@prisma/client";
import {
  MotivoContestacao,
  MotivoFalhaReembolso,
  MotivoReembolsoPagamento,
  type EventoHistoricoPagamento,
  type HistoricoPagamento,
  type SituacaoContestacao,
  type TipoEventoHistoricoPagamento
} from "@aurea/contracts";
import { AppError } from "../../../../shared/errors/AppError";
import { instanteISO } from "../../motor/tempo";
import { ObterConfigService } from "../config/ObterConfigService";

/** O que o histórico lê de cada sessão (só carimbos, valores e códigos — nenhum id do Stripe). */
export interface SessaoHistorico {
  meio: MeioPagamento;
  status: string;
  totalCentavos: number;
  criadoEm: Date;
  pagaEm: Date | null;
  encerradaEm: Date | null;
  motivoReembolso: string | null;
  reembolsoValorCentavos: number | null;
  reembolsoSolicitadoEm: Date | null;
  reembolsadaEm: Date | null;
  reembolsoDeclaradoEm: Date | null;
  reembolsoFalhouEm: Date | null;
  reembolsoFalha: string | null;
}

export interface ContestacaoHistorico {
  situacao: SituacaoContestacao;
  motivo: string;
  valorCentavos: number;
  abertaEm: Date;
  encerradaEm: Date | null;
}

interface EventoBruto {
  quando: Date;
  tipo: TipoEventoHistoricoPagamento;
  meio: MeioPagamento | null;
  valorCentavos: number | null;
  motivoReembolso?: string | null;
  motivoFalha?: string | null;
  motivoContestacao?: string | null;
  situacaoContestacao?: SituacaoContestacao | null;
}

/**
 * O histórico do pagamento de uma reserva, em ordem (agendamento/0030, T9). Pura: derivado dos carimbos das sessões
 * e das contestações. Motivos sempre em enums fechados (o que não casa vira `null`/`outro`).
 */
export function montarHistoricoPagamento(
  sessoes: SessaoHistorico[],
  contestacoes: ContestacaoHistorico[],
  tz: string
): HistoricoPagamento {
  const brutos: EventoBruto[] = [];
  for (const s of sessoes) {
    const valorDevolvido = s.reembolsoValorCentavos ?? s.totalCentavos;
    brutos.push({ quando: s.criadoEm, tipo: "tentativa_criada", meio: s.meio, valorCentavos: s.totalCentavos });
    if (s.pagaEm) brutos.push({ quando: s.pagaEm, tipo: "pago", meio: s.meio, valorCentavos: s.totalCentavos });
    if (s.encerradaEm && !s.pagaEm) {
      brutos.push({ quando: s.encerradaEm, tipo: "tentativa_encerrada", meio: s.meio, valorCentavos: null });
    }
    if (s.reembolsoSolicitadoEm) {
      brutos.push({
        quando: s.reembolsoSolicitadoEm,
        tipo: "devolucao_pedida",
        meio: s.meio,
        valorCentavos: valorDevolvido,
        motivoReembolso: s.motivoReembolso
      });
    }
    if (s.reembolsoFalhouEm && s.status === "reembolso_falhou") {
      brutos.push({
        quando: s.reembolsoFalhouEm,
        tipo: "devolucao_falhou",
        meio: s.meio,
        valorCentavos: valorDevolvido,
        motivoFalha: s.reembolsoFalha
      });
    }
    if (s.reembolsadaEm) {
      brutos.push({
        quando: s.reembolsoDeclaradoEm ?? s.reembolsadaEm,
        tipo: s.reembolsoDeclaradoEm ? "devolucao_declarada" : "devolvido",
        meio: s.meio,
        valorCentavos: valorDevolvido,
        motivoReembolso: s.motivoReembolso
      });
    }
  }
  for (const c of contestacoes) {
    brutos.push({
      quando: c.abertaEm,
      tipo: "contestacao_aberta",
      meio: null,
      valorCentavos: c.valorCentavos,
      motivoContestacao: c.motivo,
      situacaoContestacao: c.situacao
    });
    if (c.encerradaEm) {
      brutos.push({
        quando: c.encerradaEm,
        tipo: "contestacao_encerrada",
        meio: null,
        valorCentavos: c.valorCentavos,
        motivoContestacao: c.motivo,
        situacaoContestacao: c.situacao
      });
    }
  }
  brutos.sort((a, b) => a.quando.getTime() - b.quando.getTime());

  const eventos: EventoHistoricoPagamento[] = brutos.map((b) => ({
    quando: instanteISO(b.quando.getTime(), tz),
    tipo: b.tipo,
    meio: b.meio,
    valorCentavos: b.valorCentavos,
    motivoReembolso: lerEnum(MotivoReembolsoPagamento, b.motivoReembolso),
    motivoFalha: lerEnum(MotivoFalhaReembolso, b.motivoFalha),
    motivoContestacao:
      b.motivoContestacao === undefined || b.motivoContestacao === null
        ? null
        : (lerEnum(MotivoContestacao, b.motivoContestacao) ?? "outro"),
    situacaoContestacao: b.situacaoContestacao ?? null
  }));
  return { eventos };
}

function lerEnum<T>(schema: { safeParse(v: unknown): { success: true; data: T } | { success: false } }, v: unknown): T | null {
  if (v === undefined || v === null) return null;
  const r = schema.safeParse(v);
  return r.success ? r.data : null;
}

/**
 * `GET /modules/agendamento/reservas/:reservaId/pagamento/historico` (0030, T9) — só o DONO. Reserva de outro
 * estabelecimento ⇒ 404. INVARIANTE 1: reserva, pagamento, sessões e contestações por `tenantId`.
 */
@injectable()
export class HistoricoPagamentoService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject(ObterConfigService) private readonly obterConfig: ObterConfigService
  ) {}

  async execute({ tenantId, reservaId }: { tenantId: string; reservaId: string }): Promise<HistoricoPagamento> {
    const reserva = await this.prisma.reserva.findFirst({ where: { id: reservaId, tenantId }, select: { id: true } });
    if (!reserva) throw new AppError("Reserva não encontrada.", 404, "RESERVA_NOT_FOUND");

    const pagamento = await this.prisma.pagamentoReserva.findFirst({
      where: { reservaId, tenantId },
      select: { id: true }
    });
    if (!pagamento) return { eventos: [] };

    const sessoes = await this.prisma.sessaoPagamento.findMany({
      where: { tenantId, pagamentoId: pagamento.id },
      orderBy: { criadoEm: "asc" },
      select: {
        id: true,
        meio: true,
        status: true,
        totalCentavos: true,
        criadoEm: true,
        pagaEm: true,
        encerradaEm: true,
        motivoReembolso: true,
        reembolsoValorCentavos: true,
        reembolsoSolicitadoEm: true,
        reembolsadaEm: true,
        reembolsoDeclaradoEm: true,
        reembolsoFalhouEm: true,
        reembolsoFalha: true
      }
    });
    const contestacoes = sessoes.length
      ? await this.prisma.contestacaoPagamento.findMany({
          where: { tenantId, sessaoId: { in: sessoes.map((s) => s.id) } },
          select: { situacao: true, motivo: true, valorCentavos: true, abertaEm: true, encerradaEm: true }
        })
      : [];
    const tz = (await this.obterConfig.execute({ tenantId })).timezone;
    return montarHistoricoPagamento(sessoes, contestacoes, tz);
  }
}

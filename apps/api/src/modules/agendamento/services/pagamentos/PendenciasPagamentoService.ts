import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import {
  MAX_ITENS_PENDENCIAS_PAGAMENTO,
  MotivoFalhaReembolso,
  type PendenciasPagamento
} from "@aurea/contracts";
import { instanteISO } from "../../motor/tempo";
import { ObterConfigService } from "../config/ObterConfigService";
import { nomeOuNulo } from "./nomeOuNulo";

/**
 * `GET /modules/agendamento/pagamentos/pendencias` (agendamento/0029, plan T14): reembolsos que o Stripe não
 * conseguiu fazer — o lojista devolve pelo painel do Stripe dele.
 *
 * Exposição mínima: a CONTAGEM vai para todos os papéis; os ITENS (nome do cliente, data, valor, motivo),
 * só para o dono — como os `detalhes` da core/0020. Nenhum id do Stripe. `take: 50` (guard R3-4).
 * INVARIANTE 1: tudo por `tenantId`, inclusive a reserva de cada item.
 */
@injectable()
export class PendenciasPagamentoService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject(ObterConfigService) private readonly obterConfig: ObterConfigService
  ) {}

  async execute({ tenantId, dono }: { tenantId: string; dono: boolean }): Promise<PendenciasPagamento> {
    // 0030: a falha por contestação PERDIDA sai das pendências (o cliente já recebeu pelo banco).
    const where = {
      tenantId,
      status: "reembolso_falhou" as const,
      NOT: { reembolsoFalha: "contestacao_perdida" }
    };
    const reembolsosComFalha = await this.prisma.sessaoPagamento.count({ where });
    if (!dono || reembolsosComFalha === 0) return { reembolsosComFalha, itens: [] };

    const sessoes = await this.prisma.sessaoPagamento.findMany({
      where,
      orderBy: { atualizadoEm: "desc" },
      take: MAX_ITENS_PENDENCIAS_PAGAMENTO,
      select: {
        id: true,
        pagamentoId: true,
        meio: true,
        totalCentavos: true,
        reembolsoValorCentavos: true,
        reembolsoFalha: true
      }
    });
    // Cada salto com `tenantId` explícito (as FKs não amarram o tenant — guard R2-8).
    const pagamentos = await this.prisma.pagamentoReserva.findMany({
      where: { tenantId, id: { in: sessoes.map((s) => s.pagamentoId) } },
      select: { id: true, reservaId: true, consumidorNome: true }
    });
    const pagamentoDe = new Map(pagamentos.map((p) => [p.id, p]));
    const tz = (await this.obterConfig.execute({ tenantId })).timezone;
    const itensReserva = await this.prisma.reservaServico.findMany({
      where: { tenantId, reservaId: { in: pagamentos.map((p) => p.reservaId) } },
      select: { reservaId: true, inicio: true }
    });
    const inicioDe = new Map<string, number>();
    for (const r of itensReserva) {
      const atual = inicioDe.get(r.reservaId);
      if (atual === undefined || r.inicio.getTime() < atual) inicioDe.set(r.reservaId, r.inicio.getTime());
    }

    return {
      reembolsosComFalha,
      itens: sessoes.map((s) => {
        const motivo = MotivoFalhaReembolso.safeParse(s.reembolsoFalha);
        const p = pagamentoDe.get(s.pagamentoId);
        const inicio = p ? inicioDe.get(p.reservaId) : undefined;
        return {
          sessaoId: s.id,
          consumidorNome: nomeOuNulo(p?.consumidorNome),
          inicio: instanteISO(inicio ?? Date.now(), tz),
          totalCentavos: s.totalCentavos,
          // 0030: o que falta devolver — o preço na parcial do cliente (a taxa não volta), o total nos demais.
          valorDevolverCentavos: s.reembolsoValorCentavos ?? s.totalCentavos,
          meio: s.meio,
          motivo: motivo.success ? motivo.data : null
        };
      })
    };
  }
}

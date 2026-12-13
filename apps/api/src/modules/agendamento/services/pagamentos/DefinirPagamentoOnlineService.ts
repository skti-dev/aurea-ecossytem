import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import {
  AgendamentoConfigInput,
  PRAZO_REEMBOLSO_HORAS,
  type ModoPagamentoOnline,
  type PagamentoOnlineDefinido
} from "@aurea/contracts";
import { AppError } from "../../../../shared/errors/AppError";
import { situacaoCobranca } from "../../../../core/recebimentos/services/situacaoCobranca";

/**
 * `PUT /modules/agendamento/config/pagamento-online` (agendamento/0029, plan T14; 0030, T4). Só o dono chega aqui
 * (`ensurePapel("owner")` na rota), atrás do portão do módulo.
 *
 * Ligar (opcional/obrigatório) exige a conta de recebimento com `podeCobrar`, conferido NO SERVIDOR (dois
 * portões: `podeCobrar` não é entitlement). Desligar é sempre permitido — inclusive com a conta suspensa.
 *
 * 0030: o `podeCobrar` só é conferido quando o modo pedido LIGA algo diferente do gravado. Sem isso, um lojista com
 * o modo já ligado e a conta momentaneamente sem poder cobrar (E4) não conseguiria mudar só o prazo de devolução —
 * o painel reenvia o modo atual junto (rev. 2, 3 dos fronts / M6 da api).
 *
 * `upsert` com o `create` COMPLETO: um estabelecimento que nunca salvou a configuração não tem linha, e
 * `lembretesMinutosAntes` é `INTEGER[] NOT NULL` sem default no banco (achado 15 da api). O `update` mexe só
 * nos campos deste card. O `PUT /config` geral nunca toca nestes campos (o contrato de entrada os descarta).
 */
@injectable()
export class DefinirPagamentoOnlineService {
  constructor(@inject("PrismaClient") private readonly prisma: PrismaClient) {}

  async execute({
    tenantId,
    modo,
    prazoReembolsoHoras
  }: {
    tenantId: string;
    modo: ModoPagamentoOnline;
    /** 0030: ausente = mantém o gravado. */
    prazoReembolsoHoras?: number;
  }): Promise<PagamentoOnlineDefinido> {
    if (modo !== "desligado") {
      const atual = await this.prisma.agendamentoConfig.findUnique({
        where: { tenantId },
        select: { pagamentoOnline: true }
      });
      if ((atual?.pagamentoOnline ?? "desligado") !== modo) {
        const { podeCobrar } = await situacaoCobranca(this.prisma, tenantId);
        if (!podeCobrar) {
          throw new AppError(
            "Conecte e ative a conta de recebimento antes de ligar o pagamento online.",
            409,
            "CONTA_RECEBIMENTO_INDISPONIVEL"
          );
        }
      }
    }

    const padrao = AgendamentoConfigInput.parse({});
    const prazo = prazoReembolsoHoras !== undefined ? { prazoReembolsoHoras } : {};
    const linha = await this.prisma.agendamentoConfig.upsert({
      where: { tenantId },
      create: {
        tenantId,
        ...padrao,
        pagamentoOnline: modo,
        prazoReembolsoHoras: prazoReembolsoHoras ?? PRAZO_REEMBOLSO_HORAS.padrao
      },
      update: { pagamentoOnline: modo, ...prazo },
      select: { pagamentoOnline: true, prazoReembolsoHoras: true }
    });
    return { pagamentoOnline: linha.pagamentoOnline, prazoReembolsoHoras: linha.prazoReembolsoHoras };
  }
}

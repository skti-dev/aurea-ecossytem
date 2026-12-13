import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import type { FaixaEfetiva } from "../../motor/gerarSlots";

interface Entrada {
  tenantId: string;
  profissionalId: string;
  segueExpedienteGeral: boolean;
}

/**
 * Resolve o expediente EFETIVO do profissional (0007): se `segueExpedienteGeral`, usa as
 * faixas do GERAL (`profissionalId = null`); senão, as faixas próprias. Ao vivo — não copia.
 *
 * INVARIANTE 1 (⚠️): o `where` SEMPRE inclui `tenantId`. Ler o geral só por
 * `profissionalId: null` traria o geral de TODOS os tenants (armadilha herdada da 0007).
 */
@injectable()
export class ResolverExpedienteEfetivoService {
  constructor(@inject("PrismaClient") private readonly prisma: PrismaClient) {}

  async execute({
    tenantId,
    profissionalId,
    segueExpedienteGeral
  }: Entrada): Promise<FaixaEfetiva[]> {
    const where = segueExpedienteGeral
      ? { tenantId, profissionalId: null }
      : { tenantId, profissionalId };

    const faixas = await this.prisma.disponibilidadeSemanal.findMany({
      where,
      select: { diaSemana: true, horaInicio: true, horaFim: true }
    });

    return faixas.map((f) => ({
      diaSemana: f.diaSemana,
      horaInicio: f.horaInicio,
      horaFim: f.horaFim
    }));
  }
}

import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import type { FaixaDisponibilidadeInput } from "@aurea/contracts";
import { faixaSelect } from "../selects";
import { VerificarAgendamentosAfetadosService } from "../guard/VerificarAgendamentosAfetadosService";

interface Entrada {
  tenantId: string;
  faixas: FaixaDisponibilidadeInput[];
}

/**
 * Substitui o expediente GERAL do estabelecimento (faixas com `profissionalId = null`).
 * Vale ao vivo para todos os profissionais que seguem o geral; não toca em específicos.
 *
 * INVARIANTE 1 (⚠️): o `deleteMany` do geral SEMPRE inclui `tenantId`. NUNCA copie o
 * padrão de `DefinirDisponibilidadeService` (delete só por `profissionalId`) — com
 * `profissionalId: null` ele apagaria o geral de TODOS os tenants.
 */
@injectable()
export class DefinirExpedienteGeralService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    private readonly guard: VerificarAgendamentosAfetadosService
  ) {}

  async execute({ tenantId, faixas }: Entrada) {
    // Guard: o novo geral não pode invalidar reserva marcada de quem o segue (0003).
    await this.guard.execute({
      tenantId,
      mudanca: { tipo: "faixas", profissionalId: null, faixas }
    });

    await this.prisma.$transaction([
      this.prisma.disponibilidadeSemanal.deleteMany({
        where: { tenantId, profissionalId: null }
      }),
      this.prisma.disponibilidadeSemanal.createMany({
        data: faixas.map((f) => ({ tenantId, profissionalId: null, ...f }))
      })
    ]);

    return this.prisma.disponibilidadeSemanal.findMany({
      where: { tenantId, profissionalId: null },
      orderBy: [{ diaSemana: "asc" }, { horaInicio: "asc" }],
      select: faixaSelect
    });
  }
}

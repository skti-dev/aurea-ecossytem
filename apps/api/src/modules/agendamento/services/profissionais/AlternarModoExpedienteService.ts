import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import type { Profissional } from "@aurea/contracts";
import { AppError } from "../../../../shared/errors/AppError";
import { profissionalSelect, mapProfissional } from "../selects";
import { VerificarAgendamentosAfetadosService } from "../guard/VerificarAgendamentosAfetadosService";

interface Entrada {
  tenantId: string;
  profissionalId: string;
  segueGeral: boolean;
}

/**
 * Alterna o modo de expediente do profissional (0007).
 * - `segueGeral=false` (vira específico): SEMEIA o específico com uma cópia do geral.
 * - `segueGeral=true` (volta ao geral): DESCARTA as faixas próprias.
 *
 * INVARIANTE 1: confere posse `{id, tenantId}` antes; a leitura do geral no seed filtra
 * por `tenantId` (nunca só `profissionalId: null`); toda faixa gravada leva `tenantId`.
 */
@injectable()
export class AlternarModoExpedienteService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    private readonly guard: VerificarAgendamentosAfetadosService
  ) {}

  async execute({ tenantId, profissionalId, segueGeral }: Entrada): Promise<Profissional> {
    const prof = await this.prisma.profissional.findFirst({
      where: { id: profissionalId, tenantId },
      select: { id: true }
    });
    if (!prof) {
      throw new AppError("Profissional não encontrado.", 404, "PROFISSIONAL_NOT_FOUND");
    }

    // (C5) O expediente EFETIVO deste profissional passa a ser o geral nos dois sentidos do
    // toggle (voltar ao geral ao vivo; ou virar específico semeado com cópia do geral). Lê o
    // geral (COM tenantId) ANTES do guard e o passa como estado proposto — a reserva marcada
    // tem de continuar cabendo. (0003)
    const geral = await this.prisma.disponibilidadeSemanal.findMany({
      where: { tenantId, profissionalId: null },
      select: { diaSemana: true, horaInicio: true, horaFim: true }
    });

    await this.guard.execute({
      tenantId,
      mudanca: { tipo: "faixas", profissionalId, faixas: geral }
    });

    if (segueGeral) {
      // Volta a seguir o geral ao vivo: descarta o específico.
      await this.prisma.$transaction([
        this.prisma.disponibilidadeSemanal.deleteMany({
          where: { tenantId, profissionalId }
        }),
        this.prisma.profissional.update({
          where: { id: profissionalId },
          data: { segueExpedienteGeral: true }
        })
      ]);
    } else {
      // Vira específico: semeia com uma cópia do geral (já lido COM tenantId acima).
      await this.prisma.$transaction([
        this.prisma.disponibilidadeSemanal.deleteMany({
          where: { tenantId, profissionalId }
        }),
        this.prisma.disponibilidadeSemanal.createMany({
          data: geral.map((f) => ({ tenantId, profissionalId, ...f }))
        }),
        this.prisma.profissional.update({
          where: { id: profissionalId },
          data: { segueExpedienteGeral: false }
        })
      ]);
    }

    const atualizado = await this.prisma.profissional.findFirstOrThrow({
      where: { id: profissionalId, tenantId },
      select: profissionalSelect
    });
    return mapProfissional(atualizado);
  }
}

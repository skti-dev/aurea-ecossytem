import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import type { ConsultarSlotsResponse } from "@aurea/contracts";
import { AppError } from "../../../../shared/errors/AppError";
import { CalcularSlotsService } from "../slots/CalcularSlotsService";

interface Entrada {
  tenantId: string;
  reservaId: string;
  itemId: string;
  /** Data civil "YYYY-MM-DD" no fuso do tenant. */
  de: string;
  ate: string;
}

/**
 * Horários livres para REAGENDAR um item (0004): reusa o motor (0002) com o profissional/serviço
 * do próprio item, EXCLUINDO o item da ocupação (para o horário atual dele também aparecer como
 * opção — e para "adiantar" ver os buracos anteriores).
 *
 * INVARIANTE 1: o item é buscado por `{ id, reservaId, tenantId }`; item de outro tenant → 404.
 */
@injectable()
export class HorariosReagendamentoService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject(CalcularSlotsService) private readonly calcular: CalcularSlotsService
  ) {}

  async execute({ tenantId, reservaId, itemId, de, ate }: Entrada): Promise<ConsultarSlotsResponse> {
    const item = await this.prisma.reservaServico.findFirst({
      where: { id: itemId, reservaId, tenantId },
      select: { profissionalId: true, servicoId: true, duracaoMin: true }
    });
    if (!item) {
      throw new AppError("Item da reserva não encontrado.", 404, "RESERVA_ITEM_NOT_FOUND");
    }

    return this.calcular.execute({
      tenantId,
      profissionalId: item.profissionalId,
      servicoId: item.servicoId,
      de,
      ate,
      excluirReservaServicoId: itemId,
      // 0025 (R4): os horários com a duração CONGELADA do item, a mesma que o reagendar grava.
      duracaoMin: item.duracaoMin
    });
  }
}

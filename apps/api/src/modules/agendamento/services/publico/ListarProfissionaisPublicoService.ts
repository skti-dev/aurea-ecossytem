import { inject, injectable } from "tsyringe";
import type { PrismaClient, Prisma } from "@prisma/client";
import type { ProfissionalPublico } from "@aurea/contracts";

interface Entrada {
  tenantId: string;
  /** Opcional: só profissionais que executam este serviço. */
  servicoId?: string;
}

/**
 * Lista os profissionais ATIVOS visíveis ao consumidor-final. (0003)
 *
 * INVARIANTE 1: filtra por `tenantId`. INVARIANTE 3 (exposição mínima): só id + nome.
 * Se `servicoId` vier, restringe a quem executa aquele serviço.
 */
@injectable()
export class ListarProfissionaisPublicoService {
  constructor(@inject("PrismaClient") private readonly prisma: PrismaClient) {}

  async execute({ tenantId, servicoId }: Entrada): Promise<ProfissionalPublico[]> {
    const where: Prisma.ProfissionalWhereInput = { tenantId, ativo: true };
    if (servicoId) {
      where.servicos = { some: { tenantId, servicoId } };
    }

    const profissionais = await this.prisma.profissional.findMany({
      where,
      orderBy: { nome: "asc" },
      select: { id: true, nome: true }
    });
    return profissionais;
  }
}

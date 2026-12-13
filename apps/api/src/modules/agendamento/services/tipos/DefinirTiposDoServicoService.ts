import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import type { Servico, VinculoTipo } from "@aurea/contracts";
import { AppError } from "../../../../shared/errors/AppError";
import { mapServico, servicoSelect } from "../selects";
import { ehErroPrisma } from "./tipoSelect";

interface Entrada {
  tenantId: string;
  servicoId: string;
  tipos: VinculoTipo[];
}

const TIPO_INVALIDO = (): AppError =>
  new AppError(
    "Um ou mais tipos não pertencem a este estabelecimento.",
    400,
    "TIPO_INVALIDO"
  );

/**
 * Define (substitui) os tipos de um serviço, com a obrigatoriedade de cada vínculo, na ordem em
 * que vêm (0025). No molde de `DefinirServicosDoProfissionalService`.
 *
 * INVARIANTE 1: o serviço é lido por `{ id, tenantId }` (`404`), e TODOS os tipos têm de ser do
 * estabelecimento — a contagem por `{ tenantId, id in }` tem de bater com o pedido (`400`). A
 * substituição apaga por `{ servicoId, tenantId }`. Um tipo excluído entre a contagem e a gravação
 * esbarra na FK (`P2003`) e vira o mesmo `400`, não `500` (guard A-I3).
 */
@injectable()
export class DefinirTiposDoServicoService {
  constructor(@inject("PrismaClient") private readonly prisma: PrismaClient) {}

  async execute({ tenantId, servicoId, tipos }: Entrada): Promise<Servico> {
    const servico = await this.prisma.servico.findFirst({
      where: { id: servicoId, tenantId },
      select: { id: true }
    });
    if (!servico) {
      throw new AppError("Serviço não encontrado.", 404, "SERVICO_NOT_FOUND");
    }

    const ids = tipos.map((t) => t.tipoId);
    if (new Set(ids).size !== ids.length) throw TIPO_INVALIDO();
    if (ids.length > 0) {
      const validos = await this.prisma.tipo.count({
        where: { tenantId, id: { in: ids } }
      });
      if (validos !== ids.length) throw TIPO_INVALIDO();
    }

    try {
      await this.prisma.$transaction([
        this.prisma.servicoTipo.deleteMany({ where: { servicoId, tenantId } }),
        this.prisma.servicoTipo.createMany({
          data: tipos.map((t, ordem) => ({
            tenantId,
            servicoId,
            tipoId: t.tipoId,
            obrigatorio: t.obrigatorio,
            ordem
          }))
        })
      ]);
    } catch (e) {
      if (ehErroPrisma(e, "P2003")) throw TIPO_INVALIDO();
      throw e;
    }

    const atual = await this.prisma.servico.findFirst({
      where: { id: servicoId, tenantId },
      select: servicoSelect(tenantId)
    });
    if (!atual) {
      throw new AppError("Serviço não encontrado.", 404, "SERVICO_NOT_FOUND");
    }
    return mapServico(atual);
  }
}

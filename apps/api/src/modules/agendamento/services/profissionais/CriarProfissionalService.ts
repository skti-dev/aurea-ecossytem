import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import type { Profissional, ProfissionalInput } from "@aurea/contracts";
import { mapProfissional, profissionalSelect } from "../selects";

interface Entrada {
  tenantId: string;
  input: ProfissionalInput;
}

/**
 * Cria um profissional/recurso no tenant (sem serviços vinculados ainda).
 * Nasce com `segueExpedienteGeral = true` (default do schema) — segue o geral. (0007)
 */
@injectable()
export class CriarProfissionalService {
  constructor(@inject("PrismaClient") private readonly prisma: PrismaClient) {}

  async execute({ tenantId, input }: Entrada): Promise<Profissional> {
    const p = await this.prisma.profissional.create({
      data: { tenantId, ...input },
      select: profissionalSelect
    });
    return mapProfissional(p);
  }
}

import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import { AgendamentoConfig } from "@aurea/contracts";
import { configSelect } from "../selects";

/**
 * Obtém a config do módulo para o tenant. Se ainda não existe, devolve os padrões
 * (sem persistir) — a criação real acontece no primeiro `AtualizarConfig`.
 */
@injectable()
export class ObterConfigService {
  constructor(@inject("PrismaClient") private readonly prisma: PrismaClient) {}

  async execute({ tenantId }: { tenantId: string }): Promise<AgendamentoConfig> {
    const config = await this.prisma.agendamentoConfig.findUnique({
      where: { tenantId },
      select: configSelect
    });
    return config ?? AgendamentoConfig.parse({});
  }
}

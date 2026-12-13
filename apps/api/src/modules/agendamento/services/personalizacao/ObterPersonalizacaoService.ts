import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import type { Personalizacao } from "@aurea/contracts";
import { mapPersonalizacao, personalizacaoSelect } from "../selects";

/**
 * Obtém a personalização do tenant (superfície privada — painel). Se ainda não existe,
 * devolve os PADRÕES (sem persistir) — a criação real acontece no primeiro
 * `AtualizarPersonalizacao`. INVARIANTE 1: filtra por `tenantId` (da sessão).
 */
@injectable()
export class ObterPersonalizacaoService {
  constructor(@inject("PrismaClient") private readonly prisma: PrismaClient) {}

  async execute({ tenantId }: { tenantId: string }): Promise<Personalizacao> {
    const row = await this.prisma.personalizacaoAgendamento.findUnique({
      where: { tenantId },
      select: personalizacaoSelect
    });
    // urlBase (R2) chega no passo 4; até lá logoKey/iconeFundoKey são null → URLs null.
    return mapPersonalizacao(row);
  }
}

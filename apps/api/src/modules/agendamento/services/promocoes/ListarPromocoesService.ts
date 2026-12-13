import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import type { Promocao } from "@aurea/contracts";
import { EntitlementsService } from "../../../../core/subscriptions/services/EntitlementsService";
import { HojeDoTenant } from "./hojeDoTenant";
import { mapPromocao, promocaoSelect } from "./promocaoMapa";

/**
 * Lista as promoções do estabelecimento (agendamento/0044), as mais novas primeiro. Só com o portão do MÓDULO: sem o
 * Premium o dono ainda vê o que tem (D5 da core/0039 — guarda e pausa).
 *
 * INVARIANTE 1: `where: { tenantId }`, e o vínculo também por tenant.
 */
@injectable()
export class ListarPromocoesService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject(HojeDoTenant) private readonly hoje: HojeDoTenant,
    @inject(EntitlementsService) private readonly entitlements: EntitlementsService
  ) {}

  async execute({ tenantId }: { tenantId: string }): Promise<Promocao[]> {
    // Sem o plano, a situação é `fora_do_plano`: guardada, sem valer no agendar (D5) — nunca "Valendo".
    const [linhas, hoje, liberado] = await Promise.all([
      this.prisma.promocao.findMany({
        where: { tenantId },
        orderBy: [{ createdAt: "desc" }, { id: "asc" }],
        select: promocaoSelect(tenantId)
      }),
      this.hoje.execute(tenantId),
      this.entitlements.recursoLiberado(tenantId, "promocoes")
    ]);
    return linhas.map((p) => mapPromocao(p, hoje, liberado));
  }
}

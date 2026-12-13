import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import type { Promocao } from "@aurea/contracts";
import { HojeDoTenant } from "./hojeDoTenant";
import { promocaoNaoEncontrada } from "./AtualizarPromocaoService";
import { mapPromocao, promocaoSelect } from "./promocaoMapa";

/**
 * Pausa (`ativa: false`) ou retoma uma promoção (agendamento/0044), sem apagar. Atrás do `portaoRecurso`.
 *
 * INVARIANTE 1: `updateMany({ id, tenantId })` — um id de outro estabelecimento responde o mesmo `404`.
 */
@injectable()
export class AlternarPromocaoService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject(HojeDoTenant) private readonly hoje: HojeDoTenant
  ) {}

  async execute({ tenantId, id, ativa }: { tenantId: string; id: string; ativa: boolean }): Promise<Promocao> {
    const { count } = await this.prisma.promocao.updateMany({ where: { id, tenantId }, data: { ativa } });
    if (count === 0) throw promocaoNaoEncontrada();
    const linha = await this.prisma.promocao.findFirst({ where: { id, tenantId }, select: promocaoSelect(tenantId) });
    if (!linha) throw promocaoNaoEncontrada();
    return mapPromocao(linha, await this.hoje.execute(tenantId));
  }
}

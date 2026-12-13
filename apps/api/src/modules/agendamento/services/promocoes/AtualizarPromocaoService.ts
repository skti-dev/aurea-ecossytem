import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import type { Promocao, PromocaoInput } from "@aurea/contracts";
import { AppError } from "../../../../shared/errors/AppError";
import { HojeDoTenant } from "./hojeDoTenant";
import { conferirServicosDoTenant } from "./conferirServicos";
import { dadosDaPromocao, mapPromocao, promocaoSelect, servicoIdsDaEntrada } from "./promocaoMapa";

export const promocaoNaoEncontrada = () =>
  new AppError("Promoção não encontrada.", 404, "PROMOCAO_NOT_FOUND");

/**
 * Edita uma promoção (agendamento/0044), atrás do `portaoRecurso`. Reservas já feitas não mudam: o item guarda o
 * preço e o nome da promoção (D4).
 *
 * INVARIANTE 1 (G1): a POSSE vem primeiro — `updateMany({ id, tenantId })`, `count === 0` ⇒ `404` — e só depois os
 * vínculos são trocados (`deleteMany`/`createMany` com o `tenantId` da sessão), tudo na mesma transação.
 */
@injectable()
export class AtualizarPromocaoService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject(HojeDoTenant) private readonly hoje: HojeDoTenant
  ) {}

  async execute({ tenantId, id, input }: { tenantId: string; id: string; input: PromocaoInput }): Promise<Promocao> {
    const servicoIds = servicoIdsDaEntrada(input);
    const linha = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.promocao.updateMany({ where: { id, tenantId }, data: dadosDaPromocao(input) });
      if (count === 0) throw promocaoNaoEncontrada();
      await conferirServicosDoTenant(tx, tenantId, servicoIds);
      await tx.promocaoServico.deleteMany({ where: { tenantId, promocaoId: id } });
      if (servicoIds.length > 0) {
        await tx.promocaoServico.createMany({
          data: servicoIds.map((servicoId) => ({ tenantId, promocaoId: id, servicoId }))
        });
      }
      const lida = await tx.promocao.findFirst({ where: { id, tenantId }, select: promocaoSelect(tenantId) });
      if (!lida) throw promocaoNaoEncontrada();
      return lida;
    });
    return mapPromocao(linha, await this.hoje.execute(tenantId));
  }
}

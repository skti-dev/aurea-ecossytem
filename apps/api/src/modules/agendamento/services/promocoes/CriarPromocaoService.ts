import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import { LIMITE_PROMOCOES, type Promocao, type PromocaoInput } from "@aurea/contracts";
import { AppError } from "../../../../shared/errors/AppError";
import { HojeDoTenant } from "./hojeDoTenant";
import { conferirServicosDoTenant } from "./conferirServicos";
import { dadosDaPromocao, mapPromocao, promocaoSelect, servicoIdsDaEntrada } from "./promocaoMapa";

/**
 * Cria uma promoção (agendamento/0044). A rota passa pelo `portaoRecurso` ("promocoes"): sem o Premium, `402
 * PLANO_INSUFICIENTE` antes de chegar aqui.
 *
 * INVARIANTE 1: os serviços são conferidos como do tenant e o teto de 50 é contado por tenant, os dois na transação da
 * escrita. Dois cadastros simultâneos podem chegar a 51 (risco aceito, R-5: só o próprio dono).
 */
@injectable()
export class CriarPromocaoService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject(HojeDoTenant) private readonly hoje: HojeDoTenant
  ) {}

  async execute({ tenantId, input }: { tenantId: string; input: PromocaoInput }): Promise<Promocao> {
    const servicoIds = servicoIdsDaEntrada(input);
    const linha = await this.prisma.$transaction(async (tx) => {
      const total = await tx.promocao.count({ where: { tenantId } });
      if (total >= LIMITE_PROMOCOES) {
        throw new AppError(
          `Você chegou ao limite de ${LIMITE_PROMOCOES} promoções. Exclua uma para criar outra.`,
          409,
          "LIMITE_PROMOCOES"
        );
      }
      await conferirServicosDoTenant(tx, tenantId, servicoIds);
      return tx.promocao.create({
        data: {
          tenantId,
          ...dadosDaPromocao(input),
          servicos: { create: servicoIds.map((servicoId) => ({ tenantId, servicoId })) }
        },
        select: promocaoSelect(tenantId)
      });
    });
    return mapPromocao(linha, await this.hoje.execute(tenantId));
  }
}

import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import { MAX_TIPOS, type Tipo, type TipoInput } from "@aurea/contracts";
import { AppError } from "../../../../shared/errors/AppError";
import { mapTipo, tipoSelect } from "./tipoSelect";

interface Entrada {
  tenantId: string;
  input: TipoInput;
}

/**
 * Cria um tipo com as suas opções (0025). INVARIANTE 1: `tenantId` da sessão gravado no tipo E em
 * cada opção. Teto de `MAX_TIPOS` por estabelecimento. Uma opção com `id` na criação não tem o que
 * atualizar — é recusada.
 */
@injectable()
export class CriarTipoService {
  constructor(@inject("PrismaClient") private readonly prisma: PrismaClient) {}

  async execute({ tenantId, input }: Entrada): Promise<Tipo> {
    if (input.opcoes.some((o) => o.id)) {
      throw new AppError("Opção inválida na criação do tipo.", 400, "OPCAO_INVALIDA");
    }

    const total = await this.prisma.tipo.count({ where: { tenantId } });
    if (total >= MAX_TIPOS) {
      throw new AppError(
        `O estabelecimento pode ter no máximo ${MAX_TIPOS} tipos.`,
        422,
        "LIMITE_TIPOS"
      );
    }

    const tipo = await this.prisma.tipo.create({
      data: {
        tenantId,
        nome: input.nome,
        multipla: input.multipla,
        opcoes: {
          create: input.opcoes.map((o, ordem) => ({
            tenantId,
            nome: o.nome,
            acrescimoCentavos: o.acrescimoCentavos,
            acrescimoMin: o.acrescimoMin,
            observacao: o.observacao,
            ordem
          }))
        }
      },
      select: tipoSelect(tenantId)
    });
    return mapTipo(tipo);
  }
}

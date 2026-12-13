import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import type { Tipo, TipoInput } from "@aurea/contracts";
import { AppError } from "../../../../shared/errors/AppError";
import { ehErroPrisma, mapTipo, tipoSelect } from "./tipoSelect";

interface Entrada {
  tenantId: string;
  id: string;
  input: TipoInput;
}

const TIPO_NAO_ENCONTRADO = (): AppError =>
  new AppError("Tipo não encontrado.", 404, "TIPO_NOT_FOUND");

/**
 * Edita um tipo e SUBSTITUI as suas opções (0025): opção com `id` é atualizada, sem `id` é criada,
 * e a existente que não veio é removida. Reservas não mudam — guardam uma cópia (C9).
 *
 * INVARIANTE 1: o tipo é lido por `{ id, tenantId }`; cada `id` de opção tem de estar entre as
 * opções `{ tipoId, tenantId }` — um id de outro tipo ou de outro estabelecimento é `404` ANTES de
 * gravar qualquer coisa. Toda escrita filtra por `tipoId` + `tenantId`.
 *
 * Corrida (guard A-I3): o tipo excluído entre a leitura e a gravação vira `404`, não `500` — a
 * opção nova esbarra na FK (`P2003`), e o `updateMany` não lança, então a releitura vazia também
 * é `404`.
 */
@injectable()
export class AtualizarTipoService {
  constructor(@inject("PrismaClient") private readonly prisma: PrismaClient) {}

  async execute({ tenantId, id, input }: Entrada): Promise<Tipo> {
    const atual = await this.prisma.tipo.findFirst({
      where: { id, tenantId },
      select: { id: true, opcoes: { where: { tenantId }, select: { id: true } } }
    });
    if (!atual) throw TIPO_NAO_ENCONTRADO();

    const existentes = new Set(atual.opcoes.map((o) => o.id));
    for (const o of input.opcoes) {
      if (o.id && !existentes.has(o.id)) {
        throw new AppError("Opção não encontrada.", 404, "OPCAO_NOT_FOUND");
      }
    }
    const mantidas = input.opcoes.flatMap((o) => (o.id ? [o.id] : []));

    try {
      await this.prisma.$transaction([
        this.prisma.opcaoTipo.deleteMany({
          where: { tipoId: id, tenantId, id: { notIn: mantidas } }
        }),
        ...input.opcoes.map((o, ordem) =>
          o.id
            ? this.prisma.opcaoTipo.updateMany({
                where: { id: o.id, tipoId: id, tenantId },
                data: {
                  nome: o.nome,
                  acrescimoCentavos: o.acrescimoCentavos,
                  acrescimoMin: o.acrescimoMin,
                  observacao: o.observacao,
                  ordem
                }
              })
            : this.prisma.opcaoTipo.create({
                data: {
                  tenantId,
                  tipoId: id,
                  nome: o.nome,
                  acrescimoCentavos: o.acrescimoCentavos,
                  acrescimoMin: o.acrescimoMin,
                  observacao: o.observacao,
                  ordem
                }
              })
        ),
        this.prisma.tipo.updateMany({
          where: { id, tenantId },
          data: { nome: input.nome, multipla: input.multipla }
        })
      ]);
    } catch (e) {
      if (ehErroPrisma(e, "P2003", "P2025")) throw TIPO_NAO_ENCONTRADO();
      throw e;
    }

    const tipo = await this.prisma.tipo.findFirst({
      where: { id, tenantId },
      select: tipoSelect(tenantId)
    });
    if (!tipo) throw TIPO_NAO_ENCONTRADO();
    return mapTipo(tipo);
  }
}

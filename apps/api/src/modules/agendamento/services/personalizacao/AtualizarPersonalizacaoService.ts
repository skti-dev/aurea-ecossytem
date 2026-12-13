import { inject, injectable } from "tsyringe";
import type { Prisma, PrismaClient } from "@prisma/client";
import type { Personalizacao, PersonalizacaoInput } from "@aurea/contracts";
import { mapPersonalizacao, personalizacaoSelect } from "../selects";

interface Entrada {
  tenantId: string;
  input: PersonalizacaoInput;
}

/**
 * Cria/atualiza (upsert) a personalização do tenant. Grava só cor/preset/rótulos
 * (overrides) — imagens têm endpoints próprios.
 *
 * INVARIANTE 1: o `tenantId` vem da SESSÃO e é fixado no `create` **depois** do spread
 * (`{ ...data, tenantId }`), nunca do corpo. O `PersonalizacaoInput.strict()` já rejeita
 * um `tenantId` injetado, mas montamos os campos explicitamente por defesa em profundidade.
 */
@injectable()
export class AtualizarPersonalizacaoService {
  constructor(@inject("PrismaClient") private readonly prisma: PrismaClient) {}

  async execute({ tenantId, input }: Entrada): Promise<Personalizacao> {
    const data = {
      corPrimaria: input.corPrimaria,
      iconePreset: input.iconePreset,
      servicoGenero: input.servicoGenero,
      profissionalGenero: input.profissionalGenero,
      rotulos: input.rotulos as Prisma.InputJsonValue,
      // core/0047: ausente ⇒ não mexe (no update fica a gravada; no create, o default da coluna).
      ...(input.forma !== undefined ? { forma: input.forma } : {})
    };
    const row = await this.prisma.personalizacaoAgendamento.upsert({
      where: { tenantId },
      create: { ...data, tenantId },
      update: data,
      select: personalizacaoSelect
    });
    return mapPersonalizacao(row);
  }
}

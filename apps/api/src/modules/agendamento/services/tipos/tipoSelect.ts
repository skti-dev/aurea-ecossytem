import type { Prisma } from "@prisma/client";
import type { ModoObservacao, Tipo } from "@aurea/contracts";

/**
 * Select de um tipo com as opções, na superfície privada (0025). Função do `tenantId`: as opções
 * são lidas com `where: { tenantId }` além do `tipoId` da relação.
 */
export const tipoSelect = (tenantId: string) =>
  ({
    id: true,
    nome: true,
    multipla: true,
    opcoes: {
      where: { tenantId },
      orderBy: { ordem: "asc" },
      select: { id: true, nome: true, acrescimoCentavos: true, acrescimoMin: true, observacao: true }
    }
  }) satisfies Prisma.TipoSelect;

/** A linha do Prisma já tem exatamente a forma do contrato; o map fixa o tipo e os campos. */
export function mapTipo(t: {
  id: string;
  nome: string;
  multipla: boolean;
  opcoes: {
    id: string;
    nome: string;
    acrescimoCentavos: number;
    acrescimoMin: number;
    observacao: ModoObservacao;
  }[];
}): Tipo {
  return {
    id: t.id,
    nome: t.nome,
    multipla: t.multipla,
    opcoes: t.opcoes.map((o) => ({
      id: o.id,
      nome: o.nome,
      acrescimoCentavos: o.acrescimoCentavos,
      acrescimoMin: o.acrescimoMin,
      observacao: o.observacao
    }))
  };
}

/**
 * Erro do Prisma por CÓDIGO, não por `instanceof` (ver `ehViolacaoDeUnicidade` em
 * `core/billing/webhookRoutes.ts`: o `instanceof` depende de a instância vir da mesma cópia do
 * `@prisma/client`).
 */
export function ehErroPrisma(erro: unknown, ...codigos: string[]): boolean {
  if (typeof erro !== "object" || erro === null) return false;
  const code = (erro as { code?: unknown }).code;
  return typeof code === "string" && codigos.includes(code);
}

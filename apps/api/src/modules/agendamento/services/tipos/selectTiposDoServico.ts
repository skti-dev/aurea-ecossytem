import type { Prisma } from "@prisma/client";
import type { ModoObservacao } from "@aurea/contracts";

/**
 * Fragmento de `select` com os TIPOS de um serviço e suas opções (0025), para entrar no MESMO
 * `servico.findFirst`/`findMany` que já existia — o hold, o motor e a vitrine pública não fazem
 * consulta a mais por causa dos tipos.
 *
 * INVARIANTE 1 (isolamento), também nas relações:
 * - os vínculos são filtrados por `tenantId` **e** por `tipo: { tenantId }` — o `tipo` é uma
 *   relação to-one e não aceita `where` próprio, então o filtro mora na lista de vínculos (guard
 *   A-I1 da 0025);
 * - as opções são filtradas por `tenantId`.
 * O `tenantId` do tipo e da opção vem no resultado para a função pura conferir de novo (defesa em
 * profundidade) — quem expõe o resultado o descarta.
 */
export const tiposDoServicoSelect = (tenantId: string) =>
  ({
    tipos: {
      where: { tenantId, tipo: { tenantId } },
      orderBy: { ordem: "asc" },
      select: {
        obrigatorio: true,
        tipo: {
          select: {
            id: true,
            tenantId: true,
            nome: true,
            multipla: true,
            opcoes: {
              where: { tenantId },
              orderBy: { ordem: "asc" },
              select: {
                id: true,
                tenantId: true,
                nome: true,
                acrescimoCentavos: true,
                acrescimoMin: true,
                observacao: true
              }
            }
          }
        }
      }
    }
  }) satisfies Prisma.ServicoSelect;

/** Um vínculo como o fragmento acima o devolve. */
export interface VinculoLido {
  obrigatorio: boolean;
  tipo: {
    id: string;
    tenantId: string;
    nome: string;
    multipla: boolean;
    opcoes: {
      id: string;
      tenantId: string;
      nome: string;
      acrescimoCentavos: number;
      acrescimoMin: number;
      observacao: ModoObservacao;
    }[];
  };
}

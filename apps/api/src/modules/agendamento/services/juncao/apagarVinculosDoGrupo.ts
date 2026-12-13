import type { Prisma } from "@prisma/client";
import type { ChaveCliente } from "@aurea/contracts";
import { colunasDaPrincipal, exigirTenant } from "./grupoDoCliente";

/**
 * Apaga os vínculos de um grupo (agendamento/0048, P6) — dentro da transação da ELIMINAÇÃO dos dados do cliente (0046),
 * que é quem passa a `tx`: o vínculo guarda e-mail e telefone, e a eliminação apaga tudo que identifica a pessoa.
 *
 * INVARIANTE 1: `deleteMany` por `{ tenantId, principalTipo, principalValor }`; `tenantId` ou principal vazios lançam
 * antes de qualquer chamada (G1 do guard).
 */
export async function apagarVinculosDoGrupo(
  tx: Prisma.TransactionClient,
  tenantId: string,
  principal: ChaveCliente
): Promise<number> {
  exigirTenant(tenantId);
  const r = await tx.vinculoCliente.deleteMany({ where: { tenantId, ...colunasDaPrincipal(principal) } });
  return r.count;
}

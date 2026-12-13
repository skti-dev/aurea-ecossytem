import { useQuery } from "@tanstack/react-query";
import type { ListarTenantsQuery } from "@aurea/contracts";
import { listarTenants } from "../lib/api/tenants.js";

/**
 * **L1** — a lista de estabelecimentos.
 *
 * ⚠️ **Os filtros entram na chave do cache.** Sem isso o React Query serve a página 1 quando a
 * pessoa pede a 2, ou o resultado da busca anterior quando ela troca o termo — e o bug parece
 * da api.
 */
export function useTenants(query: ListarTenantsQuery) {
  return useQuery({
    queryKey: ["admin", "tenants", query],
    queryFn: () => listarTenants(query),
    placeholderData: (anterior) => anterior
  });
}

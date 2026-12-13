import { useQuery } from "@tanstack/react-query";
import { detalharTenant } from "../lib/api/tenants.js";

/** **L2** — um estabelecimento, em detalhe. */
export function useTenantDetalhe(tenantId: string) {
  return useQuery({
    queryKey: ["admin", "tenant", tenantId],
    queryFn: () => detalharTenant(tenantId)
  });
}

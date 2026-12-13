import { useQuery } from "@tanstack/react-query";
import type { ListarAuditoriaQuery } from "@aurea/contracts";
import { listarAuditoria } from "../lib/api/auditoria.js";

/** **L4** — a trilha. O `tenantId` do filtro é alvo, nunca escopo. */
export function useAuditoria(query: ListarAuditoriaQuery) {
  return useQuery({
    queryKey: ["admin", "auditoria", query],
    queryFn: () => listarAuditoria(query),
    placeholderData: (anterior) => anterior
  });
}

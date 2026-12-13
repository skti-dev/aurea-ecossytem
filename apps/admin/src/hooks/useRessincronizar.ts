import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ressincronizarTenant } from "../lib/api/tenants.js";

/**
 * Ressincronizar a assinatura de um estabelecimento com o Stripe (core/0043, #72).
 *
 * Invalida o detalhe (os carimbos e a situação mudam), a trilha (a ação acabou de gravar uma linha), a
 * lista e o resumo (o estado da assinatura aparece nos dois) — CR10 da crítica.
 */
export function useRessincronizar(tenantId: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (motivo: string) => ressincronizarTenant(tenantId, { motivo }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin", "tenant", tenantId] });
      void queryClient.invalidateQueries({ queryKey: ["admin", "auditoria"] });
      void queryClient.invalidateQueries({ queryKey: ["admin", "tenants"] });
      void queryClient.invalidateQueries({ queryKey: ["admin", "resumo"] });
    }
  });
}

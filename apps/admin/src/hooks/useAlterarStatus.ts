import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { CategoriaSuspensao, TenantStatus } from "@aurea/contracts";
import { reativarTenant, suspenderTenant } from "../lib/api/tenants.js";
import { codigoErro } from "../lib/erros.js";

/**
 * A alavanca: suspender ou reativar um estabelecimento.
 *
 * ⚠️ Invalida o **detalhe** e a **trilha** daquele tenant. A trilha porque a ação acabou de
 * gravar uma linha nela — e a aba ao lado estaria mostrando o passado. Invalida também a lista,
 * onde o status aparece.
 */
export function useAlterarStatus(tenantId: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({
      novoStatus,
      motivo,
      categoria,
      repeticao
    }: {
      novoStatus: TenantStatus;
      motivo: string;
      /** Obrigatória ao suspender (core/0035); o modal só confirma com ela escolhida. */
      categoria?: CategoriaSuspensao;
      /**
       * Repetir a ação no status atual (core/0050): a api recusa com `409 STATUS_MUDOU` se o status já mudou. Só vai
       * no corpo quando é `true` — o contrato não aceita `false`.
       */
      repeticao?: boolean;
    }) => {
      const extra = repeticao ? { repeticao: true as const } : {};
      if (novoStatus === "suspenso") {
        if (!categoria) throw new Error("Escolha a categoria da suspensão.");
        return suspenderTenant(tenantId, { motivo, categoria, ...extra });
      }
      return reativarTenant(tenantId, { motivo, ...extra });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin", "tenant", tenantId] });
      void queryClient.invalidateQueries({ queryKey: ["admin", "auditoria"] });
      void queryClient.invalidateQueries({ queryKey: ["admin", "tenants"] });
      void queryClient.invalidateQueries({ queryKey: ["admin", "resumo"] });
    },
    // core/0050 (C5): a tela estava velha. Relê o detalhe para mostrar o status de agora (o toast diz o porquê).
    onError: (e) => {
      if (codigoErro(e) === "STATUS_MUDOU") {
        void queryClient.invalidateQueries({ queryKey: ["admin", "tenant", tenantId] });
      }
    }
  });
}

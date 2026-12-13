import type { QueryClient } from "@tanstack/react-query";
import { CODIGO_PLANO_INSUFICIENTE } from "@aurea/contracts";
import { codigoErro, statusErro } from "./erros";

/** O erro é o `402 PLANO_INSUFICIENTE` do recurso por plano (core/0039)? */
export function ehPlanoInsuficiente(e: unknown): boolean {
  return statusErro(e) === 402 && codigoErro(e) === CODIGO_PLANO_INSUFICIENTE;
}

/**
 * Reação global ao `402 PLANO_INSUFICIENTE` (core/0039), ligada no `QueryCache`/`MutationCache`.
 *
 * NÃO é o paywall: o interceptor de `api.ts` só desvia para `/assinatura` com `ENTITLEMENT_REQUIRED`.
 * Aqui só recarregamos a situação da assinatura — o plano pode ter caído (troca no portal, webhook
 * recente) e a tela passa a mostrar o recurso travado. `exact: true` para não recarregar também a
 * vitrine (`["assinatura","planos"]`). O toast continua com quem chamou.
 */
export function aoErroDePlano(qc: QueryClient) {
  return (e: unknown): void => {
    if (ehPlanoInsuficiente(e)) {
      void qc.invalidateQueries({ queryKey: ["assinatura"], exact: true });
    }
  };
}

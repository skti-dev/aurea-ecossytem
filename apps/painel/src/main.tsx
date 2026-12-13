import React from "react";
import ReactDOM from "react-dom/client";
import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AuthProvider } from "./contexts/AuthContext";
import { ToastProvider } from "./contexts/ToastContext";
import { ConfirmProvider } from "@aurea/ui";
import { AppRoutes } from "./routes";
import { OPCOES_PADRAO } from "./lib/retry";
import { aoErroDePlano } from "./lib/planoInsuficiente";
// core/0048: as fontes vêm da própria origem (como no agendar, core/0047) — nenhuma requisição a terceiros.
import "@fontsource-variable/inter";
import "@fontsource-variable/inter-tight";
import "./index.css";

// A política de re-tentativa mora em `lib/retry.ts`, testada (core/0011). Sem ela o
// QueryClient nasce com `retry: 3`, e uma sessão vencida vira ~7s de "Carregando…" por query.
//
// core/0039: um `402 PLANO_INSUFICIENTE` (recurso de plano) recarrega a situação da assinatura em
// qualquer query ou mutação — o plano pode ter caído, e a tela passa a mostrar o recurso travado.
// Não é o paywall: esse continua só no interceptor do `ENTITLEMENT_REQUIRED` (`lib/api.ts`).
const queryClient: QueryClient = new QueryClient({
  defaultOptions: OPCOES_PADRAO,
  queryCache: new QueryCache({ onError: (e) => aoErroDePlano(queryClient)(e) }),
  mutationCache: new MutationCache({ onError: (e) => aoErroDePlano(queryClient)(e) })
});

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <AuthProvider>
          <ConfirmProvider>
            <AppRoutes />
          </ConfirmProvider>
        </AuthProvider>
      </ToastProvider>
    </QueryClientProvider>
  </React.StrictMode>
);

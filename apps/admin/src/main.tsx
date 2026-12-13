import React from "react";
import ReactDOM from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { SessaoAdminProvider } from "./contexts/SessaoAdminContext.js";
import { ToastProvider } from "./contexts/ToastContext.js";
import { AppRoutes } from "./routes.js";
// core/0049: Inter e Inter Tight da própria origem, como o painel e o agendar (antes do CSS do app).
import "@fontsource-variable/inter";
import "@fontsource-variable/inter-tight";
import "./index.css";

/**
 * ⚠️ As duas opções abaixo são **regra**, não ajuste de performance. É o único lugar do app
 * onde elas cabem, e as duas foram achado de validador.
 */
const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      /**
       * Um `401` re-tentado três vezes gasta cota do rate-limit (5 tentativas de login por IP a
       * cada 15 minutos) e atrasa o retorno ao login. Nenhuma leitura daqui é cara o bastante
       * para valer retry automático.
       *
       * ⚠️ Isto pertence ao TanStack Query, e **não** ao axios — o axios não tem opção `retry`,
       * e pôr a regra lá seria um no-op silencioso.
       */
      retry: false,
      /**
       * ⚠️ **Isto não é performance: é a trilha.**
       *
       * `registrarLeituraAdmin` (`apps/api/src/core/admin/routes.ts:117`) registra **toda**
       * leitura cross-tenant em log estruturado — é a metade da decisão **D4** que cobre
       * leitura. Com o padrão `true`, cada alt-tab de volta ao navegador refaz todas as queries
       * montadas e **grava linhas que ninguém pediu**: numa investigação de meia hora com a aba
       * indo e voltando, o log passa a dizer que o admin olhou aquele estabelecimento quarenta
       * vezes.
       *
       * A D4 declara esse log como não-fonte-de-verdade, mas isso não é licença para ele medir
       * foco de janela em vez de intenção.
       */
      refetchOnWindowFocus: false
    }
  }
});

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <SessaoAdminProvider>
          <AppRoutes />
        </SessaoAdminProvider>
      </ToastProvider>
    </QueryClientProvider>
  </React.StrictMode>
);

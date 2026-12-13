import React from "react";
import ReactDOM from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter } from "react-router-dom";
import { ConfirmProvider } from "@aurea/ui";
import { App } from "./App";
import { OPCOES_PADRAO } from "./lib/retry";
// core/0047: as fontes saem da PRÓPRIA origem (o Vite copia os arquivos para o `dist`) — nenhum terceiro no link
// público. Inter no texto, Inter Tight nos títulos e valores (`font-titulo`).
import "@fontsource-variable/inter";
import "@fontsource-variable/inter-tight";
import "./index.css";

/**
 * ⚠️ As opções abaixo são **regra**, não ajuste de performance (0018).
 *
 * Até aqui isto era `new QueryClient()` cru — `retry: 3` com backoff caindo sobre um
 * `404 TENANT_NOT_FOUND` que nunca vira `200`, e a tela do consumidor presa em "Carregando…"
 * enquanto as re-tentativas não se esgotavam. Mesmo formato do `apps/admin/src/main.tsx:13-41`,
 * que é o outro app da casa que configura o cliente com o motivo escrito.
 *
 * 🔴 **Por que o objeto mora em `lib/retry.ts` e não inline aqui:** este módulo renderiza a
 * árvore no import, então nada dele é alcançável por teste. Lá o objeto é importável, e o
 * `satisfies DefaultOptions` faz o mesmo trabalho que o literal inline faria — reprovar no
 * `typecheck` uma opção escrita fora de `queries`/`mutations`, que de outro modo o react-query
 * ignoraria em silêncio, devolvendo `retry: 3` com a suíte verde. O que a suíte trava está em
 * `lib/retry.spec.ts`, incluindo os quatro gatilhos de refetch que **não** podem ser
 * configurados.
 */
const queryClient = new QueryClient({ defaultOptions: OPCOES_PADRAO });

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <ConfirmProvider>
          <App />
        </ConfirmProvider>
      </BrowserRouter>
    </QueryClientProvider>
  </React.StrictMode>
);

import { Route, Routes } from "react-router-dom";
import { AgendarPage } from "./pages/AgendarPage";
import { ReservaTokenPage } from "./pages/ReservaTokenPage";
import { MinhasReservasPage } from "./pages/MinhasReservasPage";
import { RetornoPagamentoPage } from "./pages/RetornoPagamentoPage";
import { TemaTenant } from "./components/TemaTenant";

/**
 * Roteamento público por slug do link (0003). O tenant é sempre o `:tenantSlug` da URL.
 * - `/:tenantSlug`               → fluxo de agendamento
 * - `/:tenantSlug/reserva/:token` → consulta/cancelamento self-service (e pós-confirmação)
 * - `/:tenantSlug/minhas-reservas` → as reservas do consumidor com sessão (0024)
 * - `/:tenantSlug/pagamento/:reservaId` → retorno do pagamento online (0029), com a marca do tenant
 *
 * `TemaTenant` (0008) aplica a marca do tenant (cor/rótulos/nome) nas duas telas públicas.
 */
export function App() {
  return (
    <Routes>
      <Route
        path="/:tenantSlug"
        element={
          <TemaTenant fluxo>
            <AgendarPage />
          </TemaTenant>
        }
      />
      <Route
        path="/:tenantSlug/reserva/:token"
        element={
          <TemaTenant>
            <ReservaTokenPage />
          </TemaTenant>
        }
      />
      <Route
        path="/:tenantSlug/minhas-reservas"
        element={
          <TemaTenant>
            <MinhasReservasPage />
          </TemaTenant>
        }
      />
      <Route
        path="/:tenantSlug/pagamento/:reservaId"
        element={
          <TemaTenant>
            <RetornoPagamentoPage />
          </TemaTenant>
        }
      />
      <Route path="*" element={<SemLink />} />
    </Routes>
  );
}

function SemLink() {
  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col items-center justify-center gap-2 p-6 text-center">
      <h1 className="text-xl font-bold text-aurea-600">Agendar</h1>
      <p className="text-sm text-gray-600">
        Abra o link de agendamento do estabelecimento para começar.
      </p>
    </main>
  );
}

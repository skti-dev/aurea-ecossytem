import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import type { ReactNode } from "react";
import { useSessaoAdmin } from "./contexts/SessaoAdminContext.js";
import { AdminLayout } from "./components/AdminLayout.js";
import { LoginPage } from "./pages/LoginPage.js";
import { ResumoPage } from "./pages/ResumoPage.js";
import { TenantsPage } from "./pages/TenantsPage.js";
import { TenantDetalhePage } from "./pages/TenantDetalhePage.js";
import { AuditoriaPage } from "./pages/AuditoriaPage.js";
import { AdminsPage } from "./pages/AdminsPage.js";
import { SenhaGeradaModal } from "./components/SenhaGeradaModal.js";

/**
 * Rota protegida da área administrativa.
 *
 * ⚠️ **Não existe estado "carregando", e a ausência é a decisão.** No painel, o guard espera um
 * `GET /me` porque a sessão vive num cookie httpOnly que o JS não lê — há o que recuperar. Aqui
 * o token é um bearer em memória (**D1**): se ele não está no estado, ele não existe em lugar
 * nenhum, e isso é imediato e definitivo. Um spinner aqui seria esperar por algo que nunca vem.
 */
function Protegida({ children }: { children: ReactNode }) {
  const { autenticado } = useSessaoAdmin();
  return autenticado ? <>{children}</> : <Navigate to="/login" replace />;
}

/** Só para quem NÃO tem sessão. Com sessão, vai para o resumo. */
function SomenteDeslogado({ children }: { children: ReactNode }) {
  const { autenticado } = useSessaoAdmin();
  return autenticado ? <Navigate to="/" replace /> : <>{children}</>;
}

export function AppRoutes() {
  return (
    <BrowserRouter>
      <Routes>
        <Route
          path="/login"
          element={
            <SomenteDeslogado>
              <LoginPage />
            </SomenteDeslogado>
          }
        />
        <Route
          path="/"
          element={
            <Protegida>
              <AdminLayout />
            </Protegida>
          }
        >
          {/* A tela inicial é o resumo (decisão N5): "como vai a plataforma" antes de
              "o que faço agora". */}
          <Route index element={<ResumoPage />} />
          <Route path="estabelecimentos" element={<TenantsPage />} />
          <Route path="estabelecimentos/:tenantId" element={<TenantDetalhePage />} />
          {/* A trilha existe nos DOIS lugares (N6): aqui, com filtro por ação e os eventos de
              autenticação (que têm `tenantId: null` e sumiriam numa aba); e dentro do detalhe
              do estabelecimento, pré-filtrada. */}
          <Route path="auditoria" element={<AuditoriaPage />} />
          {/* core/0044 (#49/#59): gestão das contas de super-admin. */}
          <Route path="administradores" element={<AdminsPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
      {/* core/0044 (CR1): ACIMA das rotas protegidas — a senha nova da própria conta sobrevive ao fim da sessão. */}
      <SenhaGeradaModal />
    </BrowserRouter>
  );
}

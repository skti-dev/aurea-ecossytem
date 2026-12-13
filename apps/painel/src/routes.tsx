import { BrowserRouter, Navigate, Route, Routes, useLocation } from "react-router-dom";
import type { ReactNode } from "react";
import { useAuth } from "./contexts/AuthContext";
import { AppLayout } from "./components/AppLayout";
import { LoginPage } from "./pages/LoginPage";
import { OnboardingPage } from "./pages/OnboardingPage";
import { VerifiqueEmailPage } from "./pages/VerifiqueEmailPage";
import { ConfirmarCadastroPage } from "./pages/ConfirmarCadastroPage";
import { EsqueciSenhaPage } from "./pages/EsqueciSenhaPage";
import { RedefinirSenhaPage } from "./pages/RedefinirSenhaPage";
import { AgendaPage } from "./pages/agendamento/AgendaPage";
import { ServicosPage } from "./pages/agendamento/ServicosPage";
import { ProfissionaisPage } from "./pages/agendamento/ProfissionaisPage";
import { DisponibilidadePage } from "./pages/agendamento/DisponibilidadePage";
import { ConfigPage } from "./pages/agendamento/ConfigPage";
import { PagamentosPage } from "./pages/agendamento/PagamentosPage";
import { ClientesPage } from "./pages/agendamento/ClientesPage";
import { PersonalizacaoPage } from "./pages/agendamento/PersonalizacaoPage";
import { PromocoesPage } from "./pages/agendamento/PromocoesPage";
import { AssinaturaPage } from "./pages/AssinaturaPage";
import { RecebimentosPage } from "./pages/RecebimentosPage";
import { ContaPage } from "./pages/ContaPage";
import { RecebimentosVinculoPage } from "./pages/RecebimentosVinculoPage";
import { SuspensoPage } from "./pages/SuspensoPage";
import { ExigeAssinatura } from "./components/ExigeAssinatura";
import { destinoDoEstado, estadoDoLogin } from "./lib/destinoLogin";
import { Esqueleto } from "@aurea/ui";

function Carregando() {
  return <Esqueleto linhas={3} altura={80} className="p-6" />;
}

/**
 * Rota privada: exige sessão; sem ela, redireciona ao login guardando o destino (core/0042, #159) no `state` — nunca na
 * URL — para o login voltar a ele. Só um destino da lista permitida é guardado (`estadoDoLogin`).
 */
function Protegida({ children }: { children: ReactNode }) {
  const { user, carregando } = useAuth();
  const location = useLocation();
  if (carregando) {
    return <Carregando />;
  }
  if (!user) {
    return <Navigate to="/login" replace state={estadoDoLogin(location.pathname, location.search)} />;
  }
  return <>{children}</>;
}

/**
 * Rota só para quem NÃO tem sessão (ex.: /login). Se o usuário já está autenticado
 * (após logar ou ao dar F5 com cookie válido), manda para o destino guardado pelo `Protegida` — revalidado pela lista
 * permitida (core/0042) — ou para a tela principal.
 */
function SomenteDeslogado({ children }: { children: ReactNode }) {
  const { user, carregando } = useAuth();
  const location = useLocation();
  if (carregando) {
    return <Carregando />;
  }
  if (user) {
    return <Navigate to={destinoDoEstado(location.state)} replace />;
  }
  return <>{children}</>;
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
        {/* Cadastro self-serve (público/anônimo). Fora do guard de sessão. Desde a 0006 o
            formulário NÃO estabelece sessão — ele leva a `/verifique-email`; quem estabelece é
            a `/confirmar-cadastro`, pelo link do e-mail. */}
        <Route
          path="/onboarding"
          element={
            <SomenteDeslogado>
              <OnboardingPage />
            </SomenteDeslogado>
          }
        />
        {/* 0006 — os dois passos novos do cadastro, ambos pre-sessao.
            `/verifique-email` e a tela de espera; `/confirmar-cadastro` recebe o link do
            e-mail, cria o estabelecimento e ja estabelece a sessao. */}
        <Route
          path="/verifique-email"
          element={
            <SomenteDeslogado>
              <VerifiqueEmailPage />
            </SomenteDeslogado>
          }
        />
        <Route
          path="/confirmar-cadastro"
          element={
            <SomenteDeslogado>
              <ConfirmarCadastroPage />
            </SomenteDeslogado>
          }
        />
        {/* 0007 — recuperação de senha, os dois passos, ambos pré-sessão.
            ⚠️ `/redefinir-senha` NÃO estabelece sessão (diferente de `/confirmar-cadastro`):
            ela troca a senha e manda para o login. Ver o comentário da própria página. */}
        <Route
          path="/esqueci-senha"
          element={
            <SomenteDeslogado>
              <EsqueciSenhaPage />
            </SomenteDeslogado>
          }
        />
        <Route
          path="/redefinir-senha"
          element={
            <SomenteDeslogado>
              <RedefinirSenhaPage />
            </SomenteDeslogado>
          }
        />
        {/* 0008 — estabelecimento suspenso pela SeabraTech.
            ⚠️ FORA do `AppLayout` de propósito: o layout carrega menu, assinatura e outras
            chamadas que devolveriam o mesmo 404 e reentrariam no interceptor. E fora do
            `Protegida` também — a sessão continua válida (é o TENANT que está suspenso, não o
            usuário), mas amarrar esta tela ao guard a tornaria inalcançável no exato momento em
            que ela é necessária. */}
        <Route path="/suspenso" element={<SuspensoPage />} />
        <Route
          path="/"
          element={
            <Protegida>
              <AppLayout />
            </Protegida>
          }
        >
          <Route index element={<Navigate to="/agendamento/agenda" replace />} />
          {/* Situação da assinatura (0004). Fica FORA do prefixo do módulo e FORA do
              paywall de propósito: é tela de plataforma, e é justamente ela que explica
              o bloqueio — trancá-la atrás do próprio bloqueio seria um beco sem saída. */}
          <Route path="assinatura" element={<AssinaturaPage />} />
          {/* Conta de recebimento (core/0020). FORA do paywall pelo mesmo motivo de
              `assinatura`: é dado do estabelecimento, não recurso do módulo, e dá para preparar a
              conta com a assinatura vencida (o cadastro do Stripe pode levar dias). Tem aba
              própria, que também sobrevive ao bloqueio (ver `AppLayout`). */}
          <Route path="recebimentos" element={<RecebimentosPage />} />
          {/* Volta do Stripe no vínculo da conta que o lojista já tem (core/0041). Fora do paywall, como a de cima. */}
          <Route path="recebimentos/vinculo" element={<RecebimentosVinculoPage />} />
          {/* Conta (core/0021): dados de quem está logado e troca de senha. FORA do paywall pelo
              mesmo motivo das duas acima — quem está com a assinatura vencida e desconfia de uma
              invasão precisa trocar a senha. Todos os papéis. Abre pelo cabeçalho. */}
          <Route path="conta" element={<ContaPage />} />
          {/* PAYWALL: tudo do módulo vive aqui dentro. Sem assinatura valendo, a guarda
              redireciona para /assinatura antes de a tela montar. */}
          <Route element={<ExigeAssinatura />}>
            <Route path="agendamento/agenda" element={<AgendaPage />} />
            {/* 0042: área de clientes (toda a equipe; a api decide). */}
            <Route path="agendamento/clientes" element={<ClientesPage />} />
            <Route path="agendamento/servicos" element={<ServicosPage />} />
            <Route path="agendamento/profissionais" element={<ProfissionaisPage />} />
            <Route path="agendamento/disponibilidade" element={<DisponibilidadePage />} />
            <Route path="agendamento/personalizacao" element={<PersonalizacaoPage />} />
            <Route path="agendamento/config" element={<ConfigPage />} />
            {/* 0044: promoções (recurso Premium — sem o plano, travado e só leitura; a api decide). */}
            <Route path="agendamento/promocoes" element={<PromocoesPage />} />
            {/* 0030: lista de pagamentos online (só o dono; a api decide). */}
            <Route path="agendamento/pagamentos" element={<PagamentosPage />} />
          </Route>
        </Route>
      </Routes>
    </BrowserRouter>
  );
}

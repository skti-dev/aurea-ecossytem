import { useEffect, useRef } from "react";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import { History, LayoutDashboard, Lock, LogOut, ShieldCheck, Store, type LucideIcon } from "lucide-react";
import { Button } from "@aurea/ui";
import { useSessaoAdmin } from "../contexts/SessaoAdminContext.js";
import { estiloDoMarcador, useMarcadorDeslizante } from "../hooks/useMarcadorDeslizante.js";

const ABAS: readonly { para: string; rotulo: string; exato: boolean; icone: LucideIcon }[] = [
  { para: "/", rotulo: "Resumo", exato: true, icone: LayoutDashboard },
  { para: "/estabelecimentos", rotulo: "Estabelecimentos", exato: false, icone: Store },
  { para: "/auditoria", rotulo: "Trilha", exato: false, icone: History },
  { para: "/administradores", rotulo: "Administradores", exato: false, icone: ShieldCheck }
];

const ATIVO = '[aria-current="page"]';

/** A marca da plataforma: o quadrado índigo com o "A" (o admin não tem estabelecimento para mostrar). */
function Marca({ compacta = false }: { compacta?: boolean }) {
  return (
    <span className="flex items-center gap-2.5">
      <span
        aria-hidden="true"
        className={`grid shrink-0 place-items-center bg-primaria-600 font-titulo font-bold text-white ${
          compacta ? "h-7 w-7 rounded-lg text-sm" : "h-8 w-8 rounded-[9px] text-base"
        }`}
      >
        A
      </span>
      <span className="leading-tight">
        <span className="block font-titulo text-[15px] font-semibold text-gray-900">Aurea</span>
        <span className={`text-xs text-gray-500 ${compacta ? "hidden sm:block" : "block"}`}>Administração</span>
      </span>
    </span>
  );
}

/**
 * Casca da área logada (core/0049, C5–C6).
 *
 * ⚠️ **O app não seta as variáveis da rampa em lugar nenhum** (ajuste **CR4**). Sem tenant resolvido não há cor de
 * marca a aplicar, e a rampa cai no fallback Aurea do preset: o app fica índigo, pixel a pixel. `@aurea/ui` continua
 * usando `primaria-*` por dentro e isso está certo: a regra é sobre as CSS vars, não sobre as classes.
 *
 * **Desktop-first** (N4): a partir de `lg`, as áreas ficam numa coluna fixa à esquerda, com a pílula que desliza até a
 * ativa. Abaixo disso, volta a barra no topo, com as abas numa linha que rola de lado e a mesma pílula. Os dois `nav`
 * existem no DOM; o escondido (`display:none`) sai da árvore de acessibilidade e mede zero, e o marcador dele some.
 */
export function AdminLayout() {
  const { admin, sair } = useSessaoAdmin();
  const { pathname } = useLocation();
  const navLateral = useRef<HTMLElement>(null);
  const navTopo = useRef<HTMLElement>(null);
  const pilulaLateral = useMarcadorDeslizante(navLateral, ATIVO, [pathname]);
  const pilulaTopo = useMarcadorDeslizante(navTopo, ATIVO, [pathname]);

  // Na barra do topo, a aba ativa entra na área visível ao trocar de rota.
  useEffect(() => {
    navTopo.current?.querySelector<HTMLElement>(ATIVO)?.scrollIntoView({ inline: "nearest", block: "nearest" });
  }, [pathname]);

  const classeLink = (ativo: boolean, vertical: boolean) =>
    `relative z-10 flex items-center rounded-forma-sm text-sm font-medium transition-colors duration-rapida focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primaria-400 ${
      vertical ? "gap-2.5 px-2.5 py-2" : "shrink-0 whitespace-nowrap px-3 py-1.5"
    } ${ativo ? "text-primaria-700" : "text-gray-600 hover:text-gray-900"}`;

  return (
    <div className="min-h-screen bg-gray-50 lg:grid lg:grid-cols-[232px_minmax(0,1fr)]">
      <aside className="sticky top-0 hidden h-screen flex-col gap-5 overflow-y-auto border-r bg-white px-3 py-5 lg:flex">
        <div className="px-2">
          <Marca />
        </div>

        <nav ref={navLateral} aria-label="Áreas" className="relative flex flex-col gap-0.5">
          <span
            aria-hidden="true"
            className="absolute left-0 top-0 rounded-forma-sm bg-primaria-100 duration-base ease-saida"
            style={estiloDoMarcador(pilulaLateral)}
          />
          {ABAS.map(({ para, rotulo, exato, icone: Icone }) => (
            <NavLink key={para} to={para} end={exato} className={({ isActive }) => classeLink(isActive, true)}>
              <Icone aria-hidden="true" className="h-[18px] w-[18px]" />
              {rotulo}
            </NavLink>
          ))}
        </nav>

        <div className="mt-auto space-y-3">
          {/* A linha que a decisão D1 manda deixar à vista: recarregar desloga, de propósito. */}
          <p className="flex items-start gap-1.5 px-2 text-xs leading-snug text-gray-500">
            <Lock aria-hidden="true" className="mt-px h-3.5 w-3.5 shrink-0" />
            Recarregar a página pede um novo login.
          </p>
          <div className="flex items-center gap-2.5 border-t px-2 pt-3">
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-semibold text-gray-900">{admin?.nome}</span>
              <span className="block truncate text-xs text-gray-500">{admin?.email}</span>
            </span>
            <button
              type="button"
              onClick={sair}
              aria-label="Sair"
              title="Sair"
              className="grid h-9 w-9 shrink-0 place-items-center rounded-forma-sm text-gray-500 transition-colors duration-rapida hover:bg-gray-100 hover:text-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primaria-400"
            >
              <LogOut aria-hidden="true" className="h-[18px] w-[18px]" />
            </button>
          </div>
        </div>
      </aside>

      <header className="border-b bg-white lg:hidden">
        <div className="flex items-center gap-3 px-4 pt-3 sm:pb-0">
          <Marca compacta />
          <div className="ml-auto flex items-center gap-3">
            <span className="hidden truncate text-sm text-gray-500 sm:inline">{admin?.email}</span>
            <Button type="button" variant="ghost" size="sm" onClick={sair}>
              Sair
            </Button>
          </div>
        </div>
        <nav
          ref={navTopo}
          aria-label="Áreas"
          className="relative flex gap-1 overflow-x-auto px-3 py-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          <span
            aria-hidden="true"
            className="absolute left-0 top-0 rounded-forma-sm bg-primaria-100 duration-base ease-saida"
            style={estiloDoMarcador(pilulaTopo)}
          />
          {ABAS.map(({ para, rotulo, exato }) => (
            <NavLink key={para} to={para} end={exato} className={({ isActive }) => classeLink(isActive, false)}>
              {rotulo}
            </NavLink>
          ))}
        </nav>
      </header>

      {/* `key` pelo caminho: cada área entra com o esmaecer curto (só opacidade, R2). */}
      <main key={pathname} className="entra-tela mx-auto w-full max-w-6xl px-4 py-6 lg:px-8">
        <Outlet />
      </main>
    </div>
  );
}

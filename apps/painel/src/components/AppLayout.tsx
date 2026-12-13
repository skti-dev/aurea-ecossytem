import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ComponentType } from "react";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import {
  CalendarDays,
  Contact,
  Ellipsis,
  Scissors,
  Users,
  CalendarClock,
  Palette,
  Settings,
  Tag,
  CreditCard,
  Receipt,
  Sparkles,
  Wallet
} from "lucide-react";
import type { LucideProps } from "lucide-react";
import { BottomSheet } from "@aurea/ui";
import type { RecursoPlano } from "@aurea/contracts";
import { abaTravadaPorPlano } from "../lib/abasPremium";
import { montarAbasDesktop } from "../lib/abasDesktop";
import { useAssinatura } from "../hooks/useAssinatura";
import { algumaAtiva, colunaAtiva, dividirAbasMobile } from "../lib/abasMobile";
import { useAuth } from "../contexts/AuthContext";
import { useToast } from "../contexts/ToastContext";
import { MENSAGEM_SAIR_FALHOU } from "../lib/sessao401";
import { useModuloLiberado } from "./ExigeAssinatura";
import { FaixaAssinatura } from "./FaixaAssinatura";
import { GuiaAgendamento } from "./GuiaAgendamento";
import { TemaPainel } from "./TemaPainel";
import { CabecalhoPainel } from "./CabecalhoPainel";
import { useRetornoDoPortal } from "../hooks/useRetornoDoPortal";

interface Aba {
  to: string;
  label: string;
  icone: ComponentType<LucideProps>;
  /** core/0053: a tela da aba é um recurso de plano — sem o plano, a aba leva o ícone do Premium. */
  recurso?: RecursoPlano;
}

/**
 * Abas do MÓDULO: somem junto com o acesso, porque levariam de volta ao paywall.
 *
 * agendamento/0053: em ordem de USO, por faixas — dia a dia, semanal, montagem do negócio —, com uma exceção pedida
 * pelo Augusto: Serviços logo depois da Agenda, pela importância (é o cardápio do negócio). As quatro primeiras são as
 * fixas da barra do celular (`dividirAbasMobile`); o resto vai para o "Mais". No menu de cima do dono, "Pagamentos"
 * entra depois de Configurações, antes de Recebimentos (agendamento/0054, `montarAbasDesktop`).
 */
const abasModulo = [
  // Dia a dia, e o cardápio do negócio.
  { to: "/agendamento/agenda", label: "Agenda", icone: CalendarDays },
  { to: "/agendamento/servicos", label: "Serviços", icone: Scissors },
  { to: "/agendamento/clientes", label: "Clientes", icone: Contact },
  // Semanal: folgas e bloqueios; promoções (Premium — sem o plano, a tela mostra o convite, 0044).
  { to: "/agendamento/disponibilidade", label: "Disponibilidade", icone: CalendarClock },
  { to: "/agendamento/promocoes", label: "Promoções", icone: Tag, recurso: "promocoes" },
  // Montagem do negócio: mexe-se na implantação e de vez em quando.
  { to: "/agendamento/profissionais", label: "Profissionais", icone: Users },
  { to: "/agendamento/personalizacao", label: "Personalização", icone: Palette },
  { to: "/agendamento/config", label: "Configurações", icone: Settings }
] satisfies Aba[];

/**
 * Aba da assinatura (0005). Fica **fora** da lista do módulo de propósito, por duas razões:
 *
 * 1. Ela é de CONTA, não de módulo — continua valendo no dia em que houver o segundo módulo.
 * 2. Ela é a única que sobrevive ao bloqueio. Quando o acesso cai, as abas do módulo somem
 *    (ofereceriam seis portas trancadas) e esta é justamente a porta que abre.
 *
 * Até aqui o único caminho para a tela era o selo de teste no cabeçalho — que só existe
 * durante o teste. Quem já assinou não tinha por onde chegar em "trocar de plano" ou "ver
 * minhas faturas" sem digitar a URL.
 */
const abaAssinatura = {
  to: "/assinatura",
  label: "Assinatura",
  icone: CreditCard
} satisfies Aba;

/**
 * Aba de recebimentos (core/0020). De CONTA, como a da assinatura, e pelo mesmo motivo sobrevive ao
 * bloqueio: a conta de recebimento é do estabelecimento, e a tela funciona com o acesso vencido.
 * A primeira versão não tinha aba (o menu móvel já tinha sete colunas); o Augusto pediu a aba.
 */
const abaRecebimentos = {
  to: "/recebimentos",
  label: "Recebimentos",
  icone: Wallet
} satisfies Aba;

/**
 * Aba de pagamentos (agendamento/0030): lista dos pagamentos online. Só do DONO (a api responde 403 aos outros) e
 * só no menu de CIMA (desktop/tablet): a barra de baixo do celular já está no limite de colunas, e lá o acesso é um
 * link no topo da Agenda. Do módulo: some com o acesso, como as outras. No menu de cima, no fim das abas do módulo
 * (agendamento/0054): não é essencial ao dia a dia.
 */
const abaPagamentos = {
  to: "/agendamento/pagamentos",
  label: "Pagamentos",
  icone: Receipt
} satisfies Aba;

/** Casca do painel logado: cabeçalho + navegação do módulo + área de conteúdo. */
export function AppLayout() {
  const { user, sair } = useAuth();
  // 0044: na volta do portal do Stripe, relê a assinatura (o plano pode ter mudado agora).
  useRetornoDoPortal();
  const toast = useToast();
  // core/0038 (#75): sem duplo envio enquanto o logout está em voo (CA11).
  const [saindo, setSaindo] = useState(false);

  /**
   * Se o logout falhou, a pessoa CONTINUA logada (o cookie é `httpOnly`; só o servidor o apaga), e
   * a tela diz isso em vez de fingir que saiu (D-P2). Em `"saiu"`/`"outra-sessao"` a árvore é
   * remontada pela troca de sessão; o `setSaindo` de uma árvore desmontada é inofensivo.
   */
  async function aoSair() {
    setSaindo(true);
    const resultado = await sair();
    setSaindo(false);
    if (resultado === "falhou") toast.erro(MENSAGEM_SAIR_FALHOU);
  }
  const [guiaAberto, setGuiaAberto] = useState(false);
  const moduloLiberado = useModuloLiberado();
  const abas: Aba[] = moduloLiberado
    ? [...abasModulo, abaRecebimentos, abaAssinatura]
    : [abaRecebimentos, abaAssinatura];
  // 0030 / agendamento/0054: no menu de cima, o dono ganha "Pagamentos" no fim das abas do módulo.
  const abasDesktop: Aba[] = montarAbasDesktop({
    abas,
    pagamentos: abaPagamentos,
    dono: user?.role === "owner",
    moduloLiberado,
    rotasDeConta: [abaRecebimentos.to, abaAssinatura.to]
  });
  // 0031 (#150): no celular, até 5 colunas. Com o acesso liberado ficam as quatro de uso diário
  // e o resto vai para o "Mais"; bloqueado (2 abas), não há "Mais".
  const { fixas, mais } = dividirAbasMobile(abas);
  // core/0053 (D1): o ícone do Premium só para quem NÃO tem o plano. A query é a mesma do `useModuloLiberado`
  // (deduplicada); sem assinatura ainda, nenhum ícone (nada pisca).
  const { data: assinatura } = useAssinatura();
  const premium = (a: Aba) => abaTravadaPorPlano(a, assinatura);
  const { pathname } = useLocation();
  const [maisAberto, setMaisAberto] = useState(false);
  // Fecha a folha ao trocar de tela também pelo voltar do navegador, não só pelo toque no item.
  useEffect(() => setMaisAberto(false), [pathname]);
  const maisAtivo = algumaAtiva(pathname, mais);

  // core/0048 (C5): a coluna da pílula. Sem aba ativa (Conta; Pagamentos no celular), ela some ONDE ESTÁ — o último
  // índice fica guardado para não deslizar até a primeira coluna.
  const colunas = fixas.length + (mais.length ? 1 : 0);
  const coluna = colunaAtiva(pathname, fixas, mais);
  const ultimaColuna = useRef(0);
  if (coluna !== null) ultimaColuna.current = coluna;

  // core/0048 (C6): o traço das abas de cima é UM elemento posicionado por medida (as abas têm larguras diferentes).
  // Remede ao trocar de tela, quando a lista muda ("Pagamentos" entra depois que o usuário carrega), no resize e
  // quando as fontes terminam de carregar (a Inter muda a largura do texto).
  const navTopoRef = useRef<HTMLElement>(null);
  const tracoRef = useRef<HTMLSpanElement>(null);
  // core/0053: o ícone do Premium chega depois da assinatura e alarga a aba — entra na chave para remedir.
  const chaveAbasDesktop = abasDesktop.map((a) => `${a.to}${premium(a) ? "*" : ""}`).join("|");
  useLayoutEffect(() => {
    const nav = navTopoRef.current;
    const traco = tracoRef.current;
    if (!nav || !traco) return;
    const medir = () => {
      const ativa = nav.querySelector<HTMLElement>('a[aria-current="page"]');
      if (!ativa) {
        traco.style.opacity = "0";
        return;
      }
      traco.style.opacity = "1";
      traco.style.width = `${ativa.offsetWidth - 16}px`;
      traco.style.transform = `translateX(${ativa.offsetLeft + 8}px)`;
    };
    medir();
    window.addEventListener("resize", medir);
    let vivo = true;
    document.fonts?.ready.then(() => vivo && medir()).catch(() => {});
    return () => {
      vivo = false;
      window.removeEventListener("resize", medir);
    };
  }, [pathname, chaveAbasDesktop]);

  // core/0048 (C8, C20): a altura da barra de baixo vira uma CSS var no root, para o toast e a barra de salvar ficarem
  // ACIMA dela. `getBoundingClientRect` já inclui o padding da área segura — ninguém soma `env()` de novo. A partir de
  // `sm` a barra é `display: none` e a altura medida é 0.
  const navBaixoRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const nav = navBaixoRef.current;
    const root = document.documentElement;
    if (!nav) return;
    const publicar = () =>
      root.style.setProperty("--altura-barra-inferior", `${nav.getBoundingClientRect().height}px`);
    publicar();
    const obs = typeof ResizeObserver !== "undefined" ? new ResizeObserver(publicar) : null;
    obs?.observe(nav);
    window.addEventListener("resize", publicar);
    return () => {
      obs?.disconnect();
      window.removeEventListener("resize", publicar);
      root.style.removeProperty("--altura-barra-inferior");
    };
  }, []);

  return (
    // overflow-x-clip: impede que algum elemento fora de fluxo crie rolagem horizontal e estique a barra inferior
    // fixa (o balão de ajuda do Campo, o caso original da 0031). `clip` e não `hidden` (core/0048): `hidden` faz deste
    // div um contêiner de rolagem, e o `sticky` da prévia da Personalização grudaria nele — que nunca rola.
    <div className="min-h-screen overflow-x-clip bg-gray-50">
      <TemaPainel />
      <CabecalhoPainel
        nomeUsuario={user?.nome}
        saindo={saindo}
        onSair={() => void aoSair()}
        onAjuda={() => setGuiaAberto(true)}
      />

      {/* Aviso do fim do acesso (0004) — logo abaixo do cabeçalho, antes da navegação,
          para ser a primeira coisa lida. Só renderiza quando há algo a fazer. */}
      <FaixaAssinatura />

      <GuiaAgendamento aberto={guiaAberto} onFechar={() => setGuiaAberto(false)} />

      {/* Com o módulo bloqueado (0004) as abas DO MÓDULO somem das duas barras: oferecer abas
          que só devolvem ao paywall seria convidar o lojista a bater seis vezes na mesma porta
          trancada. Sobra a de Assinatura — a única que abre. */}

      {/* Abas horizontais: só no desktop/tablet. No mobile usamos a barra inferior. */}
      <nav
        ref={navTopoRef}
        className="relative hidden gap-1 overflow-x-auto border-b bg-white px-2 [scrollbar-width:none] sm:flex"
        aria-label="Navegação do módulo"
      >
        {abasDesktop.map((t) => {
          const Icone = t.icone;
          return (
            <NavLink
              key={t.to}
              to={t.to}
              className={({ isActive }) =>
                `flex items-center gap-1.5 whitespace-nowrap px-3 py-2.5 text-sm font-medium transition-colors duration-rapida ease-saida ${
                  isActive ? "text-primaria-700" : "text-gray-500 hover:text-gray-800"
                }`
              }
            >
              <Icone className="h-4 w-4" aria-hidden="true" />
              {t.label}
              {premium(t) && <IconePremium />}
            </NavLink>
          );
        })}
        <span
          ref={tracoRef}
          aria-hidden="true"
          className="pointer-events-none absolute bottom-0 left-0 h-0.5 w-0 rounded-full bg-primaria-500 opacity-0 transition-[transform,width,opacity] duration-base ease-saida"
        />
      </nav>

      {/* pb extra no mobile p/ o conteúdo não ficar sob a barra inferior fixa. core/0048 (C7): a tela entra com um
          esmaecer curto — `key` só pelo pathname (a limpeza do `?dia=&reserva=` da Agenda não remonta). */}
      <main key={pathname} className="entra-tela mx-auto max-w-3xl space-y-6 p-4 pb-24 sm:pb-4">
        <Outlet />
      </main>

      {/* Barra inferior estilo app: só no mobile. */}
      <nav
        ref={navBaixoRef}
        className="fixed inset-x-0 bottom-0 z-40 grid border-t bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur sm:hidden"
        // Colunas por estilo, não por classe: o número de colunas muda com o acesso (5 liberado,
        // 2 bloqueado) e o Tailwind só gera as classes que consegue ver escritas no código.
        style={{
          gridTemplateColumns: `repeat(${colunas}, minmax(0, 1fr))`
        }}
        aria-label="Navegação principal"
      >
        {/* core/0048 (C5): UMA pílula que desliza até a coluna ativa (colunas iguais ⇒ posição só por CSS). */}
        <span
          aria-hidden="true"
          className={`pointer-events-none absolute left-0 top-1.5 flex h-8 justify-center transition-[transform,opacity] duration-base ease-saida ${
            coluna === null ? "opacity-0" : "opacity-100"
          }`}
          style={{
            width: `calc(100% / ${colunas})`,
            transform: `translateX(${ultimaColuna.current * 100}%)`
          }}
        >
          <span className="h-8 w-14 rounded-full bg-primaria-100" />
        </span>
        {fixas.map((t) => {
          const Icone = t.icone;
          return (
            <NavLink key={t.to} to={t.to} className={({ isActive }) => classeItemBarra(isActive)}>
              <ConteudoItemBarra icone={Icone} rotulo={t.label} />
            </NavLink>
          );
        })}
        {mais.length > 0 && (
          <button
            type="button"
            className={classeItemBarra(maisAtivo)}
            aria-haspopup="dialog"
            aria-expanded={maisAberto}
            onClick={() => setMaisAberto(true)}
          >
            <ConteudoItemBarra icone={Ellipsis} rotulo="Mais" />
          </button>
        )}
      </nav>

      <BottomSheet aberto={maisAberto} onFechar={() => setMaisAberto(false)} titulo="Mais" arrastavel>
        <ul className="flex flex-col">
          {mais.map((t) => {
            const Icone = t.icone;
            return (
              <li key={t.to}>
                <NavLink
                  to={t.to}
                  onClick={() => setMaisAberto(false)}
                  className={({ isActive }) =>
                    `flex min-h-12 items-center gap-3 rounded-forma-md px-2 py-2.5 text-[15px] font-medium transition-colors active:bg-gray-100 ${
                      isActive ? "bg-primaria-50 text-primaria-700" : "text-gray-700"
                    }`
                  }
                >
                  <Icone className="h-5 w-5 shrink-0" aria-hidden="true" />
                  {t.label}
                  {premium(t) && <IconePremium />}
                </NavLink>
              </li>
            );
          })}
        </ul>
      </BottomSheet>
    </div>
  );
}

/**
 * O ícone do Premium (core/0053): o mesmo `Sparkles` do `SeloPlano`, para o lojista ligar a aba ao convite da tela.
 * Na barra de baixo do celular não entra (coluna ícone-sobre-rótulo, sem espaço); hoje nenhum recurso de plano é fixa.
 */
function IconePremium() {
  return (
    <Sparkles role="img" aria-label="Premium" className="h-3.5 w-3.5 shrink-0 text-primaria-500" />
  );
}

/** Item da barra inferior (aba ou "Mais"): ícone sobre o rótulo; o ativo em `primaria-700`, sobre a pílula. */
function classeItemBarra(ativo: boolean): string {
  return `relative flex min-h-14 min-w-0 flex-col items-center gap-1 px-1 pb-1.5 pt-2.5 text-[10.5px] font-semibold leading-none transition-colors duration-rapida ease-saida ${
    ativo ? "text-primaria-700" : "text-gray-500"
  }`;
}

function ConteudoItemBarra({
  icone: Icone,
  rotulo
}: {
  icone: ComponentType<LucideProps>;
  rotulo: string;
}) {
  return (
    <>
      <span className="flex h-6 items-center justify-center motion-safe:transition-transform motion-safe:active:scale-90">
        <Icone className="h-[22px] w-[22px]" aria-hidden="true" />
      </span>
      <span className="w-full truncate text-center">{rotulo}</span>
    </>
  );
}

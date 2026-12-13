import { NavLink } from "react-router-dom";
import { CircleHelp, LogOut, UserRound } from "lucide-react";
import { useEstabelecimento } from "../hooks/useEstabelecimento";
import { usePersonalizacao } from "../hooks/usePersonalizacao";
import { iniciaisDe } from "../lib/iniciais";
import { SeloAssinatura } from "./SeloAssinatura";

/** Botão de ícone do cabeçalho: 40 px visíveis, área de toque de 44 (core/0048, C25). No `sm`+ mostra o rótulo. */
const BOTAO_ICONE =
  "relative inline-flex h-10 min-w-10 items-center justify-center gap-1.5 rounded-full px-2 text-sm font-medium text-gray-600 transition-colors duration-rapida ease-saida hover:bg-gray-100 hover:text-gray-900 disabled:opacity-50 after:absolute after:-inset-0.5 after:content-[''] sm:px-3";

/**
 * Cabeçalho do painel (core/0048, C4): o logo do estabelecimento (ou as iniciais na cor da loja) e o nome, no lugar de
 * "Aurea · Painel".
 *
 * - O nome vem do `useEstabelecimento` (todos os papéis, também fora do paywall).
 * - O logo vem da query da Personalização que a casca JÁ faz pelo `TemaPainel` (mesma chave ⇒ nenhuma requisição
 *   nova). Sem dado dela (carregando, erro), ficam as iniciais.
 * - Ajuda, Conta e Sair: o que cada um faz não mudou; no celular viram ícones com `aria-label`/`title`.
 */
export function CabecalhoPainel({
  nomeUsuario,
  saindo,
  onSair,
  onAjuda
}: {
  nomeUsuario: string | undefined;
  saindo: boolean;
  onSair: () => void;
  onAjuda: () => void;
}) {
  const { data: estabelecimento } = useEstabelecimento();
  const { data: personalizacao } = usePersonalizacao();
  const nome = estabelecimento?.nome?.trim() || "";
  const logoUrl = personalizacao?.logoUrl ?? null;
  const iniciais = iniciaisDe(nome) || "P";

  return (
    <header className="flex items-center gap-3 border-b bg-white py-2 pl-4 pr-2 sm:px-4">
      {logoUrl ? (
        <img
          src={logoUrl}
          alt=""
          className="h-9 w-9 shrink-0 rounded-forma-sm border border-gray-100 bg-white object-contain"
        />
      ) : (
        <span
          aria-hidden="true"
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-forma-sm bg-primaria-500 font-titulo text-sm font-bold text-sobre-primaria"
        >
          {iniciais}
        </span>
      )}
      <div className="min-w-0 flex-1 leading-tight">
        <span className="block text-[11px] font-semibold uppercase tracking-wide text-gray-400">Painel</span>
        <span className="block truncate font-titulo text-base font-bold tracking-tight text-gray-900">
          {nome || "Painel"}
        </span>
      </div>
      <div className="flex shrink-0 items-center gap-0.5">
        {/* Selo silencioso do teste (0005): informação permanente enquanto o teste corre.
            A faixa abaixo continua sendo o alarme, e só acende quando há o que fazer. */}
        <SeloAssinatura />
        <button
          type="button"
          onClick={onAjuda}
          aria-label="Ajuda"
          title="Como configurar o agendamento"
          className={BOTAO_ICONE}
        >
          <CircleHelp className="h-5 w-5 shrink-0" aria-hidden="true" />
          <span className="hidden sm:inline">Ajuda</span>
        </button>
        {/* Conta (core/0021): o nome do usuário é a porta da tela Conta. No celular, só o ícone. */}
        <NavLink
          to="/conta"
          aria-label="Conta"
          title="Conta"
          className={({ isActive }) =>
            `${BOTAO_ICONE} min-w-0 ${isActive ? "!text-primaria-700" : ""}`
          }
        >
          <UserRound className="h-5 w-5 shrink-0" aria-hidden="true" />
          <span className="hidden max-w-[12rem] truncate sm:inline">{nomeUsuario}</span>
        </NavLink>
        <button
          type="button"
          onClick={onSair}
          disabled={saindo}
          aria-busy={saindo || undefined}
          aria-label={saindo ? "Saindo…" : "Sair"}
          title="Sair"
          className={BOTAO_ICONE}
        >
          <LogOut className="h-5 w-5 shrink-0" aria-hidden="true" />
          <span className="hidden sm:inline">{saindo ? "Saindo…" : "Sair"}</span>
        </button>
      </div>
    </header>
  );
}

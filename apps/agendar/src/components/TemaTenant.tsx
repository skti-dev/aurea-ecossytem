import { useEffect, type ReactNode } from "react";
import { useParams } from "react-router-dom";
import { COR_PRIMARIA_PADRAO } from "@aurea/contracts";
import { fundoPreset, varsDaForma, varsDaRampa, VARS_FORMA, VARS_RAMPA } from "@aurea/ui";
import { usePersonalizacao } from "../hooks/useAgendamento";
import { codigoErro } from "../lib/format";
import { LinkIndisponivel } from "./LinkIndisponivel";
import {
  PERSONALIZACAO_PADRAO,
  PersonalizacaoProvider
} from "../contexts/PersonalizacaoContext";

/**
 * Aplica a marca do tenant (white-label, 0008) na superfície pública:
 * - deriva a rampa da cor-base e seta as CSS vars no root (os componentes de @aurea/ui e
 *   as classes `primaria-*` passam a usar a cor do tenant) — inclusive as duas cores de
 *   TEXTO sobre a cor do tenant (0003), que vêm no mesmo objeto e não têm como ser
 *   esquecidas;
 * - provê rótulos/nome/preset para a árvore via contexto.
 *
 * Cor no padrão aurea ⇒ NÃO seta var nenhuma (cai no fallback aurea exato do token →
 * idêntico ao de hoje). Loading/erro ⇒ padrões (a tela nunca quebra). Consome só campos
 * de `PersonalizacaoPublica` (exposição mínima — invariante 3).
 *
 * ## O guard de `TENANT_NOT_FOUND` (0018)
 *
 * Ele mora **aqui**, e não no `AgendarPage` como o do `402`, porque as duas perguntas são
 * diferentes. O `withTenant` roda antes de tudo (`publicRoutes.ts:54`) e derruba as **duas**
 * rotas do app igualmente — inclusive a de quem só quer consultar a reserva que já tem, que a
 * carve-out mantém viva no `402` mas não no `404`. Como o `TemaTenant` já monta a
 * `usePersonalizacao` nas duas rotas, um guard só cobre as duas.
 */
export function TemaTenant({ children, fluxo = false }: { children: ReactNode; fluxo?: boolean }) {
  const { tenantSlug = "" } = useParams();
  const { data, error, refetch, isFetching } = usePersonalizacao(tenantSlug);

  /**
   * 🔴 A condição é o `code`, **nunca** `isError` genérico.
   *
   * `GET /personalizacao` também é entitlement-gated (`publicRoutes.ts:98`), então o
   * estabelecimento com a **assinatura vencida** erra com `402 ENTITLEMENT_REQUIRED`. Um guard
   * por `isError` mostraria "link indisponível" para ele e engoliria o
   * `AgendamentoIndisponivel` — regressão direta do que a 0004 entregou. Os dois códigos são
   * disjuntos porque o `withTenant` roda antes do portão de entitlement.
   */
  const linkIndisponivel = codigoErro(error) === "TENANT_NOT_FOUND";

  /**
   * ⚠️ Sem tenant utilizável, **sem marca de tenant** — e garantir isso dá trabalho.
   *
   * Um refetch que falha **mantém** o `state.data` da resposta anterior. Um estabelecimento
   * suspenso *depois* de a personalização ter carregado deixaria `data` com a marca dele e
   * `error` com o `404`, e a tela de "link indisponível" sairia **tingida com a identidade do
   * estabelecimento suspenso** — inclusive o botão, que consome a rampa `primaria-*`. Forçar o
   * padrão aqui faz o efeito abaixo cair no ramo do `removeProperty` e limpar a rampa, sem
   * precisar de um segundo dono das mesmas CSS vars.
   */
  const perso = linkIndisponivel ? PERSONALIZACAO_PADRAO : (data ?? PERSONALIZACAO_PADRAO);
  const cor = perso.corPrimaria;

  useEffect(() => {
    const root = document.documentElement;
    const custom = cor.toUpperCase() !== COR_PRIMARIA_PADRAO;
    if (custom) {
      Object.entries(varsDaRampa(cor)).forEach(([nome, valor]) =>
        root.style.setProperty(nome, valor)
      );
    } else {
      VARS_RAMPA.forEach((v) => root.style.removeProperty(v));
    }
    return () => VARS_RAMPA.forEach((v) => root.style.removeProperty(v));
  }, [cor]);

  /**
   * Forma (core/0047), espelhando o efeito da cor: só por `varsDaForma` (mapa fixo — o valor da rede nunca chega cru
   * ao CSS), as 4 vars sempre escritas juntas e limpas no MESMO efeito. Limpar devolve o "suave" do `:root`
   * (`index.css`), então trocar de estabelecimento na mesma aba não herda a forma do anterior.
   */
  const forma = perso.forma;
  useEffect(() => {
    const root = document.documentElement;
    Object.entries(varsDaForma(forma)).forEach(([nome, valor]) => root.style.setProperty(nome, valor));
    return () => VARS_FORMA.forEach((v) => root.style.removeProperty(v));
  }, [forma]);

  // Substitui o `return` inteiro, sem o wrapper de `min-h-screen`/`fundoPreset`: a tela é a
  // família do `SemLink` (`App.tsx:37-45`), a outra tela de "não há tenant", e traz o próprio
  // `<main>`. Evita os dois `min-h-screen` empilhados.
  //
  // ⚠️ `refetch()`, e não invalidação: a `usePersonalizacao` tem `staleTime` de 5 min, então
  // invalidar não garantiria uma ida ao servidor.
  if (linkIndisponivel) {
    return <LinkIndisponivel onTentar={() => refetch()} tentando={isFetching} />;
  }

  return (
    <PersonalizacaoProvider value={perso}>
      {/* core/0048: a Capa (faixa na cor da loja) só existe no FLUXO — as outras páginas põem texto direto sobre o
          fundo e, com ela, ficam com a base lisa (`semCapa`). */}
      <div className="min-h-screen" style={fundoPreset(perso.iconePreset, { semCapa: !fluxo })}>
        {children}
      </div>
    </PersonalizacaoProvider>
  );
}

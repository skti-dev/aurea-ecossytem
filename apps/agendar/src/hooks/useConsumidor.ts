import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient
} from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import type {
  EntrarConsumidorInput,
  SecaoMinhasReservas,
  SessaoConsumidorPublica,
  SolicitarCodigoInput
} from "@aurea/contracts";
import * as apiAg from "../lib/api/agendamento";
import { codigoErro } from "../lib/format";
import { ORIGEM_MINHAS_RESERVAS } from "../lib/origemReserva";

/**
 * Sessão do consumidor NUM estabelecimento (0023). A sessão em si é o cookie httpOnly que a api
 * grava — o JS nunca o lê. Quem diz se há sessão é `GET /consumidor/sessao`, e esta é a ÚNICA
 * fonte da verdade da tela: nada de guardar "logado" em `localStorage`.
 *
 * `retry`: o padrão do app (`lib/retry.ts`), que não repete `4xx`. Sem sobrescrever.
 */
const chave = (slug: string) => ["sessaoConsumidor", slug] as const;

export function useSessaoConsumidor(slug: string) {
  return useQuery({
    queryKey: chave(slug),
    queryFn: () => apiAg.obterSessao(slug),
    // Muda só quando a pessoa entra ou sai, e as duas ações atualizam o cache na hora.
    staleTime: 5 * 60 * 1000
  });
}

export function useSolicitarCodigo(slug: string) {
  return useMutation({
    mutationFn: (input: SolicitarCodigoInput) => apiAg.solicitarCodigo(slug, input)
  });
}

/**
 * Apaga do navegador o que é de uma pessoa (0024, C10): a lista de reservas e as reservas abertas
 * (com o "Em nome de"). Num aparelho compartilhado, nada disso fica para quem entrar depois.
 */
function esquecerReservasDoConsumidor(qc: QueryClient, slug: string) {
  qc.removeQueries({ queryKey: ["minhasReservas", slug] });
  qc.removeQueries({ queryKey: ["reserva", slug] });
}

/**
 * A sessão acabou (Sair, ou a api respondeu `CONSUMIDOR_SEM_SESSAO`): a tela volta a ser anônima e
 * o histórico sai do cache. Ponto ÚNICO — travado por `minhasReservas.gate.spec.ts`.
 */
export function limparDadosDoConsumidor(qc: QueryClient, slug: string) {
  qc.setQueryData<SessaoConsumidorPublica>(chave(slug), { consumidor: null });
  esquecerReservasDoConsumidor(qc, slug);
}

export function useEntrar(slug: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: EntrarConsumidorInput) => apiAg.entrar(slug, input),
    onSuccess: (sessao) => {
      // 0024: quem entra agora pode não ser quem estava antes neste aparelho.
      esquecerReservasDoConsumidor(qc, slug);
      qc.setQueryData<SessaoConsumidorPublica>(chave(slug), sessao);
    }
  });
}

/**
 * Sair zera o estado local no sucesso E no erro: com a assinatura do estabelecimento vencida há
 * mais de 90 dias (ou ele suspenso), a rota responde 402/404, mas a pessoa pediu para sair e a
 * tela tem de refletir isso. A sessão no servidor fica inerte nesses casos (R6 da spec).
 *
 * 0024 (C14): no servidor, o Sair encerra TODOS os aparelhos deste consumidor neste
 * estabelecimento — a tela confirma antes de chamar.
 */
export function useSair(slug: string) {
  const qc = useQueryClient();
  const esquecer = () => limparDadosDoConsumidor(qc, slug);
  return useMutation({
    mutationFn: () => apiAg.sair(slug),
    onSuccess: esquecer,
    onError: esquecer
  });
}

/**
 * Excluir a conta (0041, #109). Diferente do `useSair`, DE PROPÓSITO: só limpa o estado local no
 * SUCESSO — se a exclusão falhou (402, 404, 429, rede, 5xx), a conta ainda existe e a tela tem de dizer
 * isso. A exceção é o `CONSUMIDOR_SEM_SESSAO` (401), que limpa como em toda rota com sessão.
 *
 * `aoExcluir` roda ANTES de limpar, no mesmo callback: a página marca "conta excluída" no mesmo render
 * em que a sessão vira `null`, sem lampejo de "Entre para ver" (B5 da crítica).
 */
export function useExcluirConta(slug: string, aoExcluir: () => void) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => apiAg.excluirConta(slug, { confirmacao: true }),
    onSuccess: () => {
      aoExcluir();
      limparDadosDoConsumidor(qc, slug);
    },
    onError: (erro) => {
      if (codigoErro(erro) === "CONSUMIDOR_SEM_SESSAO") limparDadosDoConsumidor(qc, slug);
    }
  });
}

// --- Minhas reservas (0024) ---

/** A sessão acabou do lado da api: a tela volta a ser anônima. Relança o erro. */
function seSemSessao(qc: QueryClient, slug: string, erro: unknown): never {
  if (codigoErro(erro) === "CONSUMIDOR_SEM_SESSAO") limparDadosDoConsumidor(qc, slug);
  throw erro;
}

/**
 * Uma seção de "Minhas reservas", de 20 em 20 ("Ver mais").
 *
 * - O **e-mail do dono** está na chave: nada da lista de uma pessoa aparece para outra no mesmo
 *   aparelho, nem por um instante (C10).
 * - `staleTime` de 30 s: o react-query v5 rebusca TODAS as páginas carregadas no foco e na
 *   remontagem (o "Voltar" da tela da reserva) — sem isso, duas seções com até 10 páginas batem nos
 *   60/min do IP. O cancelar invalida a lista (`useCancelarReserva`).
 * - O `401` é tratado DENTRO da `queryFn` (v5 não tem `onError` em query).
 */
export function useMinhasReservas(slug: string, email: string | null, secao: SecaoMinhasReservas) {
  const qc = useQueryClient();
  return useInfiniteQuery({
    queryKey: ["minhasReservas", slug, email, secao],
    queryFn: ({ pageParam }) =>
      apiAg
        .listarMinhasReservas(slug, { secao, pagina: pageParam })
        .catch((e: unknown) => seSemSessao(qc, slug, e)),
    initialPageParam: 1,
    getNextPageParam: (ultima, todas) => (ultima.temMais ? todas.length + 1 : undefined),
    enabled: !!email,
    staleTime: 30 * 1000
  });
}

/** Abre um item: troca o `id` pelo token e vai para a tela da reserva que já existe (C6, C9). */
export function useAbrirMinhaReserva(slug: string) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  return useMutation({
    mutationFn: (reservaId: string) =>
      apiAg.abrirMinhaReserva(slug, reservaId).catch((e: unknown) => seSemSessao(qc, slug, e)),
    onSuccess: ({ token }) =>
      navigate(`/${encodeURIComponent(slug)}/reserva/${encodeURIComponent(token)}`, {
        state: ORIGEM_MINHAS_RESERVAS
      })
  });
}

import {
  createContext,
  Fragment,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  type ReactNode
} from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { LoginInput, TenantPublic, UserPublic } from "@aurea/contracts";
import {
  login as loginRequest,
  logout as logoutRequest,
  me as meRequest
} from "../lib/api/auth";
import {
  aplicarSessao,
  AUTH_ME,
  buscarSessao,
  encerrarSessao,
  epocaAtual,
  escutarOutrasAbas,
  ouvirTrocaDeSessao,
  registrarSessaoNaTela,
  vincularAoServidor,
  type ResultadoSair
} from "../lib/sessao";

interface AuthContextValue {
  user: UserPublic | null;
  tenant: TenantPublic | null;
  carregando: boolean;
  entrar: (input: LoginInput) => Promise<void>;
  /** Estabelece a sessão a partir de uma resposta que já traz user+tenant (ex.: onboarding). */
  estabelecerSessao: (res: { user: UserPublic; tenant: TenantPublic }) => void;
  /** Não rejeita: o resultado diz se saiu, se o logout falhou ou se outra aba trocou a sessão. */
  sair: () => Promise<ResultadoSair>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

/**
 * Diz a `sessao.ts` qual usuário está na TELA (core/0018) — é ele que vai no header
 * `x-aurea-sessao`, e não o do cache, que troca antes de a árvore de A sair.
 *
 * `useLayoutEffect` porque roda no commit, antes de pintar e de qualquer evento chegar à árvore
 * nova, e antes dos efeitos passivos (onde as queries novas buscam). É o PRIMEIRO filho do
 * `Fragment` da geração para nenhum irmão rodar antes dele no mesmo commit. A `epoca` vai junto
 * porque o `user` pode mudar num commit separado do remonte; ver `registrarSessaoNaTela`.
 */
function SessaoNaTela({ id, epoca }: { id: string | null; epoca: number }) {
  useLayoutEffect(() => registrarSessaoNaTela(id, epoca), [id, epoca]);
  return null;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [tenant, setTenant] = useState<TenantPublic | null>(null);
  /**
   * Geração da sessão (core/0014, D7). Muda a cada troca e é a `key` da árvore abaixo: trocar de
   * sessão DESMONTA tudo — inclusive o `ConfirmProvider`. A época do `api.ts` protege respostas,
   * mas não um diálogo de confirmação de A (com nome de cliente de A) esperando um clique que
   * executaria a ação com o cookie de B. Desmontado, o `confirm` pendente nunca resolve.
   *
   * ⚠️ **É a própria época** (core/0018), e não um contador à parte: `<SessaoNaTela>` só registra
   * o usuário de uma árvore da época ATUAL.
   */
  const [geracao, setGeracao] = useState(epocaAtual);

  // Recupera a sessão via cookie httpOnly. O React Query deduplica a chamada em voo,
  // então o duplo-mount do StrictMode (dev) gera apenas 1 request. `retry: false`
  // evita reenviar em erro; `staleTime: Infinity` não refaz sozinho, MAS o foco refaz sempre.
  const meQuery = useQuery({
    queryKey: AUTH_ME,
    // Revalidar o `me` e receber OUTRO usuário é troca de sessão — `buscarSessao` limpa (D8).
    queryFn: () => buscarSessao(queryClient, meRequest),
    retry: false,
    staleTime: Infinity,
    // core/0017 (D5): rede de segurança para o aviso de outra aba que se perdeu (aba congelada,
    // navegador sem `BroadcastChannel`). `"always"` ignora o `staleTime`. Seguro porque o
    // `queryFn` é `buscarSessao`: outro usuário, ou `401`, passa pela troca de sessão.
    refetchOnWindowFocus: "always"
  });

  const user = meQuery.data ?? null;

  /**
   * Toda troca de sessão remonta a árvore (core/0017, D4) — venha ela deste `AuthProvider`, de
   * outra aba ou da revalidação do `me`. Antes, só `estabelecerSessao`/`sair` remontavam: uma
   * troca detectada por `buscarSessao` deixava vivo um `confirm` de A esperando o clique.
   */
  useEffect(
    () =>
      ouvirTrocaDeSessao(() => {
        setTenant(null);
        setGeracao(epocaAtual());
      }),
    []
  );

  // core/0017: a troca de sessão feita em outra aba chega aqui (o cookie é do navegador).
  useEffect(() => escutarOutrasAbas(queryClient), [queryClient]);

  // core/0018: o `409 SESSAO_DIVERGENTE` revalida o `me` deste `QueryClient` (em `sessao.ts`).
  useEffect(() => vincularAoServidor(queryClient), [queryClient]);

  /**
   * Estabelece a sessão — reusado pelo login e pela confirmação de cadastro. `aplicarSessao`
   * descarta o cache ANTES de gravar o usuário novo (core/0014, C2): defesa para o caso de a
   * sessão anterior não ter saído pelo `sair()`.
   *
   * O ouvinte acima zera o `tenant` e remonta; o `setTenant` daqui vem DEPOIS, no mesmo lote do
   * React, e é o que vale.
   */
  function estabelecerSessao(res: { user: UserPublic; tenant: TenantPublic }) {
    aplicarSessao(queryClient, res.user);
    setTenant(res.tenant);
  }

  async function entrar(input: LoginInput) {
    const res = await loginRequest(input);
    estabelecerSessao(res);
  }

  /**
   * core/0038 (#75): a troca local só acontece se o logout VOLTOU — ver `encerrarSessao`. Na
   * saída, o de sempre: nada do servidor sobrevive (core/0014), o ouvinte de troca zera o `tenant`
   * e remonta, e as outras abas são avisadas (core/0017).
   */
  function sair() {
    return encerrarSessao(queryClient, logoutRequest);
  }

  const value = useMemo(
    () => ({
      user,
      tenant,
      carregando: meQuery.isLoading,
      entrar,
      estabelecerSessao,
      sair
    }),
    [user, tenant, meQuery.isLoading]
  );

  return (
    <AuthContext.Provider value={value}>
      <Fragment key={geracao}>
        <SessaoNaTela id={user?.id ?? null} epoca={geracao} />
        {children}
      </Fragment>
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth deve ser usado dentro de <AuthProvider>.");
  }
  return ctx;
}

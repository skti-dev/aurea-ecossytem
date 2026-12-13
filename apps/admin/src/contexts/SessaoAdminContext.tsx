import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode
} from "react";
import type { AdminPublic, AdminSessao } from "@aurea/contracts";
import { definirToken, registrarSaidaDeSessao } from "../lib/api.js";
import type { MotivoSaida } from "../lib/sessao401.js";

/**
 * A sessão do super-admin — **em memória, e só em memória**.
 *
 * ## A decisão (D1 da 0008), e por que ela não é negociável
 *
 * O token vive num `useState`. Não vai para `localStorage`, `sessionStorage` nem cookie.
 *
 * A razão não é "cookie é inseguro" — é mais específica: o cookie do assinante é gravado pela
 * api e o navegador o anexa pelo **destino** da requisição. Então um app administrativo
 * separado que usasse o mesmo mecanismo de cookie **não reduziria em nada** o raio de um XSS no
 * painel: o script anexaria o cookie a `/admin/*` do mesmo jeito. É a metade **bearer** que
 * fecha a fronteira, não a metade "app novo".
 *
 * E `localStorage` desfaz isso por outro caminho: ele é legível por **qualquer script daquela
 * origem**, e a origem passou a ser a única barreira que sobrou. Guardar o bearer lá troca uma
 * credencial inalcançável por uma credencial persistente e lida por JS — exatamente o oposto do
 * que a decisão comprou.
 *
 * ⚠️ **Consequência aceita: recarregar a página desloga.** Não é bug, e não tem conserto que
 * não seja desfazer a decisão. `guardas.gate.spec.ts` quebra a suíte se `localStorage`,
 * `sessionStorage` ou `document.cookie` aparecerem em `src/` — inclusive num `.tsx`.
 *
 * ## O `motivoSaida`, e o que ele NÃO cobre
 *
 * Quando um `401` de sessão morta chega numa sessão viva, guardamos o motivo para o login
 * explicar ("expirou" vs "foi encerrada" — são coisas diferentes: a segunda quer dizer que
 * alguém trocou a senha desta conta pelo CLI).
 *
 * ⚠️ Ele mora no mesmo `useState` que o reload destrói. **Depois de um F5 não há motivo a
 * mostrar**, e a tela cai num login limpo — é por isso que o critério 9 da spec fala em "login
 * limpo" e só o 10 fala em explicar. Prometer uma mensagem que sobrevive ao reload seria um
 * critério incumprível.
 */
/**
 * Uma senha gerada pela gestão de contas (core/0044), à espera de ser copiada. **Só em memória** — o mesmo lugar do
 * bearer (D1 da 0008): nada de storage, nada de cache de query.
 */
export interface SenhaParaMostrar {
  senha: string;
  /** De quem é a senha. */
  email: string;
  /** O que aconteceu, numa frase ("Conta criada", "Senha redefinida"…). */
  titulo: string;
  /** A senha é da PRÓPRIA conta: a sessão já foi encerrada e o modal aparece sobre o login (CR1). */
  propria: boolean;
}

interface SessaoAdminContextValue {
  admin: AdminPublic | null;
  /** A senha gerada pendente de cópia, se houver. O modal mora no `AppRoutes`, acima das rotas protegidas. */
  senhaParaMostrar: SenhaParaMostrar | null;
  /**
   * Entrega uma senha gerada ao modal. Com `propria`, encerra a sessão local **na mesma atualização**: o token já
   * morreu no servidor, e qualquer requisição a mais derrubaria a tela antes de a senha aparecer.
   */
  mostrarSenha: (s: SenhaParaMostrar) => void;
  /** Esquece a senha (o modal fechou). */
  esquecerSenha: () => void;
  autenticado: boolean;
  /** Por que a última sessão terminou, quando terminou por 401 com a aba aberta. */
  motivoSaida: MotivoSaida | null;
  estabelecerSessao: (sessao: AdminSessao) => void;
  sair: () => void;
  limparMotivoSaida: () => void;
}

const SessaoAdminContext = createContext<SessaoAdminContextValue | null>(null);

export function SessaoAdminProvider({ children }: { children: ReactNode }) {
  const [admin, setAdmin] = useState<AdminPublic | null>(null);
  const [motivoSaida, setMotivoSaida] = useState<MotivoSaida | null>(null);
  const [senhaParaMostrar, setSenhaParaMostrar] = useState<SenhaParaMostrar | null>(null);

  /**
   * A **única** função que toca as duas moradas do token.
   *
   * São duas porque o interceptor do axios não é um componente e não lê `useState`, e o cliente
   * HTTP é criado uma vez no import. `definirToken` alimenta o holder de módulo; o `useState`
   * existe para o React re-renderizar. Uma escrita só, aqui.
   */
  const estabelecerSessao = useCallback((sessao: AdminSessao) => {
    definirToken(sessao.token);
    setAdmin(sessao.admin);
    setMotivoSaida(null);
  }, []);

  const encerrar = useCallback((motivo: MotivoSaida | null) => {
    definirToken(null);
    setAdmin(null);
    setMotivoSaida(motivo);
  }, []);

  const sair = useCallback(() => {
    setSenhaParaMostrar(null);
    encerrar(null);
  }, [encerrar]);

  const mostrarSenha = useCallback(
    (s: SenhaParaMostrar) => {
      setSenhaParaMostrar(s);
      if (s.propria) encerrar(null);
    },
    [encerrar]
  );
  const esquecerSenha = useCallback(() => setSenhaParaMostrar(null), []);
  const limparMotivoSaida = useCallback(() => setMotivoSaida(null), []);

  // O interceptor precisa de um jeito de avisar que a sessão morreu, e ele roda fora do React.
  useEffect(() => {
    registrarSaidaDeSessao((motivo) => encerrar(motivo));
    return () => registrarSaidaDeSessao(null);
  }, [encerrar]);

  /**
   * Com sessão aberta, fechar ou recarregar a aba pede confirmação ao navegador (core/0043, #57, D3).
   *
   * ⚠️ **Não é persistência, é aviso.** O token continua só em memória (D1 da 0008): confirmar a recarga
   * ainda desloga, e nada vai para storage nem cookie — o `guardas.gate.spec.ts` segue valendo. O navegador
   * mostra o texto genérico dele (o nosso é ignorado), e alguns navegadores móveis nem perguntam (R3).
   * Sem sessão não há o que perder, e o ouvinte sai junto com ela — **exceto** com uma senha gerada ainda na tela
   * (core/0044): recarregar a perderia para sempre.
   */
  useEffect(() => {
    if (!admin && !senhaParaMostrar) return;
    const avisar = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", avisar);
    return () => window.removeEventListener("beforeunload", avisar);
  }, [admin, senhaParaMostrar]);

  const value = useMemo(
    () => ({
      admin,
      autenticado: admin !== null,
      motivoSaida,
      senhaParaMostrar,
      mostrarSenha,
      esquecerSenha,
      estabelecerSessao,
      sair,
      limparMotivoSaida
    }),
    [admin, motivoSaida, senhaParaMostrar, mostrarSenha, esquecerSenha, estabelecerSessao, sair, limparMotivoSaida]
  );

  return <SessaoAdminContext.Provider value={value}>{children}</SessaoAdminContext.Provider>;
}

export function useSessaoAdmin(): SessaoAdminContextValue {
  const ctx = useContext(SessaoAdminContext);
  if (!ctx) {
    throw new Error("useSessaoAdmin deve ser usado dentro de <SessaoAdminProvider>.");
  }
  return ctx;
}

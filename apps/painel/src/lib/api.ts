import axios, { type InternalAxiosRequestConfig } from "axios";
import {
  CODIGO_SESSAO_DIVERGENTE,
  HEADER_REQUISICAO_PROPRIA,
  HEADER_SESSAO_ESPERADA
} from "@aurea/contracts";
import {
  epocaAtual,
  RespostaDeOutraSessao,
  sessaoDivergente,
  sessaoNaTela,
  sessaoTalvezEncerrada
} from "./sessao";
import { motivoDo401 } from "./sessao401";

declare module "axios" {
  interface InternalAxiosRequestConfig {
    /** Época da sessão em que a requisição saiu (core/0014, D5). */
    epocaSessao?: number;
  }
}

/** Rota da tela que explica o bloqueio de assinatura (0004). */
const ROTA_ASSINATURA = "/assinatura";

/** Rota da tela que explica a suspensão do estabelecimento (0008). */
const ROTA_SUSPENSO = "/suspenso";

/**
 * O `me` (core/0038). Constante porque o ramo do `401` abaixo o EXCLUI pela `config.url` — e o
 * `me()` de `lib/api/auth.ts` tem de usar esta mesma string (travado pelo G9b).
 */
export const ROTA_ME = "/auth/me";

/**
 * Cliente HTTP do painel. A sessão trafega por um cookie httpOnly emitido pela API
 * — `withCredentials` faz o navegador enviá-lo/recebê-lo. O JS não lê o token.
 */
export const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL ?? "http://localhost:3333",
  withCredentials: true,
  // core/0034 (#158): em TODA requisição. Força o preflight; sem ele, mutação com cookie é recusada (403).
  headers: { [HEADER_REQUISICAO_PROPRIA]: "1" }
});

/**
 * A resposta voltou numa sessão diferente da que a pediu? (core/0014, D5)
 *
 * Sem config não há como saber — é erro que nem chegou a sair (ex.: config inválida), e não
 * carrega resposta de ninguém; fica com o tratamento de sempre.
 */
export function respostaDeOutraSessao(
  config: Pick<InternalAxiosRequestConfig, "epocaSessao"> | undefined,
  epoca: number
): boolean {
  return config !== undefined && config.epocaSessao !== epoca;
}

/**
 * Carimbo da época. ⚠️ **Sempre sobrescreve** — nunca "só se vazio": uma config reaproveitada
 * (re-tentativa, reenvio manual) levaria o carimbo antigo e seria descartada à toa, ou, pior, um
 * carimbo posto à mão passaria pela guarda.
 *
 * E a **sessão esperada** (core/0018): o usuário da árvore montada na tela vai no header, e a api
 * recusa com `409` quando ele não é o dono do cookie. Mesma regra do carimbo — sempre sobrescreve,
 * e SEM usuário na tela o header é REMOVIDO (um posto à mão não sobrevive). Só esta instância manda
 * o header: o `userId` nunca vai a terceiros (o `fetch` da BrasilAPI não passa por aqui).
 */
api.interceptors.request.use((config) => {
  config.epocaSessao = epocaAtual();
  const id = sessaoNaTela();
  if (id) {
    config.headers.set(HEADER_SESSAO_ESPERADA, id);
  } else {
    config.headers.delete(HEADER_SESSAO_ESPERADA);
  }
  return config;
});

/**
 * Descarta a resposta de uma requisição que saiu em outra sessão — de sucesso E de erro (D5).
 *
 * É o que impede o `onSuccess` de uma mutação de A de gravar no cache de B, o redirecionamento
 * ao portal do Stripe de A, e um `402` tardio de A de desviar B para `/assinatura`.
 *
 * ⚠️ **Tem de ser registrado ANTES do interceptor de `402`/`404` abaixo** — o axios roda os de
 * resposta na ordem de registro, e é assim que aquele recebe um erro sem `response` e não desvia.
 * Travado por `sessao.gate.spec.ts` (G4) e por `api.sessao.spec.ts` (T11).
 *
 * A requisição NÃO é abortada: o salvamento de A acontece no servidor como A pediu; só a
 * sessão de B não vê a resposta.
 */
api.interceptors.response.use(
  (resposta) => {
    if (respostaDeOutraSessao(resposta.config, epocaAtual())) {
      return Promise.reject(new RespostaDeOutraSessao());
    }
    return resposta;
  },
  (erro) => {
    if (respostaDeOutraSessao(erro?.config, epocaAtual())) {
      return Promise.reject(new RespostaDeOutraSessao());
    }
    return Promise.reject(erro);
  }
);

/**
 * Assinatura vencida (0004): leva à tela que explica, em vez de deixar cada tela do painel
 * quebrar sozinha num toast genérico. Sem isto, o lojista veria as telas falharem uma a uma
 * sem nunca descobrir o motivo.
 *
 * Duas travas contra sequestro de navegação:
 * - só reage ao code `ENTITLEMENT_REQUIRED`, nunca a um 402 qualquer;
 * - não redireciona se já estamos na tela de assinatura — que, por ser a única rota fora do
 *   portão, nunca devolve esse código, mas a guarda torna o laço impossível por construção.
 *
 * O erro continua sendo rejeitado: quem chamou ainda trata (spinner, toast) normalmente.
 */
api.interceptors.response.use(
  (resposta) => resposta,
  (erro) => {
    const status = erro?.response?.status;
    const code = erro?.response?.data?.code;

    if (
      status === 402 &&
      code === "ENTITLEMENT_REQUIRED" &&
      window.location.pathname !== ROTA_ASSINATURA
    ) {
      window.location.assign(ROTA_ASSINATURA);
    }

    /**
     * Estabelecimento suspenso (0008), com as MESMAS duas travas do ramo acima.
     *
     * O `withTenant` recusa toda rota privada de um tenant não-ativo com `404
     * TENANT_NOT_FOUND`. Isso sempre existiu e nunca acontecia, porque nada em produção
     * escrevia `Tenant.status`; a 0008 entrega a alavanca que escreve. Sem este ramo, o lojista
     * suspenso veria as telas falhando uma a uma em toasts genéricos, sem descobrir o motivo —
     * exatamente o problema que a 0004 resolveu para a assinatura vencida.
     *
     * ⚠️ Reage **só** ao par `404` + `TENANT_NOT_FOUND`, nunca a um 404 qualquer: um recurso
     * que não existe (uma reserva apagada em outra aba) continua caindo no `mensagemErro` de
     * sempre. Sequestrar a navegação de todo 404 seria muito pior que o problema.
     */
    if (
      status === 404 &&
      code === "TENANT_NOT_FOUND" &&
      window.location.pathname !== ROTA_SUSPENSO
    ) {
      window.location.assign(ROTA_SUSPENSO);
    }

    /**
     * A sessão desta tela não é a do cookie (core/0018): outra aba entrou ou saiu por baixo. A api
     * já recusou — nada foi feito —, e aqui a aba revalida o `me` para se acertar (pela porta de
     * `sessao.ts`). Reage **só** ao par `409` + `SESSAO_DIVERGENTE`: a api tem outros `409`
     * (`EMAIL_IN_USE`, `ITEM_CONFLITA_NA_RESERVA`) que são da tela, não da sessão.
     *
     * Um `409` que volta já numa época nova nem chega aqui: o interceptor de época o converteu, e a
     * troca já está em curso.
     */
    if (status === 409 && code === CODIGO_SESSAO_DIVERGENTE) {
      void sessaoDivergente();
    }

    /**
     * Sessão encerrada numa rota qualquer (core/0038, #65): `401` com `UNAUTHENTICATED` ou
     * `SESSAO_REVOGADA`. Não derruba nada daqui — pede ao `me` que confirme (`sessao.ts`), porque a
     * requisição pode ter saído com um cookie que outra aba já trocou. Se o `me` também disser
     * `401`, a aba vai ao login com o motivo, pela troca de sempre.
     *
     * Três travas:
     * - **allowlist** (`motivoDo401`): o `INVALID_CREDENTIALS` do login e qualquer code futuro
     *   chegam a quem chamou, sem reconciliação;
     * - **nunca o próprio `me`**: o `me` em erro está `fetching`, a reconciliação agendaria mais
     *   um, que voltaria `401` e agendaria outro — laço. O `401` do `me` já é tratado em
     *   `buscarSessao`;
     * - **só com usuário na tela**: sem tela de ninguém, não há o que reconciliar.
     */
    if (
      motivoDo401(status, code) !== null &&
      erro?.config?.url !== ROTA_ME &&
      sessaoNaTela() !== null
    ) {
      void sessaoTalvezEncerrada();
    }

    return Promise.reject(erro);
  }
);

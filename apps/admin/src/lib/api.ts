import axios from "axios";
import { decidirPor401, type MotivoSaida } from "./sessao401.js";

/**
 * Cliente HTTP da área administrativa.
 *
 * ⚠️ **`withCredentials: false`, e é uma garantia, não um default.** A sessão do admin é um
 * **bearer guardado em memória** (decisão **D1** da 0008), nunca um cookie. O cookie do
 * assinante é gravado pela api e o navegador o anexa pelo **destino** da requisição — então um
 * app separado que usasse cookie **não** reduziria o raio de um XSS no painel. É a metade
 * *bearer* que fecha a fronteira, não a metade *app novo*.
 *
 * ⚠️ E o app **nunca** usa `credentials: "include"` em `fetch` nenhum. Desde a core/0022 a api
 * não dá credenciais a esta origem (`CORS_ORIGINS_ADMIN`, só em `/admin`) — mas uma requisição
 * simples ainda sairia com o cookie, e o `withCredentials: false` daqui é opção do cliente, não do
 * navegador. Ver a regra 2 do `CLAUDE.md`.
 */
export const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL ?? "http://localhost:3333",
  withCredentials: false
});

/**
 * O token vive **em memória de módulo**, e esta é a segunda morada dele.
 *
 * O interceptor não é um componente: não pode ler o `useState` do `SessaoAdminContext`. E o
 * contexto não pode ser a única morada, porque o cliente é criado uma vez, no import. Então são
 * duas moradas com **uma escrita só**: o contexto chama `definirToken` no mesmo lugar em que
 * faz `setSessao`.
 *
 * ⚠️ Isto continua sendo memória do documento. Um `let` de módulo morre no reload junto com o
 * bundle, não é alcançável de outra origem e não sobrevive a nada — que é exatamente a
 * promessa do D1. **Não** é `localStorage` com outro nome, e trocar por um seria desfazer a
 * decisão (`guardas.gate.spec.ts` quebra se alguém tentar).
 */
let tokenEmMemoria: string | null = null;

export function definirToken(token: string | null): void {
  tokenEmMemoria = token;
}

/**
 * O que o interceptor faz quando a sessão morre. O contexto registra a sua função aqui — de
 * novo porque o interceptor não é um componente.
 */
type AoEncerrarSessao = (motivo: MotivoSaida) => void;

let aoEncerrarSessao: AoEncerrarSessao | null = null;

export function registrarSaidaDeSessao(fn: AoEncerrarSessao | null): void {
  aoEncerrarSessao = fn;
}

api.interceptors.request.use((config) => {
  if (tokenEmMemoria) {
    config.headers.set("Authorization", `Bearer ${tokenEmMemoria}`);
  }
  return config;
});

/**
 * ⚠️ A decisão de encerrar **não mora aqui** — mora em `decidirPor401`, que é pura e testada.
 * O motivo está no docstring dela: `401` chega por quatro razões e só duas são "a sessão
 * morreu"; reagir ao status faria senha errada engolir a mensagem do próprio formulário.
 *
 * O erro **continua sendo rejeitado** em todos os casos: quem chamou trata normalmente
 * (spinner, toast, erro de campo). Este ramo só acrescenta o efeito colateral de limpar a
 * sessão quando ela de fato acabou.
 */
api.interceptors.response.use(
  (resposta) => resposta,
  (erro) => {
    const status = erro?.response?.status;
    const code = erro?.response?.data?.code;

    const decisao = decidirPor401(status, code);
    if (decisao.encerrarSessao && decisao.motivo) {
      aoEncerrarSessao?.(decisao.motivo);
    }

    return Promise.reject(erro);
  }
);

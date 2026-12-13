import { matchPath } from "react-router-dom";

/**
 * Para onde voltar depois do login (core/0042, #159).
 *
 * O link "Ver no painel" do aviso por e-mail (agendamento/0032) abre a reserva quando há sessão; sem ela, o `Protegida`
 * manda ao `/login` e, até a 0042, o dono caía na agenda de hoje. Agora o `Protegida` guarda o caminho no `state` do
 * roteador e o login volta a ele.
 *
 * 🔒 Isto NÃO pode virar redirecionamento aberto. Três camadas:
 * - o destino viaja no `state` (o `history.state` do navegador), nunca na URL — um link de terceiro não o escreve;
 * - só passa o que está nesta lista de destinos permitidos: um caminho interno (uma `/` só, sem barra invertida, sem esquema, sem
 *   controle, até 512 caracteres) cujo trecho de caminho, DECODIFICADO e em minúsculas — como o React Router casa as
 *   rotas —, é `/` ou começa por um dos prefixos privados;
 * - o `navigate` do roteador nunca sai da origem.
 *
 * Fica de fora de propósito a volta do OAuth do Stripe (`/recebimentos/vinculo`, core/0041): ela carrega um `code` e um
 * `state` de uso único e não deve ser reaberta — nem copiada para o `state` do `/login` (A2 do guard da 0042).
 */
const PREFIXOS_PRIVADOS = ["/agendamento/", "/assinatura", "/conta", "/recebimentos"] as const;
const DESTINOS_PROIBIDOS = ["/recebimentos/vinculo"] as const;
const TAMANHO_MAXIMO = 512;
const INICIO = "/";

/** Tem controle C0 (`< 0x20`) ou o DEL (`0x7F`)? Por código, sem regex de controle (e sem caractere literal no fonte). */
function temControle(texto: string): boolean {
  for (let i = 0; i < texto.length; i += 1) {
    const c = texto.charCodeAt(i);
    if (c < 0x20 || c === 0x7f) return true;
  }
  return false;
}

/** `/conta` casa `/conta` e `/conta/...`, não `/contabil`; um prefixo que já termina em `/` exige subcaminho. */
function casaPrefixo(caminho: string, prefixo: string): boolean {
  if (prefixo.endsWith("/")) return caminho.startsWith(prefixo) && caminho.length > prefixo.length;
  return caminho === prefixo || caminho.startsWith(`${prefixo}/`);
}

/** O destino, se for permitido; senão a tela inicial (`/`). */
export function destinoSeguro(valor: unknown): string {
  if (typeof valor !== "string" || valor.length === 0 || valor.length > TAMANHO_MAXIMO) return INICIO;
  if (!valor.startsWith("/") || valor.startsWith("//") || valor.includes("\\") || temControle(valor)) {
    return INICIO;
  }
  const fim = valor.search(/[?#]/);
  const cru = fim === -1 ? valor : valor.slice(0, fim);
  let caminho: string;
  try {
    caminho = decodeURIComponent(cru).toLowerCase();
  } catch {
    return INICIO;
  }
  // Decodificado, o caminho ainda tem de ser interno: `/%2F%2Fevil.com` vira `//evil.com`.
  if (caminho.startsWith("//") || caminho.includes("\\") || caminho.includes(":") || temControle(caminho)) {
    return INICIO;
  }
  if (DESTINOS_PROIBIDOS.some((path) => matchPath({ path, caseSensitive: false, end: false }, caminho))) {
    return INICIO;
  }
  if (caminho === INICIO || PREFIXOS_PRIVADOS.some((p) => casaPrefixo(caminho, p))) return valor;
  return INICIO;
}

/** O `state` que o `Protegida` passa ao `/login`: só com um destino que a volta vai aceitar (nada de `code` copiado). */
export function estadoDoLogin(pathname: string, search: string): { destino: string } | undefined {
  const alvo = `${pathname}${search}`;
  return destinoSeguro(alvo) === alvo && alvo !== INICIO ? { destino: alvo } : undefined;
}

/** O destino guardado no `state` da navegação (`location.state`), já validado. */
export function destinoDoEstado(estado: unknown): string {
  const destino = (estado as { destino?: unknown } | null | undefined)?.destino;
  return destinoSeguro(destino);
}

import { CODIGO_SENHA_CADASTRO_INCORRETA } from "@aurea/contracts";

/**
 * Para onde vai o erro devolvido por `POST /onboarding/confirmar` (core/0027).
 *
 * - `"campo"` — a senha digitada não é a do cadastro: o link continua valendo, a pessoa tenta de novo (ou descarta);
 * - `"tela"` — não adianta tentar de novo neste link: inválido/vencido/já usado, nome que não é mais aceito, e-mail
 *   que já virou conta, teto de senhas erradas, contrato velho (deploy fora de ordem). A tela de "não deu" oferece o
 *   descarte (quando ainda faz sentido) e o cadastro de novo;
 * - `"toast"` — falha passageira (rede, servidor fora): o formulário fica, e a pessoa tenta de novo.
 *
 * Função pura porque o painel não tem teste de componente — a decisão sai da `ConfirmarCadastroPage`.
 */
export type DestinoDoErro = "campo" | "tela" | "toast";

export function destinoDoErroConfirmacao(codigo: string | undefined, status: number | undefined): DestinoDoErro {
  if (codigo === CODIGO_SENHA_CADASTRO_INCORRETA) return "campo";
  if (
    codigo === "TOKEN_INVALIDO" ||
    codigo === "NOME_INVALIDO" ||
    codigo === "EMAIL_IN_USE" ||
    codigo === "RATE_LIMITED" ||
    codigo === "VALIDATION_ERROR"
  ) {
    return "tela";
  }
  // Sem resposta (offline, túnel caído) ou 5xx: passageiro.
  if (status === undefined || status >= 500) return "toast";
  return "tela";
}

/**
 * Ainda dá para descartar o cadastro por este link? Só se o link era válido — o teto de senhas erradas não o invalida
 * (o descarte não compara senha), mas um link inválido ou já usado não descarta nada.
 */
export function descartePossivel(codigo: string | undefined): boolean {
  return codigo === "RATE_LIMITED" || codigo === "NOME_INVALIDO";
}

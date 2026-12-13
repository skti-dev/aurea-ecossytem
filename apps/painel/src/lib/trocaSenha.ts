import {
  CODIGO_SENHA_ATUAL_INCORRETA,
  CODIGO_SENHA_IGUAL_A_ATUAL
} from "@aurea/contracts";

/** Campos do formulário da troca de senha que podem receber o erro da api. */
export type CampoTrocaSenha = "senhaAtual" | "senha";

/**
 * Em que campo mostrar o erro devolvido por `POST /auth/senha/trocar` (core/0021).
 *
 * `undefined` = não é erro de campo (limite de tentativas, sessão, rede…): só o toast.
 * Função pura porque o painel não tem teste de componente — a decisão sai do `CardSenha`.
 */
export function campoDoErroTrocaSenha(codigo: string | undefined): CampoTrocaSenha | undefined {
  switch (codigo) {
    case CODIGO_SENHA_ATUAL_INCORRETA:
      return "senhaAtual";
    case CODIGO_SENHA_IGUAL_A_ATUAL:
    case "SENHA_FRACA":
      return "senha";
    default:
      return undefined;
  }
}

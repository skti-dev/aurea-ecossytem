import { TokenOpaco } from "@aurea/contracts";

/**
 * O token do self-service tem o formato exato do gerador da api? (0021)
 *
 * É o `TokenOpaco` do contrato: 32 caracteres base64url. A página da reserva só busca com um token
 * assim, e mostra "reserva não encontrada" para o resto, sem gastar requisição. A api recusa do
 * mesmo jeito na borda; aqui é a primeira linha.
 */
export function tokenReservaValido(token: string): boolean {
  return TokenOpaco.safeParse(token).success;
}

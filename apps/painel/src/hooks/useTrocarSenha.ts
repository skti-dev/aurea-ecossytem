import { useMutation } from "@tanstack/react-query";
import { trocarSenha } from "../lib/api/senha";

/**
 * Troca de senha logado (core/0021). Sem `onSuccess` de cache, de propósito: o usuário continua o
 * mesmo e nenhum dado na tela muda. A sessão foi reemitida pelo cookie, que o JS nem lê.
 */
export function useTrocarSenha() {
  return useMutation({ mutationFn: trocarSenha });
}

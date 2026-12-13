import { AppError } from "../../../shared/errors/AppError";

/**
 * Mensagem ÚNICA para link de confirmação inválido, vencido ou já usado (0006).
 *
 * INVARIANTE 3: distinguir os três contaria a quem sonda se um token existiu, se acabou de ser gasto ou se venceu.
 * Não há ganho de usabilidade em separá-los — em todos os casos a ação é a mesma: pedir outro link.
 *
 * Mora em arquivo próprio desde a core/0027 porque DUAS rotas anônimas a usam — `/onboarding/confirmar` e
 * `/onboarding/descartar` — e quem tem um token inválido não pode distinguir uma da outra pela resposta.
 */
export const TOKEN_INVALIDO = "Link inválido ou expirado. Peça um novo e-mail de confirmação.";

export function tokenInvalido(): AppError {
  return new AppError(TOKEN_INVALIDO, 400, "TOKEN_INVALIDO");
}

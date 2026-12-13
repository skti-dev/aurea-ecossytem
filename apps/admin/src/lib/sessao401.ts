/**
 * A decisão de "esta resposta encerra a sessão?" — como função pura, testável.
 *
 * ## Por que não é um `if` dentro do interceptor
 *
 * Porque a resposta é **contra-intuitiva** e precisa de teste. A área administrativa devolve
 * `401` por **quatro** motivos diferentes, e só dois deles significam "a sessão morreu":
 *
 * | code | HTTP | o que aconteceu |
 * |---|---|---|
 * | `INVALID_CREDENTIALS` | 401 | senha errada no passo 1 |
 * | `DESAFIO_INVALIDO`    | 401 | o desafio de 5 min expirou |
 * | `CODIGO_INVALIDO`     | 401 | código do TOTP errado |
 * | `UNAUTHENTICATED`     | 401 | **a sessão morreu** (8h, token inválido, admin desativado) |
 * | `SESSAO_REVOGADA`     | 401 | **a sessão morreu** (senha trocada pelo CLI) |
 *
 * ⚠️ **A tarefa `x-4` da 0008 mandava reagir ao _status_ 401**, e isso está errado: com essa
 * regra, digitar a senha errada limparia uma sessão que nem existe e re-renderizaria o login,
 * **engolindo a mensagem "Credenciais inválidas"**. O formulário piscaria sem dizer nada.
 *
 * ## Allowlist, nunca denylist
 *
 * A regra é "**estes dois** encerram", e não "todos menos estes". É a mesma escolha do
 * `RedefinirSenhaService` da 0008 (achado **CR2**), pelo mesmo motivo: hoje as duas formas se
 * comportam igual, e é justamente isso que tornaria a troca invisível. Um código de `401` que a
 * api invente no futuro **não pode** derrubar a sessão em silêncio — ele chega a quem chamou,
 * como qualquer outro erro.
 */

/** Os únicos dois códigos que significam "a sessão acabou". Ver o docstring. */
export const CODIGOS_SESSAO_MORTA = ["UNAUTHENTICATED", "SESSAO_REVOGADA"] as const;

/** Por que a pessoa foi devolvida ao login — vira uma linha na tela. */
export type MotivoSaida = "expirada" | "revogada";

export interface DecisaoSessao {
  encerrarSessao: boolean;
  motivo?: MotivoSaida;
}

const NAO_ENCERRA: DecisaoSessao = { encerrarSessao: false };

/**
 * @param status  o HTTP da resposta
 * @param code    o `AppError.code`. ⚠️ **`undefined` é caso real, não defensividade**: o `500`
 *                genérico do `errorHandler` da api não tem o campo. Sem sessão não há o que
 *                encerrar, e um erro do servidor não é motivo para deslogar ninguém.
 */
export function decidirPor401(status: number, code: string | undefined): DecisaoSessao {
  if (status !== 401 || code === undefined) {
    return NAO_ENCERRA;
  }

  if (code === "SESSAO_REVOGADA") {
    return { encerrarSessao: true, motivo: "revogada" };
  }

  if (code === "UNAUTHENTICATED") {
    return { encerrarSessao: true, motivo: "expirada" };
  }

  return NAO_ENCERRA;
}

/** O texto que a tela de login mostra quando foi devolvida por um dos dois motivos. */
export const TEXTO_MOTIVO_SAIDA: Record<MotivoSaida, string> = {
  expirada: "Sua sessão expirou. Entre de novo.",
  revogada: "Sua sessão foi encerrada. Entre de novo."
};

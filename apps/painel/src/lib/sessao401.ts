/**
 * "Este `401` é sessão encerrada? Por quê?" — a decisão do painel, como função pura (core/0038, #65).
 *
 * ## O que a api devolve ao painel com `401`
 *
 * | code | de onde | o que aconteceu |
 * |---|---|---|
 * | `UNAUTHENTICATED`     | `ensureAuthenticated`, `ensurePapel` | sem cookie, token inválido/vencido, usuário apagado |
 * | `SESSAO_REVOGADA`     | `ensureAuthenticated` | a senha foi trocada (0007, 0021) depois de o cookie nascer |
 * | `INVALID_CREDENTIALS` | `POST /auth/login`    | senha errada — **não** é sessão nenhuma |
 *
 * ## Allowlist, nunca denylist
 *
 * O mesmo motivo de `apps/admin/src/lib/sessao401.ts`: um code de `401` que a api invente no futuro
 * não pode derrubar nem explicar sessão em silêncio — chega a quem chamou, como qualquer erro.
 * ⚠️ A lista de lá tem razões locais (`DESAFIO_INVALIDO`, `CODIGO_INVALIDO`) que não existem aqui.
 *
 * ## O que o painel faz com a resposta
 *
 * Nada direto. O `api.ts` usa a decisão para **pedir ao `me`** que confirme (o cookie é do
 * navegador e pode ter mudado depois que a requisição saiu), e o motivo exibido no login vem do
 * `401` do **próprio `me`** (`buscarSessao`, em `sessao.ts`).
 *
 * Sem imports de propósito: `erros.ts` e `api.ts` o usam sem criar ciclo com `sessao.ts`.
 */

/** Os únicos dois codes que significam "a sessão acabou". */
export const CODIGOS_SESSAO_ENCERRADA = ["UNAUTHENTICATED", "SESSAO_REVOGADA"] as const;

/** Por que a pessoa foi devolvida ao login — vira o aviso acima do formulário. */
export type MotivoSaida = "expirada" | "revogada";

/**
 * @param status o HTTP da resposta; `undefined` quando a resposta nem chegou (rede).
 * @param code   o `AppError.code`; `undefined` no `500` genérico da api.
 * @returns o motivo, ou `null` quando o erro não é sessão encerrada.
 */
export function motivoDo401(
  status: number | undefined,
  code: string | undefined
): MotivoSaida | null {
  if (status !== 401) return null;
  if (code === "SESSAO_REVOGADA") return "revogada";
  if (code === "UNAUTHENTICATED") return "expirada";
  return null;
}

/** Textos leigos (decisão do Augusto, D-P1 da core/0038). Também viram o toast da ação que falhou. */
export const TEXTO_MOTIVO_SAIDA: Record<MotivoSaida, string> = {
  revogada: "Sua senha foi alterada em outro aparelho. Entre de novo com a senha nova.",
  expirada: "Sua sessão expirou. Entre de novo."
};

/**
 * O `POST /auth/logout` não chegou ou falhou (D-P2): a pessoa continua logada de verdade — o
 * cookie `httpOnly` só o servidor apaga —, e a tela diz isso em vez de fingir que saiu (#75).
 */
export const MENSAGEM_SAIR_FALHOU =
  "Não foi possível sair agora. Confira sua conexão e toque em Sair de novo.";

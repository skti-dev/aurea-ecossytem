import { motivoDo401, TEXTO_MOTIVO_SAIDA } from "./sessao401";

/**
 * Extrai uma mensagem amigável de um erro (axios/AppError) para exibir no toast.
 *
 * A sessão encerrada (core/0038, CA7) ganha o texto leigo do login, e não o cru do servidor
 * ("Token inválido ou expirado."): a mesma explicação que a pessoa vai ler no `/login`.
 */
export function mensagemErro(e: unknown, padrao = "Não foi possível concluir."): string {
  const motivo = motivoDo401(statusErro(e), codigoErro(e));
  if (motivo) return TEXTO_MOTIVO_SAIDA[motivo];
  const anyE = e as { response?: { data?: { message?: string } }; message?: string };
  return anyE?.response?.data?.message ?? anyE?.message ?? padrao;
}

/**
 * Código do erro da API (`AppError.code`), quando existe — para a tela poder reagir a um erro
 * específico em vez de só mostrar o texto. Ex.: `AGENDAMENTO_AFETADO` abre o fluxo de conflitos
 * do expediente (0017) em vez de virar um toast sem saída.
 */
export function codigoErro(e: unknown): string | undefined {
  return (e as { response?: { data?: { code?: string } } })?.response?.data?.code;
}

/**
 * Status HTTP da resposta que falhou, quando existe.
 *
 * ⚠️ **`undefined` não é caso de borda — é informação.** Significa que **não houve resposta**:
 * offline, DNS fora, túnel caído, a api no chão. Um erro assim não tem status **nem `code`**, e
 * quem consome precisa saber diferenciar "o servidor disse não" de "a resposta nem chegou".
 * É essa distinção que o `retry.ts` usa para decidir se re-tentar faz sentido.
 */
export function statusErro(e: unknown): number | undefined {
  return (e as { response?: { status?: number } })?.response?.status;
}

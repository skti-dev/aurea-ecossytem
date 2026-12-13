/** Extrai uma mensagem amigável de um erro (axios/AppError) para exibir no toast. */
export function mensagemErro(e: unknown, padrao = "Não foi possível concluir."): string {
  const anyE = e as { response?: { data?: { message?: string } }; message?: string };
  return anyE?.response?.data?.message ?? anyE?.message ?? padrao;
}

/**
 * Código do erro da API (`AppError.code`), quando existe.
 *
 * ⚠️ **Na área administrativa, reagir ao `code` é regra, não refinamento.** A superfície tem
 * dois `429` diferentes — `ADMIN_BLOQUEADO` (a conta bloqueou por 15 minutos após 5 códigos
 * errados) e `RATE_LIMITED` (a cota de 5 tentativas por IP a cada 15 minutos) — e eles só se
 * distinguem por aqui. Mapear por status manda "esta conta foi bloqueada" para quem só estourou
 * a cota do IP.
 *
 * ⚠️ Devolve `undefined` de verdade: o `500` genérico do `errorHandler` da api não tem o campo.
 */
export function codigoErro(e: unknown): string | undefined {
  return (e as { response?: { data?: { code?: string } } })?.response?.data?.code;
}

/** HTTP da resposta, quando houve resposta (erro de rede não tem). */
export function statusErro(e: unknown): number | undefined {
  return (e as { response?: { status?: number } })?.response?.status;
}

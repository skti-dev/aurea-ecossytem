/**
 * Idempotência no Stripe — o que a core/0020 aprendeu no teste funcional, extraído para ser usado por
 * todo criador de objeto no Stripe (conta de recebimento, sessão de pagamento, reembolso — agendamento/0029).
 *
 * ⚠️ O Stripe guarda por 24 h a resposta de uma chave de idempotência — INCLUSIVE quando é erro (header
 * `idempotent-replayed: true`). Uma chave fixa por entidade repetiria para sempre um erro antigo (ex.: o
 * "signed up for Connect" da 0020, gravado antes de o Connect estar ativo).
 *
 * Tentar de novo com chave nova é SEGURO exatamente neste caso: um erro repetido do cache prova que a
 * primeira tentativa FALHOU, então nada nasceu com a chave antiga. Uma tentativa só.
 *
 * ⚠️ Isto NÃO cobre a resposta de SUCESSO que carrega um objeto falho (ex.: um reembolso `failed`): ela
 * também é repetida pelo cache, mas não é erro. Quem precisa tentar de novo depois de um objeto falho
 * muda a chave por conta própria (a 0029 põe a tentativa na chave do reembolso).
 */

/** O erro veio do CACHE de idempotência (resposta guardada de uma tentativa anterior)? */
export function erroRepetidoDoCache(erro: unknown): boolean {
  const headers = (erro as { headers?: Record<string, unknown> } | null)?.headers;
  return String(headers?.["idempotent-replayed"] ?? "") === "true";
}

/**
 * Chama `criar(chave)`; se o Stripe devolver um erro repetido do cache, chama UMA vez de novo com uma
 * chave nova (`<chave>:r<agora>`). Qualquer outro erro propaga como veio.
 */
export async function comChaveDeIdempotencia<T>(
  chave: string,
  criar: (idempotencyKey: string) => Promise<T>,
  contexto: string,
  agora: () => number = Date.now
): Promise<T> {
  try {
    return await criar(chave);
  } catch (erro) {
    if (!erroRepetidoDoCache(erro)) {
      throw erro;
    }
    console.warn(
      `[stripe] erro antigo repetido pelo cache de idempotência (${contexto}); tentando com chave nova.`
    );
    return criar(`${chave}:r${agora()}`);
  }
}

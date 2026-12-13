/**
 * O AMBIENTE do Stripe (agendamento/0029; movido para cá na core/0041, que também precisa decidir pelo modo da chave e
 * o núcleo não importa o módulo).
 *
 * "Produção" = qualquer chave que NÃO comece com `sk_test_`/`rk_test_` — inclui a chave restrita `rk_live_`, que a casa
 * já usa (P15 da 0020). Sem chave, não há Stripe de qualquer forma.
 */
export function chaveDeProducao(chave: string | undefined): boolean {
  if (!chave) return false;
  return !/^(sk|rk)_test_/.test(chave);
}

const HOSTS_LOCAIS = new Set(["localhost", "127.0.0.1", "[::1]", "0.0.0.0"]);

/** `https` com host que não é local. Em produção, um retorno do Stripe nunca pode apontar para localhost. */
export function urlPublicaHttps(url: string): boolean {
  const m = /^https:\/\/([^/:?#[\]]+|\[[^\]]+\])(?::\d+)?(?:[/?#]|$)/i.exec(url);
  if (!m) return false;
  return !HOSTS_LOCAIS.has(m[1]!.toLowerCase());
}

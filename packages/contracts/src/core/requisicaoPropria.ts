/**
 * O header que toda requisição do painel e do agendar manda (core/0034, #158).
 *
 * CSRF de requisição simples: o CORS (core/0022) só decide quem LÊ a resposta e quem passa no
 * preflight. Um `<form>` ou um `fetch` sem header próprio — `text/plain`, `multipart/form-data` ou sem
 * corpo — não tem preflight, e de qualquer página do mesmo site sai com o cookie do lojista ou do
 * consumidor. Um header fora da lista "safelisted" do Fetch obriga o preflight, que o CORS por origem
 * recusa para quem não está em `CORS_ORIGINS`. Por isso a api recusa toda mutação COM cookie que não o
 * traga (`exigeCabecalhoProprio`). A defesa é o preflight, não o valor: o cliente manda `"1"`.
 *
 * Mora no contrato pelo mesmo motivo do `HEADER_SESSAO_ESPERADA`: um nome escrito diferente nos dois
 * lados quebraria toda mutação do cliente — e um cliente de navegador novo precisa usá-lo (R-5).
 */
export const HEADER_REQUISICAO_PROPRIA = "x-aurea-cliente";

/** `code` do `403` quando uma mutação com cookie chega sem o header. */
export const CODIGO_REQUISICAO_SEM_CABECALHO = "REQUISICAO_SEM_CABECALHO";

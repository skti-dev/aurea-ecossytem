/**
 * A sessão em que a aba do painel acredita (core/0018).
 *
 * O cookie de sessão é do NAVEGADOR e muda por baixo de uma aba quando outra entra ou sai. Nenhum
 * mecanismo do cliente fecha a janela entre o cookie mudar e a aba saber (R4–R6 da core/0017):
 * uma mutação decidida olhando a tela de A sairia com o cookie de B e gravaria no tenant de B. Por
 * isso a aba DECLARA, em toda requisição, o `id` do usuário que a tela mostra, e a api recusa com
 * `409` quando ele diverge da sessão do cookie.
 *
 * ⚠️ O header é uma AFIRMAÇÃO, não credencial: ele só consegue fazer a api recusar, nunca escolhe
 * usuário nem tenant. Sem ele, a api segue como sempre (abas antigas, integrações por bearer).
 *
 * Moram no contrato para api e painel não escreverem o nome de formas diferentes — uma
 * divergência seria SILENCIOSA: a api nunca veria o header e aceitaria tudo.
 */
export const HEADER_SESSAO_ESPERADA = "x-aurea-sessao";

/** `code` do `409` quando o header diverge da sessão do cookie. */
export const CODIGO_SESSAO_DIVERGENTE = "SESSAO_DIVERGENTE";

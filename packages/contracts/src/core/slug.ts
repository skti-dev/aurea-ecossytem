/**
 * Geração de slug do estabelecimento (núcleo Aurea).
 *
 * `gerarSlug` é **pura e determinística** — é compartilhada entre o painel (preview
 * ao vivo do link público enquanto o dono digita o nome) e a API (base do slug).
 * A **unicidade** e o tratamento de **reservados** NÃO acontecem aqui: são
 * responsabilidade do servidor (dono do `@unique` no banco), que aplica sufixo
 * numérico (`-2`, `-3`, …) e evita a lista de `RESERVADOS`.
 */

/** Slug usado quando o nome não sobra nada aproveitável (ex.: só emojis/pontuação). */
export const SLUG_FALLBACK = "estabelecimento";

/**
 * Slugs que colidem com rotas/palavras do sistema e portanto não podem virar o
 * link público de um tenant. A resolução (bloquear/sufixar) é do servidor; a lista
 * mora aqui para o front e a API compartilharem a mesma fonte.
 */
export const RESERVADOS: readonly string[] = [
  "onboarding",
  "api",
  "public",
  "admin",
  "painel",
  "agendar"
];

/**
 * Converte o nome do estabelecimento num slug seguro para URL.
 *
 * Regras (nesta ordem): remove acentos (`ç`→`c`, `á`→`a`, …) via NFD; caixa baixa;
 * espaços e `_` viram `-`; descarta tudo que não for `[a-z0-9-]`; colapsa hifens
 * repetidos; remove `-` das pontas. Se não sobrar nada, usa `SLUG_FALLBACK`.
 */
export function gerarSlug(nome: string): string {
  const base = (nome ?? "")
    .normalize("NFD") // separa cada letra do seu diacrítico
    .replace(/[\u0300-\u036f]/g, "") // remove os diacríticos (acentos, cedilha)
    .toLowerCase()
    .replace(/[\s_]+/g, "-") // espaços e underscores → hífen
    .replace(/[^a-z0-9-]/g, "") // descarta o que não for permitido
    .replace(/-{2,}/g, "-") // colapsa "--" repetidos
    .replace(/^-+|-+$/g, ""); // trim de hífens nas pontas

  return base || SLUG_FALLBACK;
}

/** `true` se o slug colide com um nome reservado do sistema (checagem exata). */
export function ehReservado(slug: string): boolean {
  return RESERVADOS.includes(slug);
}

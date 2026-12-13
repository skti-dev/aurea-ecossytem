/**
 * Iniciais de um nome (core/0048): a primeira letra das duas primeiras palavras, em maiúsculas, com acento preservado.
 * Usadas no quadrado do cabeçalho (sem logo) e no círculo de cada cliente. Nome vazio ⇒ `""` (quem chama decide o que
 * mostrar). Palavras curtas de ligação ("de", "da", "do", "das", "dos", "e") não contam, para "Studio de Beleza"
 * virar "SB" e não "SD".
 */
const LIGACOES = new Set(["de", "da", "do", "das", "dos", "e"]);

export function iniciaisDe(nome: string | null | undefined): string {
  const palavras = (nome ?? "")
    .trim()
    .split(/\s+/)
    .filter((p) => p.length > 0);
  const fortes = palavras.filter((p) => !LIGACOES.has(p.toLocaleLowerCase("pt-BR")));
  const usadas = (fortes.length > 0 ? fortes : palavras).slice(0, 2);
  return usadas.map((p) => Array.from(p)[0]!.toLocaleUpperCase("pt-BR")).join("");
}

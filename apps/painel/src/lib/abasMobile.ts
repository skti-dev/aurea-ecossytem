/**
 * Barra inferior do celular (agendamento/0031, #150). Com o acesso liberado são 9 abas (8 até a 0042), e 9
 * colunas iguais espremiam os rótulos. Até `max` cabem todas; acima disso ficam `max - 1` fixas e
 * o resto vai para o "Mais", que é a última coluna.
 *
 * Genéricas em `{ to }` de propósito: a lógica não conhece ícone nem componente (e a spec roda em
 * node). A ORDEM decide quem fica fixo — a do `AppLayout` põe as do módulo primeiro.
 */
export function dividirAbasMobile<T extends { to: string }>(
  abas: readonly T[],
  max = 5
): { fixas: T[]; mais: T[] } {
  if (abas.length <= max) return { fixas: [...abas], mais: [] };
  return { fixas: abas.slice(0, max - 1), mais: abas.slice(max - 1) };
}

/**
 * Alguma das abas está ativa? A mesma regra do `NavLink` sem `end`: o caminho é o `to` ou começa
 * com `to + "/"`. (O `NavLink` ignora maiúsculas; as rotas do painel são todas minúsculas e
 * planas, então as duas regras não divergem.) Acende o "Mais" quando a tela atual está nele.
 */
export function algumaAtiva(pathname: string, abas: readonly { to: string }[]): boolean {
  return abas.some((a) => pathname === a.to || pathname.startsWith(`${a.to}/`));
}

/**
 * Em que coluna da barra de baixo está a tela atual (core/0048, a pílula que desliza)? A mesma regra do `algumaAtiva`:
 * a aba fixa que casa por prefixo; senão o "Mais" (a última coluna), se a tela está nele; senão `null` (Conta,
 * Pagamentos no celular — telas sem aba na barra).
 */
export function colunaAtiva(
  pathname: string,
  fixas: readonly { to: string }[],
  mais: readonly { to: string }[]
): number | null {
  const i = fixas.findIndex((a) => algumaAtiva(pathname, [a]));
  if (i !== -1) return i;
  if (mais.length > 0 && algumaAtiva(pathname, mais)) return fixas.length;
  return null;
}

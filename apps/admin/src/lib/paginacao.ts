import { MAX_PAGINA_ADMIN } from "@aurea/contracts";

/**
 * Última página que a tela pode oferecer (core/0043, #128).
 *
 * `ceil(total / porPagina)` sozinho não conhece o teto da api: com mais de `MAX_PAGINA_ADMIN × porPagina`
 * linhas, o "Próxima" passaria do teto e a api responderia `400` (`PaginacaoQuery`, 0019). O teto vem do
 * contrato — não redeclarar aqui.
 */
export function ultimaPagina(total: number, porPagina: number): number {
  return Math.max(1, Math.min(Math.ceil(total / porPagina), MAX_PAGINA_ADMIN));
}

/** Há linhas além do que a última página alcança? A tela pede para filtrar. */
export function passouDoTeto(total: number, porPagina: number): boolean {
  return Math.ceil(total / porPagina) > MAX_PAGINA_ADMIN;
}

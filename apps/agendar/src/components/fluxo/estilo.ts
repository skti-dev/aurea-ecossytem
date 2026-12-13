/**
 * Estilos compartilhados das telas do agendar (core/0047). Uma fonte só para o cartão que antes estava copiado em
 * quatro páginas. Os cantos seguem a FORMA do estabelecimento (`rounded-forma-*`, vars do `TemaTenant`).
 */

/** Card branco: o texto sempre fica sobre superfície sólida (o padrão só respira nas margens). */
export const CARTAO = "rounded-forma-lg border border-gray-200/70 bg-white p-4 shadow-sm";

/**
 * Cartão que é um alvo de toque inteiro (serviço, profissional): no mínimo 56 px, encolhe 3% ao toque (só com
 * movimento liberado) e a borda acende no hover.
 */
export const CARTAO_TOCAVEL =
  "flex min-h-14 w-full items-center gap-3 rounded-forma-lg border border-gray-200 bg-white p-3.5 text-left transition duration-instante ease-saida hover:border-primaria-300 motion-safe:active:scale-[0.97]";

/** Campo de formulário do agendar: 48 px, halo na cor do estabelecimento no foco. */
export const CAMPO =
  "h-12 rounded-forma-sm border border-gray-300 bg-white px-3.5 text-[15px] text-gray-900 transition duration-rapida ease-saida focus:border-primaria-500 focus:outline-none focus:ring-4 focus:ring-primaria-100";

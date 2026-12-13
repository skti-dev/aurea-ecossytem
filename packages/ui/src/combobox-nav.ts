/**
 * O miolo do `Combobox`, **puro**: sem DOM, sem React, sem estado.
 *
 * Existe separado pelo mesmo motivo que a `AlvoTravavel` do `scroll-lock.ts` existe — decisão
 * enterrada dentro de árvore React não dá para exercitar sem montar componente. Aqui a navegação
 * e o filtro são funções, e `combobox-nav.spec.ts` as exercita em ambiente `node`. (spec core/0012)
 */

/** Uma opção da lista. O consumidor formata; o componente só apresenta. */
export interface OpcaoCombobox {
  /** Valor estável — é o que volta em `onSelecionar`. NUNCA derivar do rótulo. */
  chave: string;
  /** Rótulo já formatado pelo consumidor (PT-BR mora no app). */
  rotulo: string;
  /**
   * Texto extra contra o qual o filtro casa. Sem isto, filtra pelo `rotulo`.
   * ⚠️ Use quando o rótulo carrega **estado** e não só nome: em Disponibilidade o rótulo é
   * `"Ana (segue o geral)"`, e sem `busca: "Ana"` digitar "geral" traria todo mundo que segue o
   * geral junto com o item "Geral do estabelecimento".
   */
  busca?: string;
  /** Texto secundário, alinhado à direita (ex.: o "GMT-3" do fuso). */
  detalhe?: string;
  /**
   * Rótulo curto para o **gatilho**, quando o da lista não cabe lá. Sem isto, o gatilho usa o
   * `rotulo`.
   * ⚠️ Existe por um caso concreto: no `TelefoneInput` do `agendar` a opção precisa mostrar o nome
   * do país (é o ganho — hoje a lista só tem bandeira e DDI, e achar Portugal exige reconhecer a
   * bandeira), mas o gatilho divide uma linha de 360px com o campo do número.
   */
  rotuloCurto?: string;
}

/**
 * Remove acento e caixa para o filtro. `̀-ͯ` é a faixa de diacríticos combinantes que a
 * decomposição NFD separa das letras.
 */
export const semAcento = (s: string): string =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();

/** Filtra pelas opções cujo texto de busca contém o termo. Termo vazio devolve tudo. */
export function filtrarOpcoes(
  opcoes: OpcaoCombobox[],
  busca: string
): OpcaoCombobox[] {
  const termo = semAcento(busca.trim());
  if (!termo) return opcoes;
  return opcoes.filter((o) => semAcento(o.busca ?? o.rotulo).includes(termo));
}

/**
 * Próximo índice ativo a partir de uma tecla. Dá a volta nas duas pontas.
 *
 * 🔴 É a função cuja AUSÊNCIA fazia o `FusoSelect` escolher sempre `filtrados[0]` no `Enter`:
 * sem índice ativo não há opção ativa, e sem opção ativa não há o que o `aria-activedescendant`
 * aponte. Devolve `atual` para qualquer tecla que não navegue.
 */
export function proximoIndice(
  atual: number,
  total: number,
  tecla: string
): number {
  if (total <= 0) return -1;
  switch (tecla) {
    case "ArrowDown":
      return atual >= total - 1 ? 0 : atual + 1;
    case "ArrowUp":
      return atual <= 0 ? total - 1 : atual - 1;
    case "Home":
      return 0;
    case "End":
      return total - 1;
    default:
      return atual;
  }
}

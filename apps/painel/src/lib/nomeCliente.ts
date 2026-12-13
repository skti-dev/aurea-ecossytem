import { limparTextoExibivel } from "@aurea/contracts";

/**
 * O nome do cliente como o painel o EXIBE (core/0042, #86).
 *
 * A escrita recusa bidi, controles e invisíveis desde a agendamento/0020 (`nomeExibivel`), mas a leitura é tolerante de
 * propósito: um nome gravado antes dela ainda pode ter um `U+202E`, que inverte o texto na tela e na mensagem de
 * WhatsApp. Aqui ele sai limpo (`limparTextoExibivel`, a mesma limpeza dos e-mails da 0032). O dado gravado não muda
 * (D2 da 0042) — é registro do estabelecimento.
 *
 * Todo ponto do painel que mostra o nome de um cliente passa por aqui. `null` quando não sobra nada para mostrar.
 */
export function nomeDoCliente(nome: string | null | undefined): string | null {
  if (!nome) return null;
  const limpo = limparTextoExibivel(nome);
  return limpo || null;
}

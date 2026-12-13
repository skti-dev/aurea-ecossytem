import { ALTERACOES_NOME_NO_HISTORICO } from "@aurea/contracts";

/** Histórico do nome do estabelecimento (core/0040) — a lógica pura da tela (testada em `historicoNome.spec.ts`). */

/** O autor da alteração; `null` = o usuário não existe mais (a api não diz quem era). */
export function rotuloAutor(alteradoPorNome: string | null): string {
  return alteradoPorNome ?? "Usuário removido";
}

/**
 * "13/11/2026 às 15:30", no relógio de quem está olhando (D3: a Conta é de core, fora do módulo; o fuso do
 * estabelecimento é configuração do agendamento).
 */
export function dataHoraAlteracao(iso: string): string {
  const d = new Date(iso);
  const dia = d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric" });
  const hora = d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  return `${dia} às ${hora}`;
}

/** A nota quando ficaram alterações mais antigas de fora, ou nada. */
export function notaDoTeto(temMais: boolean): string | null {
  return temMais ? `Mostrando as ${ALTERACOES_NOME_NO_HISTORICO} alterações mais recentes.` : null;
}

import {
  MAX_ANOTACOES_POR_CLIENTE,
  MAX_TEXTO_ANOTACAO,
  type AnotacaoCliente,
  type ChaveCliente,
  type ResumoAnotacoesReserva
} from "@aurea/contracts";
import { plural, rotuloDataCliente } from "./clientes";

/** Anotações do cliente (agendamento/0045) — a lógica pura da tela (testada em `anotacoesCliente.spec.ts`). */

/** A dica de LGPD abaixo do campo (P4). */
export const DICA_ANOTACAO = "Anote só o necessário para o atendimento. O cliente não vê estas anotações.";

/** O e-mail ou o telefone da chave (para a chave da query; nunca vai para a URL). */
export function valorDaChave(chave: ChaveCliente): string {
  return chave.tipo === "email" ? chave.email : chave.telefone;
}

/** O texto que dá para gravar: aparado, de 1 até o teto (o mesmo do contrato). */
export function textoAnotacaoValido(texto: string): boolean {
  const t = texto.trim();
  return t.length > 0 && t.length <= MAX_TEXTO_ANOTACAO;
}

/** "Ju · qui., 12 de nov." (com o ano quando não é o atual) e "· editada" quando foi editada. */
export function rotuloAnotacao(a: Pick<AnotacaoCliente, "autorNome" | "criadaEm" | "editadaEm">, hoje = new Date()): string {
  const partes = [a.autorNome, rotuloDataCliente(a.criadaEm, hoje)];
  if (a.editadaEm) partes.push("editada");
  return partes.join(" · ");
}

/** O botão do quadro da agenda que abre as OUTRAS notas do cliente (ajuste do teste), ou nada quando só há uma. */
export function rotuloVerTodas(resumo: Pick<ResumoAnotacoesReserva, "total">): string | null {
  const outras = resumo.total - 1;
  return outras > 0 ? `Ver todas (+ ${plural(outras, "anotação", "anotações")})` : null;
}

/** Na 50ª nota o campo some (a api recusa a 51ª com `409 LIMITE_ANOTACOES`). */
export function atingiuLimite(quantidade: number): boolean {
  return quantidade >= MAX_ANOTACOES_POR_CLIENTE;
}

export const TEXTO_LIMITE_ANOTACOES = `Limite de ${MAX_ANOTACOES_POR_CLIENTE} anotações para este cliente. Exclua uma para adicionar outra.`;

/** O contador abaixo do campo: "12/500". */
export function contadorAnotacao(texto: string): string {
  return `${texto.trim().length}/${MAX_TEXTO_ANOTACAO}`;
}

import type { ChaveCliente, ClienteResumo } from "@aurea/contracts";
import { formatarTelefone } from "@aurea/ui";
import { nomeDoCliente } from "./nomeCliente";

/**
 * Textos e regras puras de JUNTAR e SEPARAR clientes (agendamento/0048). Testadas em `juncaoClientes.spec.ts` — a tela
 * só as monta. Linguagem leiga: "contato" é um e-mail ou um telefone pelo qual o cliente também aparece.
 */

/** A chave como texto, para comparar (`email:…`/`telefone:…`) — a mesma regra do servidor. */
export function textoDaChave(chave: ChaveCliente): string {
  return chave.tipo === "email" ? `email:${chave.email}` : `telefone:${chave.telefone}`;
}

export function mesmaChave(a: ChaveCliente, b: ChaveCliente): boolean {
  return textoDaChave(a) === textoDaChave(b);
}

/** Como o contato aparece na tela: o e-mail, ou o telefone formatado. */
export function rotuloContato(chave: ChaveCliente): string {
  return chave.tipo === "email" ? chave.email : formatarTelefone(chave.telefone);
}

/** O contato principal de um resultado da busca: o e-mail, ou o telefone formatado. */
export function contatoDoResumo(c: Pick<ClienteResumo, "email" | "telefone">): string {
  return c.email ?? formatarTelefone(c.telefone);
}

/** Os resultados da busca sem o próprio cliente (P2: não se junta um cliente a ele mesmo). */
export function semOProprio<T extends Pick<ClienteResumo, "chave">>(itens: T[], chave: ChaveCliente): T[] {
  return itens.filter((c) => !mesmaChave(c.chave, chave));
}

/** O aviso do modal de eliminação para um cliente juntado (C11); sem contatos, nada. */
export function textoIncluiTambem(contatos: ChaveCliente[]): string | null {
  if (contatos.length === 0) return null;
  return `Inclui também: ${contatos.map(rotuloContato).join(", ")}.`;
}

/** A pergunta da confirmação de juntar (C2). */
export function perguntaJuntar(principal: string, outro: Pick<ClienteResumo, "nome" | "email" | "telefone">): string {
  return `Juntar ${nomeDoCliente(outro.nome) ?? "o cliente"} (${contatoDoResumo(outro)}) a ${nomeDoCliente(principal) ?? "este cliente"}?`;
}

/** A explicação da confirmação de juntar (C2). */
export function explicacaoJuntar(outroNome: string): string {
  return `As reservas, faltas e anotações de ${nomeDoCliente(outroNome) ?? "o cliente"} passam a aparecer aqui. Dá para separar depois.`;
}

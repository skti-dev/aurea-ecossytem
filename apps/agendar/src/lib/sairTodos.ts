import type { useConfirm } from "@aurea/ui";

/**
 * Confirmação do "Sair" (0024, C14). No servidor, sair encerra a sessão em TODOS os aparelhos
 * deste consumidor neste estabelecimento — é como a pessoa corta um acesso que não é dela. A
 * confirmação diz isso antes, com o mesmo texto na página do estabelecimento e em "Minhas
 * reservas".
 */
export function confirmarSair(confirmar: ReturnType<typeof useConfirm>): Promise<boolean> {
  return confirmar({
    titulo: "Sair em todos os aparelhos?",
    mensagem: "Para entrar de novo, peça um novo código.",
    textoConfirmar: "Sair",
    textoCancelar: "Voltar"
  });
}

import type { useConfirm } from "@aurea/ui";

/**
 * Confirmação de "Excluir minha conta" (0041, C1). Destrutiva (`perigo`): apaga o cadastro neste
 * estabelecimento e as sessões em todos os aparelhos. Diz antes o que NÃO some — as reservas (P1).
 */
export function confirmarExcluirConta(confirmar: ReturnType<typeof useConfirm>): Promise<boolean> {
  return confirmar({
    titulo: "Excluir sua conta neste estabelecimento?",
    mensagem:
      "Apagamos seu cadastro, o nome e o telefone lembrados e as sessões em todos os aparelhos. Suas reservas continuam valendo e podem ser canceladas pelo link do e-mail.",
    textoConfirmar: "Excluir",
    textoCancelar: "Voltar",
    perigo: true
  });
}

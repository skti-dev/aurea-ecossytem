/**
 * Canal de atendimento humano da SeabraTech.
 *
 * Constante em vez de env de propósito: o número é da SeabraTech e é o mesmo em todo ambiente.
 * Uma env a mais seria mais um lugar para esquecer de preencher — e o esquecimento apareceria
 * justamente na tela que o lojista abre quando alguma coisa já deu errado.
 */
const WHATSAPP_SUPORTE = "5511999990000"; // fictício: troque pelo número de suporte da sua operação

/**
 * Link do WhatsApp já com a mensagem escrita.
 *
 * A mensagem vem pronta porque a conversa começa melhor com o assunto: do nosso lado dá para
 * responder sem uma rodada de "em que posso ajudar?", e do lado do lojista some o atrito de
 * ter que formular o problema antes de pedir ajuda.
 */
export function linkWhatsapp(mensagem: string): string {
  return `https://wa.me/${WHATSAPP_SUPORTE}?text=${encodeURIComponent(mensagem)}`;
}

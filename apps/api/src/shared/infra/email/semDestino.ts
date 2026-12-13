/**
 * O que se loga de uma falha de envio de e-mail: o `name: message` do erro, com o endereço de destino trocado por
 * `<destino>` (core/0026, D6a). É dado pessoal, e a falha já diz o que precisamos saber.
 *
 * ⚠️ **Nunca passe o objeto do erro ao `console`.** O `console.warn(…, e)` imprime `cause` e as propriedades próprias, e
 * por ali o endereço vaza mesmo quando a mensagem não o cita: o ioredis grava `err.command = { name, args }` em todo
 * `ReplyError`, os `args` levam a chave `email:core:destino:<email>` do `EnviarEmailService`, e o `RedisIndisponivel`
 * guarda o original em `cause`; o nodemailer põe o destinatário em `rejected`/`response`.
 *
 * A troca não diferencia maiúsculas: um servidor SMTP pode ecoar o endereço com outra caixa.
 */
export function semDestino(erro: unknown, destino: string): string {
  const texto = erro instanceof Error ? `${erro.name}: ${erro.message}` : String(erro);
  const alvo = destino.trim();
  if (!alvo) return texto;
  return texto.replace(new RegExp(alvo.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), "<destino>");
}

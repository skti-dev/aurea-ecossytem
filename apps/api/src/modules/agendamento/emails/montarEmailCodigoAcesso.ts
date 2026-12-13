import {
  COR_PRIMARIA_PADRAO,
  COR_TEXTO_CLARO,
  CodigoAcesso,
  MINUTOS_VALIDADE_CODIGO
} from "@aurea/contracts";
import type { ConteudoNotificacao } from "../../../shared/infra/email/CanalNotificacao";

interface Entrada {
  codigo: string;
}

/**
 * E-mail do código de acesso do consumidor (agendamento/0023, D9).
 *
 * ## Conteúdo FIXO, e a assinatura é a defesa
 *
 * Este e-mail vai para um endereço que um anônimo digitou. Por isso a função recebe **só** o
 * código: não existe parâmetro por onde entre texto do lojista (nome do estabelecimento, de
 * serviço, de profissional) nem do anônimo. É o #96 do roadmap fechado por construção para esta
 * mensagem: o cadastro de estabelecimento é self-service, e um nome como "Clique em
 * https://golpe.example" iria parar na caixa de entrada de uma vítima. Quem for "melhorar" o
 * e-mail acrescentando o nome do estabelecimento reabre exatamente isso.
 *
 * Também sem a marca "Aurea" no corpo: o consumidor conhece o estabelecimento, não a plataforma
 * (white-label). A pessoa pediu o código na mesma aba, segundos antes; o contexto é dela.
 *
 * Função **pura**: sem DI, sem I/O, sem `Date`.
 */
export function montarEmailCodigoAcesso({ codigo }: Entrada): ConteudoNotificacao {
  // O código entra no HTML sem escape: a validação aqui é o que garante que ele é só dígitos.
  if (!CodigoAcesso.safeParse(codigo).success) {
    throw new Error("Código de acesso fora do formato.");
  }

  const assunto = "Seu código de acesso";
  const validade = `${MINUTOS_VALIDADE_CODIGO} minutos`;

  const texto = [
    "Seu código de acesso é:",
    "",
    codigo,
    "",
    `Digite-o na tela onde você pediu. Ele vale por ${validade} e só pode ser usado uma vez.`,
    "",
    "Se não foi você quem pediu, ignore este e-mail. Ninguém entra sem o código."
  ].join("\n");

  // `<table>` + `bgcolor`: o mesmo padrão dos outros e-mails (Outlook desktop usa o motor do Word).
  const html = [
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:520px;border-collapse:collapse;font:14px/1.5 system-ui,Arial,sans-serif;color:#111">`,
    `<tr><td bgcolor="${COR_PRIMARIA_PADRAO}" height="64" style="background:${COR_PRIMARIA_PADRAO};height:64px;padding:0 20px;color:${COR_TEXTO_CLARO};font:600 18px system-ui,Arial,sans-serif">Seu código de acesso</td></tr>`,
    `<tr><td style="padding:24px 20px">`,
    `<p style="margin:0 0 16px">Digite este código na tela onde você pediu:</p>`,
    `<p style="margin:0 0 24px;font:700 32px/1.2 ui-monospace,Menlo,Consolas,monospace;letter-spacing:6px">${codigo}</p>`,
    `<p style="margin:0 0 8px;color:#555">Ele vale por ${validade} e só pode ser usado uma vez.</p>`,
    `<p style="margin:0;color:#555">Se não foi você quem pediu, ignore este e-mail. Ninguém entra sem o código.</p>`,
    `</td></tr></table>`
  ].join("");

  return { assunto, texto, html };
}

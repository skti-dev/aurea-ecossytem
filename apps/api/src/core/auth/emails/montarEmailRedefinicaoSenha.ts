import {
  COR_PRIMARIA_PADRAO,
  COR_TEXTO_CLARO,
  HORAS_VALIDADE_REDEFINICAO
} from "@aurea/contracts";
import type { ConteudoNotificacao } from "../../../shared/infra/email/CanalNotificacao";

interface Entrada {
  nome: string;
  /** Link completo de redefinição, já com o token. Montado sobre `env.APP_PAINEL_URL`. */
  link: string;
}

/**
 * E-mail de redefinição de senha (0007) — o segundo e-mail do NÚCLEO do Aurea.
 *
 * ## Por que o render fica aqui e não em `shared/infra/email`
 *
 * Transporte e canal são infraestrutura (subiram na 0006); **render é domínio**. Mesmo
 * argumento do `montarEmailConfirmacao`, com uma diferença que vale registrar:
 *
 * ⚠️ **Aqui EXISTE tenant.** O e-mail de confirmação da 0006 usava a identidade padrão do Aurea
 * porque no momento do envio o estabelecimento ainda não tinha nascido — o argumento era a
 * ausência do dado. Aqui o dado existe, e o e-mail continua com a identidade padrão **por
 * outro motivo**: a personalização por tenant vive em `modules/agendamento`
 * (`ObterPersonalizacaoService`), e `core` não importa de `modules`. Pintar este e-mail com a
 * cor do estabelecimento exigiria promover a personalização para o núcleo — spec inteira, e
 * sem relação nenhuma com recuperar senha.
 *
 * ## O que o e-mail NÃO diz
 *
 * Não repete o endereço de destino e não nomeia o estabelecimento. Quem recebe já sabe as duas
 * coisas, e o assunto é a parte que aparece em notificação de tela bloqueada — onde ninguém
 * precisa ler o nome do negócio de quem esqueceu a senha.
 *
 * Função **pura**: sem DI, sem I/O, sem `Date`. Testável sem subir nada.
 */
export function montarEmailRedefinicaoSenha({ nome, link }: Entrada): ConteudoNotificacao {
  const assunto = "Redefinir sua senha do Aurea";

  // O link vai em texto puro também: cliente de e-mail que bloqueia HTML (ou o modo texto do
  // Gmail) não pode deixar a pessoa sem caminho — é o único jeito de voltar para a conta.
  const texto = [
    `Olá, ${nome}!`,
    "",
    "Recebemos um pedido para redefinir a sua senha do Aurea. Abra o link abaixo para",
    "escolher uma senha nova.",
    "",
    link,
    "",
    `O link vale por ${horas()} e só pode ser usado uma vez.`,
    "",
    "Se não foi você quem pediu, pode ignorar esta mensagem — sua senha continua a mesma,",
    "e ninguém consegue trocá-la sem abrir este link.",
    "",
    "— Equipe Aurea"
  ].join("\n");

  // `<table>` + `bgcolor`, mesmo padrão do template do agendamento e do de confirmação: o
  // Outlook desktop usa o motor do Word e é instável com `background` em `div`.
  const html = [
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:520px;border-collapse:collapse;font:14px/1.5 system-ui,Arial,sans-serif;color:#111">`,
    `<tr><td bgcolor="${COR_PRIMARIA_PADRAO}" height="64" style="background:${COR_PRIMARIA_PADRAO};height:64px;padding:0 20px;color:${COR_TEXTO_CLARO};font:600 18px system-ui,Arial,sans-serif">Aurea</td></tr>`,
    `<tr><td style="padding:24px 20px">`,
    `<p style="margin:0 0 16px">Olá, ${escapar(nome)}!</p>`,
    `<p style="margin:0 0 16px">Recebemos um pedido para redefinir a sua senha do Aurea.</p>`,
    `<p style="margin:0 0 24px"><a href="${escapar(link)}" style="display:inline-block;background:${COR_PRIMARIA_PADRAO};color:${COR_TEXTO_CLARO};text-decoration:none;padding:12px 20px;border-radius:6px;font-weight:600">Escolher uma senha nova</a></p>`,
    `<p style="margin:0 0 8px;color:#555">Ou copie e cole este endereço no navegador:</p>`,
    `<p style="margin:0 0 24px;word-break:break-all;color:#555">${escapar(link)}</p>`,
    `<p style="margin:0 0 8px;color:#555">O link vale por ${horas()} e só pode ser usado uma vez.</p>`,
    `<p style="margin:0;color:#555">Se não foi você quem pediu, pode ignorar esta mensagem — sua senha continua a mesma, e ninguém consegue trocá-la sem abrir este link.</p>`,
    `</td></tr></table>`
  ].join("");

  return { assunto, texto, html };
}

/** "1 hora" / "N horas" — o prazo é curto o bastante para o singular ser o caso normal. */
function horas(): string {
  return HORAS_VALIDADE_REDEFINICAO === 1 ? "1 hora" : `${HORAS_VALIDADE_REDEFINICAO} horas`;
}

/**
 * Escapa o que veio de FORA. O `nome` foi digitado num cadastro público e anônimo — sem isto,
 * um nome com `<script>` viajaria dentro do nosso HTML.
 */
function escapar(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

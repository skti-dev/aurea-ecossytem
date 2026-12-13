import { COR_PRIMARIA_PADRAO, COR_TEXTO_CLARO, HORAS_VALIDADE_CONFIRMACAO } from "@aurea/contracts";
import type { ConteudoNotificacao } from "../../../shared/infra/email/CanalNotificacao";

interface Entrada {
  /** Link completo de confirmação, já com o token. Montado sobre `env.APP_PAINEL_URL`. */
  link: string;
}

/**
 * E-mail de confirmação de cadastro (0006) — o primeiro e-mail do NÚCLEO do Aurea.
 *
 * ## Por que o render fica aqui e não subiu para `shared/infra/email`
 *
 * Transporte e canal são infraestrutura (subiram); **render é domínio**, e este arquivo é a
 * prova viva do argumento: no momento deste envio **não existe tenant**, então não há
 * personalização a aplicar. O `RenderizarNotificacaoService` do agendamento injeta
 * `ObterPersonalizacaoService` e pinta o cabeçalho com a cor do estabelecimento — coisa que
 * aqui seria impossível, porque o estabelecimento ainda não nasceu. Dois renders porque são
 * dois domínios, não por duplicação.
 *
 * Usa, portanto, a identidade padrão do Aurea (`COR_PRIMARIA_PADRAO`).
 *
 * ## Nada aqui foi escrito por quem fez o cadastro (core/0027, D9)
 *
 * O e-mail levava o `nome` e o `nomeEstabelecimento` do pendente — texto escolhido por QUALQUER
 * anônimo que fizesse `POST /onboarding` com o endereço de outra pessoa. Desde que a confirmação
 * passou a exigir a senha do cadastro (#186), esse texto virou a única forma de o atacante entregar
 * a senha dele à vítima: bastava cadastrar o nome "sua senha provisória é X", e o NOSSO domínio
 * mandava, com um link verdadeiro. Por isso a função recebe só o `link` — montado no servidor
 * sobre `APP_PAINEL_URL` com um token que o servidor gerou —, e o texto é fixo. Quem for "melhorar
 * a saudação" pondo o nome de volta reabre o G1 do `invariantes-guard` da 0027; o gate
 * `cadastroPendente.gate.spec.ts` (E9 iv) quebra.
 *
 * Função **pura**: sem DI, sem I/O, sem `Date`. Testável sem subir nada.
 */

/** O aviso contra o golpe da "senha provisória". Exportado para o teste não divergir do texto. */
export const AVISO_SENHA = "Nunca enviamos senha por e-mail.";

export function montarEmailConfirmacao({ link }: Entrada): ConteudoNotificacao {
  const assunto = "Confirme seu e-mail para ativar o Aurea";

  // O link vai em texto puro também: cliente de e-mail que bloqueia HTML (ou o modo texto do
  // Gmail) não pode deixar a pessoa sem caminho — é o único passo do cadastro.
  const texto = [
    "Olá!",
    "",
    "Recebemos um pedido de cadastro no Aurea com este e-mail. Se foi você, abra o link abaixo e",
    "digite a senha que você criou no cadastro.",
    "",
    link,
    "",
    `O link vale por ${HORAS_VALIDADE_CONFIRMACAO} horas e só pode ser usado uma vez.`,
    "",
    `${AVISO_SENHA} Se alguém te passou uma senha para usar aqui, não use — abra o link e descarte`,
    "o cadastro.",
    "",
    "Se não foi você, pode ignorar esta mensagem: nenhuma conta é criada sem a senha de quem fez o",
    "cadastro.",
    "",
    "— Equipe Aurea"
  ].join("\n");

  // `<table>` + `bgcolor`, mesmo padrão do template do agendamento: o Outlook desktop usa o
  // motor do Word e é instável com `background` em `div`.
  const html = [
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:520px;border-collapse:collapse;font:14px/1.5 system-ui,Arial,sans-serif;color:#111">`,
    `<tr><td bgcolor="${COR_PRIMARIA_PADRAO}" height="64" style="background:${COR_PRIMARIA_PADRAO};height:64px;padding:0 20px;color:${COR_TEXTO_CLARO};font:600 18px system-ui,Arial,sans-serif">Aurea</td></tr>`,
    `<tr><td style="padding:24px 20px">`,
    `<p style="margin:0 0 16px">Olá!</p>`,
    `<p style="margin:0 0 16px">Recebemos um pedido de cadastro no Aurea com este e-mail. Se foi você, abra o link e digite a senha que você criou no cadastro.</p>`,
    `<p style="margin:0 0 24px"><a href="${escapar(link)}" style="display:inline-block;background:${COR_PRIMARIA_PADRAO};color:${COR_TEXTO_CLARO};text-decoration:none;padding:12px 20px;border-radius:6px;font-weight:600">Confirmar meu e-mail</a></p>`,
    `<p style="margin:0 0 8px;color:#555">Ou copie e cole este endereço no navegador:</p>`,
    `<p style="margin:0 0 24px;word-break:break-all;color:#555">${escapar(link)}</p>`,
    `<p style="margin:0 0 8px;color:#555">O link vale por ${HORAS_VALIDADE_CONFIRMACAO} horas e só pode ser usado uma vez.</p>`,
    `<p style="margin:0 0 8px"><strong>${AVISO_SENHA}</strong> Se alguém te passou uma senha para usar aqui, não use — abra o link e descarte o cadastro.</p>`,
    `<p style="margin:0;color:#555">Se não foi você, pode ignorar esta mensagem: nenhuma conta é criada sem a senha de quem fez o cadastro.</p>`,
    `</td></tr></table>`
  ].join("");

  return { assunto, texto, html };
}

/**
 * Escapa o que veio de FORA (nome e estabelecimento são digitados numa tela pública e
 * anônima). Sem isto, um nome com `<script>` viajaria dentro do nosso HTML.
 */
function escapar(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

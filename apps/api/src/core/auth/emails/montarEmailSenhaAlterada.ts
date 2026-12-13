import { COR_PRIMARIA_PADRAO, COR_TEXTO_CLARO } from "@aurea/contracts";
import type { ConteudoNotificacao } from "../../../shared/infra/email/CanalNotificacao";

/** Por onde a senha mudou. É o que separa, para quem lê, os dois cenários de invasão (D5). */
export type ViaTrocaSenha = "troca" | "redefinicao";

interface Entrada {
  nome: string;
  via: ViaTrocaSenha;
  /**
   * Link para a tela de PEDIR a redefinição (`/esqueci-senha`). ⚠️ **Sem token e sem parâmetro**:
   * um link de reset pronto aqui seria uma credencial viva parada na caixa de entrada — e, quando a
   * senha mudou pela redefinição, a caixa pode ser justamente a do invasor.
   */
  linkRedefinir: string;
}

/**
 * E-mail "sua senha foi alterada" (core/0021, item #42) — o terceiro e-mail do NÚCLEO.
 *
 * ## O que ele oferece (decisão D5, opção (a) — escolhida no gate)
 *
 * A senha antiga não volta, então o e-mail não oferece reversão: oferece a ação que **resolve**.
 * Redefinir pela 0007 troca a senha e derruba todas as sessões (`senhaAlteradaEm`).
 *
 * - **Troca logado (#41) feita por um invasor** — ele sabe a senha, não controla a caixa de
 *   entrada. O aviso chega ao dono, e o dono redefine.
 * - **Redefinição (0007) feita por um invasor** — ele controla a caixa, e o aviso pode chegar a ele
 *   também. Para o dono que o vê antes, a ação certa é proteger o e-mail PRIMEIRO; por isso a
 *   variação `"redefinicao"` tem um parágrafo a mais.
 *
 * ## O que ele NÃO diz
 *
 * Nem IP, nem cidade, nem navegador (não temos geolocalização, e IP é dado pessoal que o e-mail
 * espalharia), nem **horário** (sai na hora, e o cliente de e-mail já mostra o recebimento no fuso
 * de quem lê — escrever horário sem fuso foi a lição da agendamento/0028), nem o endereço de
 * destino, nem o estabelecimento no assunto (aparece em tela bloqueada).
 *
 * Identidade padrão do Aurea, pelo mesmo motivo da 0007: a personalização mora em
 * `modules/agendamento`, e `core` não importa de `modules`.
 *
 * Função **pura**: sem DI, sem I/O, sem `Date`.
 */
export function montarEmailSenhaAlterada({
  nome,
  via,
  linkRedefinir
}: Entrada): ConteudoNotificacao {
  const assunto = "Sua senha do Aurea foi alterada";

  const como =
    via === "troca"
      ? "pela tela Conta do painel, com a senha anterior"
      : "por um link de redefinição enviado a este e-mail";

  const desconectados =
    via === "troca"
      ? "Os outros aparelhos em que a conta estava aberta foram desconectados."
      : "Todos os aparelhos em que a conta estava aberta foram desconectados.";

  const protegerEmail =
    via === "redefinicao"
      ? "Se não foi você, alguém tem acesso a este e-mail: troque a senha do seu e-mail antes de redefinir a do Aurea."
      : null;

  // O link vai em texto puro também: cliente de e-mail que bloqueia HTML não pode deixar a pessoa
  // sem o caminho de volta.
  const texto = [
    `Olá, ${nome}!`,
    "",
    `A senha da sua conta do Aurea foi alterada ${como}.`,
    desconectados,
    "",
    "Se foi você, não precisa fazer nada.",
    "",
    "Não foi você? Redefina a senha agora:",
    linkRedefinir,
    ...(protegerEmail ? ["", protegerEmail] : []),
    "",
    "— Equipe Aurea"
  ].join("\n");

  // `<table>` + `bgcolor`, mesmo padrão dos outros e-mails do core (o Outlook desktop usa o motor
  // do Word e é instável com `background` em `div`).
  const html = [
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:520px;border-collapse:collapse;font:14px/1.5 system-ui,Arial,sans-serif;color:#111">`,
    `<tr><td bgcolor="${COR_PRIMARIA_PADRAO}" height="64" style="background:${COR_PRIMARIA_PADRAO};height:64px;padding:0 20px;color:${COR_TEXTO_CLARO};font:600 18px system-ui,Arial,sans-serif">Aurea</td></tr>`,
    `<tr><td style="padding:24px 20px">`,
    `<p style="margin:0 0 16px">Olá, ${escapar(nome)}!</p>`,
    `<p style="margin:0 0 16px">A senha da sua conta do Aurea foi alterada ${como}. ${desconectados}</p>`,
    `<p style="margin:0 0 16px">Se foi você, não precisa fazer nada.</p>`,
    `<p style="margin:0 0 8px;font-weight:600">Não foi você?</p>`,
    `<p style="margin:0 0 24px"><a href="${escapar(linkRedefinir)}" style="display:inline-block;background:${COR_PRIMARIA_PADRAO};color:${COR_TEXTO_CLARO};text-decoration:none;padding:12px 20px;border-radius:6px;font-weight:600">Redefinir a senha agora</a></p>`,
    protegerEmail ? `<p style="margin:0 0 16px;color:#555">${protegerEmail}</p>` : "",
    `<p style="margin:0;color:#555">Redefinir a senha desconecta quem tiver entrado na sua conta.</p>`,
    `</td></tr></table>`
  ].join("");

  return { assunto, texto, html };
}

/** Escapa o que veio de FORA: o `nome` foi digitado num cadastro público e anônimo. */
function escapar(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

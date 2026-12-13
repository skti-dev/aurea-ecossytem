import { COR_PRIMARIA_PADRAO, COR_TEXTO_CLARO, type CategoriaSuspensao } from "@aurea/contracts";
import type { ConteudoNotificacao } from "../../../shared/infra/email/CanalNotificacao";

/**
 * A frase que o LOJISTA lê para cada categoria pública (core/0035, D6 — decisão do Augusto, 2026-10-11).
 *
 * ⚠️ Mora aqui, e não no contrato: o admin tem o rótulo DO OPERADOR para a mesma categoria. São públicos
 * diferentes, e um mapa único convidaria a mostrar ao lojista o texto escrito para a SeabraTech.
 */
const FRASE_DA_CATEGORIA: Record<CategoriaSuspensao, string> = {
  a_pedido: "a seu pedido",
  pendencia: "por uma pendência na conta",
  termos: "por uso em desacordo com os termos de uso do Aurea"
};

interface EntradaSuspensao {
  nome: string;
  estabelecimento: string;
  categoria: CategoriaSuspensao;
  /** Endereço de suporte (env). Vira `Reply-To` e vai escrito no texto. */
  suporte: string;
}

interface EntradaReativacao {
  nome: string;
  estabelecimento: string;
  suporte: string;
}

/**
 * E-mail "seu estabelecimento foi suspenso" (core/0035, #48).
 *
 * ## O que ele NÃO leva
 *
 * - **O motivo livre da trilha.** Ele é escrito para a SeabraTech ("fraude confirmada"); a entrada nem tem
 *   o campo, para nenhum chamador conseguir mandá-lo por engano. Ao lojista vai só a frase da categoria.
 * - **Horário** (lição da agendamento/0028: o cliente de e-mail já mostra o recebimento no fuso de quem lê).
 * - **Link com token.** O caminho de volta é falar com o suporte.
 *
 * "As cobranças ficam pausadas", e não "nada é cobrado" (C8 do critique): uma fatura já aberta de quem
 * estava inadimplente segue no calendário de retentativa do Stripe (R-1), e o texto não pode prometer mais
 * do que a pausa faz.
 *
 * Identidade padrão do Aurea, pelo mesmo motivo da 0007/0021: `core` não importa a personalização do módulo.
 * Função **pura**: sem DI, sem I/O, sem `Date`.
 */
export function montarEmailSuspensao({
  nome,
  estabelecimento,
  categoria,
  suporte
}: EntradaSuspensao): ConteudoNotificacao {
  const assunto = "Seu estabelecimento no Aurea foi suspenso";
  const frase = FRASE_DA_CATEGORIA[categoria];

  const paragrafos = [
    `O estabelecimento ${estabelecimento} foi suspenso no Aurea ${frase}.`,
    "Enquanto a suspensão durar, a página de agendamento fica fora do ar, ninguém da equipe consegue entrar no painel e as cobranças da sua assinatura ficam pausadas."
  ];
  const contato = `Para falar com a gente, responda este e-mail ou escreva para ${suporte}.`;

  return montar({ assunto, nome, paragrafos, contato, suporte });
}

/**
 * E-mail "seu estabelecimento voltou ao ar" (core/0035, #48).
 *
 * "A cobrança volta a partir de hoje": ao retomar com o ciclo anulado pela pausa, a convergência reinicia o
 * ciclo na reativação (E1 do guard); com o ciclo pago, ele só segue. Nos dois casos o período suspenso não
 * é cobrado. O "se você tem uma assinatura paga" cobre quem está em teste, que não tem o que voltar a pagar.
 */
export function montarEmailReativacao({
  nome,
  estabelecimento,
  suporte
}: EntradaReativacao): ConteudoNotificacao {
  const assunto = "Seu estabelecimento voltou ao ar no Aurea";

  const paragrafos = [
    `O estabelecimento ${estabelecimento} foi reativado. A página de agendamento está no ar de novo e o painel já pode ser acessado.`,
    "Se você tem uma assinatura paga, a cobrança volta a partir de hoje. O período em que o estabelecimento ficou suspenso não é cobrado."
  ];
  const contato = `Dúvidas? Responda este e-mail ou escreva para ${suporte}.`;

  return montar({ assunto, nome, paragrafos, contato, suporte });
}

function montar({
  assunto,
  nome,
  paragrafos,
  contato,
  suporte
}: {
  assunto: string;
  nome: string;
  paragrafos: string[];
  contato: string;
  suporte: string;
}): ConteudoNotificacao {
  const texto = [`Olá, ${nome}!`, "", ...paragrafos.flatMap((p) => [p, ""]), contato, "", "— Equipe Aurea"].join(
    "\n"
  );

  // `<table>` + `bgcolor`, mesmo padrão dos outros e-mails do core (o Outlook desktop usa o motor do Word).
  const html = [
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:520px;border-collapse:collapse;font:14px/1.5 system-ui,Arial,sans-serif;color:#111">`,
    `<tr><td bgcolor="${COR_PRIMARIA_PADRAO}" height="64" style="background:${COR_PRIMARIA_PADRAO};height:64px;padding:0 20px;color:${COR_TEXTO_CLARO};font:600 18px system-ui,Arial,sans-serif">Aurea</td></tr>`,
    `<tr><td style="padding:24px 20px">`,
    `<p style="margin:0 0 16px">Olá, ${escapar(nome)}!</p>`,
    ...paragrafos.map((p) => `<p style="margin:0 0 16px">${escapar(p)}</p>`),
    `<p style="margin:0;color:#555">${escapar(contato)}</p>`,
    `</td></tr></table>`
  ].join("");

  return { assunto, texto, html, responderPara: suporte };
}

/** Escapa o que veio de FORA: o nome da pessoa e o do estabelecimento foram digitados pelo lojista. */
function escapar(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

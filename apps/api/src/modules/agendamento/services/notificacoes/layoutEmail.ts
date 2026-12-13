import {
  CorHex,
  COR_PRIMARIA_MONOCROMATICA,
  COR_PRIMARIA_PADRAO,
  COR_TEXTO_CLARO,
  contrasteEntre,
  corTextoSobre,
  ehBrancoNeutro
} from "@aurea/contracts";

/**
 * Peças do layout dos e-mails do agendamento, comuns ao e-mail do CLIENTE (`RenderizarNotificacaoService`) e ao
 * aviso ao ESTABELECIMENTO (`RenderizarAvisoEstabelecimentoService`, 0032): a faixa de identidade (0015), o
 * botão com contraste garantido e o link em texto (0031) e o escape. Extraídas sem mudar uma vírgula do HTML —
 * a trava é `notificacoes.caracterizacao.spec.ts`.
 */

/**
 * Garante que a cor vinda do banco é um `#RRGGBB` legítimo antes de ir para dentro de um
 * atributo `style`/`bgcolor` (0015). A validação de `CorHex` acontece na ESCRITA
 * (`PersonalizacaoInput`), mas a coluna é `String` — seed, migration ou `UPDATE` manual podem
 * gravar qualquer coisa. Defesa em profundidade: o que não casa o regex vira a cor padrão, e
 * NENHUM valor não-validado chega ao HTML (fecha injeção de CSS arbitrário).
 */
export function corSegura(valor: string): string {
  const analise = CorHex.safeParse(valor);
  return analise.success ? analise.data : COR_PRIMARIA_PADRAO;
}

/**
 * Abaixo deste contraste com o fundo branco do e-mail, o botão é QUASE BRANCO e a forma dele some
 * (0031, C2): `#FFD700` dá 1,40 e `#FACC15` 1,53, cremes e pastéis ainda menos. Não é o 3:1 da WCAG
 * 1.4.11 de propósito: ele contornaria de preto as marcas médias (`#0EA5E9` 2,77, `#22C55E` 2,28,
 * `#F97316` 2,80), cujo preenchimento já se distingue do fundo — e o rótulo já tem contraste pelo
 * `corTextoSobre`.
 */
const CONTRASTE_BOTAO_QUASE_BRANCO = 1.6;

/** Cores do botão (0031). */
export interface EstiloBotao {
  fundo: string;
  texto: string;
  borda: string;
}

/**
 * Cores do botão do e-mail (0031). Separadas das da faixa: a faixa segue a cor
 * do lojista como ela é (core/0015); o botão precisa PARECER botão sobre o corpo branco.
 *
 * - Branco neutro ⇒ preto com texto branco, o mesmo tema monocromático do botão da web.
 * - Quase branco (com matiz) ⇒ a cor da marca, contornada na cor do próprio texto.
 *
 * Entra aqui só a cor já validada por `corSegura`; o que sai são ela e constantes.
 */
export function estiloDoBotao(cor: string): EstiloBotao {
  const fundo = ehBrancoNeutro(cor) ? COR_PRIMARIA_MONOCROMATICA : cor;
  const texto = corTextoSobre(fundo);
  const quaseBranco = contrasteEntre(fundo, COR_TEXTO_CLARO) < CONTRASTE_BOTAO_QUASE_BRANCO;
  return { fundo, texto, borda: quaseBranco ? `border:1px solid ${texto};` : "" };
}

/**
 * FAIXA DE IDENTIDADE (0015) — ESPAÇO RESERVADO DO LOGO. Hoje exibe o nome do
 * estabelecimento em texto; quando o logo entrar, o `<img>` ocupa ESTA MESMA célula
 * (`height="40" style="height:40px;width:auto;max-width:100%"`), sem rediagramar o e-mail.
 * `<table>` + `bgcolor` porque o Outlook desktop (motor do Word) é instável com `background`
 * em `<div>` — e a faixa é justamente o elemento que PRECISA da cor.
 */
export function faixaHtml(estabelecimento: string, cor: string, corTexto: string): string {
  return [
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:520px;border-collapse:collapse">`,
    `<tr><td bgcolor="${cor}" height="64" style="background:${cor};height:64px;padding:0 20px;color:${corTexto};font:600 18px system-ui,Arial,sans-serif">${escapar(
      estabelecimento
    )}</td></tr>`,
    `</table>`
  ].join("");
}

/**
 * Botão + o link também em texto, para copiar (0031): `display:inline-block` (padding e borda não vazam sobre as
 * linhas vizinhas) — o texto e a marcação dos e-mails do core (`montarEmailConfirmacao.ts`), mais os fallbacks
 * de quebra do Outlook, que ignora `word-break`. A ordem `background…;color…` é a que os testes da 0015 casam.
 */
export function botaoComLinkHtml(link: string, botao: EstiloBotao, rotulo: string): string {
  return [
    `<p style="margin:20px 0"><a href="${escapar(link)}" style="display:inline-block;background:${
      botao.fundo
    };color:${botao.texto};${
      botao.borda
    }padding:10px 16px;border-radius:8px;text-decoration:none">${escapar(rotulo)}</a></p>`,
    `<p style="margin:0 0 8px;color:#555">Ou copie e cole este endereço no navegador:</p>`,
    `<p style="margin:0 0 24px;word-break:break-all;overflow-wrap:anywhere;word-wrap:break-word;color:#555">${escapar(
      link
    )}</p>`
  ].join("");
}

/**
 * Escapa texto para interpolar com segurança no HTML do e-mail. Cobre `'` além de `"` (0015):
 * o template hoje só usa aspas duplas em atributo, mas a faixa de identidade adicionou vários
 * atributos novos — fechar a categoria custa uma linha e evita que uma edição futura com aspas
 * simples transforme o nome do estabelecimento em vetor de injeção.
 */
export function escapar(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

import type {
  EstadoSituacaoPagamento,
  MeioPagamento,
  OfertaPagamento,
  OpcaoPagamento,
  PagamentoResumo,
  PreviaCancelamento,
  SituacaoPagamento
} from "@aurea/contracts";
import { codigoErro, ehErroDeValidacao, horaLocalISO, mensagemDeErro, reais, statusErro } from "./format";

/**
 * As regras de TELA do pagamento online na reserva (agendamento/0029, T15), puras e testadas
 * (`pagamento.spec.ts`) — o `agendar` não tem testing-library, então a decisão mora aqui e as páginas
 * só a desenham.
 *
 * ⚠️ O front NUNCA calcula taxa: todo valor vem do servidor (a oferta do hold, a da situação). E o front
 * NUNCA dispensa o modo obrigatório: ele só OFERECE "pagar no local" quando o estado do servidor permite,
 * e o servidor decide de novo (`409 PAGAMENTO_OBRIGATORIO`).
 */

// ---------------------------------------------------------------------------
// Rótulos e valores

const ROTULO_MEIO: Record<MeioPagamento, string> = { cartao: "Cartão", pix: "Pix" };
/** No meio de uma frase ("Pago online · cartão · …"). O Pix é nome próprio. */
const NOME_MEIO: Record<MeioPagamento, string> = { cartao: "cartão", pix: "Pix" };

export function rotuloMeio(meio: MeioPagamento): string {
  return ROTULO_MEIO[meio];
}

export function nomeMeio(meio: MeioPagamento): string {
  return NOME_MEIO[meio];
}

/** "R$ 100,00 + R$ 5,61 de taxa de pagamento online = R$ 105,61" — valores do servidor. */
export function linhaValores(valorServicosCentavos: number, opcao: OpcaoPagamento): string {
  return `${reais(valorServicosCentavos)} + ${reais(opcao.taxaCentavos)} de taxa de pagamento online = ${reais(
    opcao.totalCentavos
  )}`;
}

/** O texto do botão de enviar: "Pagar R$ 105,61". */
export function textoBotaoPagar(opcao: OpcaoPagamento): string {
  return `Pagar ${reais(opcao.totalCentavos)}`;
}

/** A escolha na etapa de dados: um meio de pagar agora, ou pagar no local (só no opcional). */
export type EscolhaPagamento = MeioPagamento | "local";

/** As opções de pagar agora que ainda valem (o servidor pode ter tirado um meio: `MEIO_INDISPONIVEL`). */
export function opcoesDisponiveis(
  oferta: OfertaPagamento,
  meiosIndisponiveis: readonly MeioPagamento[] = []
): OpcaoPagamento[] {
  return oferta.opcoes.filter((o) => !meiosIndisponiveis.includes(o.meio));
}

/**
 * Pré-seleção: NENHUMA no opcional (a pessoa escolhe entre pagar no local e pagar agora — escolher por
 * ela seria empurrar uma cobrança); no obrigatório, o único meio quando só houver um.
 */
export function preSelecao(
  oferta: OfertaPagamento | null,
  meiosIndisponiveis: readonly MeioPagamento[] = []
): EscolhaPagamento | null {
  if (!oferta || oferta.modo === "opcional") return null;
  const opcoes = opcoesDisponiveis(oferta, meiosIndisponiveis);
  return opcoes.length === 1 ? opcoes[0]!.meio : null;
}

// ---------------------------------------------------------------------------
// Situação (tela de retorno)

/** Estados em que nada mais muda para a tela: o pendente é apagado e o polling para. */
export const ESTADOS_FINAIS: readonly EstadoSituacaoPagamento[] = [
  "confirmada",
  "nao_concluido",
  "devolvido",
  "cancelada"
];

export function ehEstadoFinal(situacao: EstadoSituacaoPagamento | undefined): boolean {
  return !!situacao && ESTADOS_FINAIS.includes(situacao);
}

/**
 * O que a tela diz quando não dá para saber (sem storage, `402`, polling esgotado). Quem confirma, nesses
 * casos, é o servidor (webhook/job), e o e-mail de confirmação sai como sempre.
 */
export const MENSAGEM_CONFIRMACAO_POR_EMAIL =
  "Se você concluiu o pagamento, a confirmação chega no seu e-mail.";

export interface TextoSituacao {
  titulo: string;
  texto: string;
}

/** " de R$ 102,22" quando o total é conhecido; "" quando não há sessão (nulo). */
function deTotal(total: number | null): string {
  return total != null ? ` de ${reais(total)}` : "";
}

/**
 * Os textos de cada situação. `meio`/`totalCentavos` podem vir nulos (sem sessão, ou confirmada no
 * local): o texto se vira sem eles.
 */
export function textoSituacao(
  s: Pick<SituacaoPagamento, "situacao" | "meio" | "totalCentavos">,
  opcoes: { retornoConcluido?: boolean; esgotado?: boolean } = {}
): TextoSituacao {
  switch (s.situacao) {
    case "aguardando_pagamento":
      if (opcoes.retornoConcluido) {
        return opcoes.esgotado
          ? { titulo: "Ainda não recebemos a confirmação", texto: MENSAGEM_CONFIRMACAO_POR_EMAIL }
          : { titulo: "Confirmando seu pagamento…", texto: "Isso costuma levar alguns segundos." };
      }
      return {
        titulo: "Pagamento não concluído",
        texto: "Seus horários continuam guardados por alguns minutos. Escolha como quer seguir."
      };
    case "aguardando_pix":
      return opcoes.esgotado
        ? { titulo: "Ainda não recebemos o Pix", texto: MENSAGEM_CONFIRMACAO_POR_EMAIL }
        : {
            titulo: "Aguardando a confirmação do Pix",
            texto: `Pague o Pix${deTotal(s.totalCentavos)} no app do seu banco. Assim que ele for confirmado, esta tela avança sozinha.`
          };
    case "confirmada":
      return { titulo: "Reserva confirmada", texto: "Abrindo a sua reserva…" };
    case "nao_concluido":
      return {
        titulo: "Pagamento não concluído",
        texto: "A reserva não foi confirmada e os horários voltaram a ficar livres. Você pode fazer uma nova reserva."
      };
    case "devolvido":
      return {
        titulo: "O valor foi devolvido",
        texto: `Não foi possível confirmar a reserva, e o valor${deTotal(s.totalCentavos)} foi devolvido integralmente${
          s.meio ? ` ${s.meio === "pix" ? "pelo Pix" : "no cartão"}` : ""
        }. Você pode fazer uma nova reserva.`
      };
    case "cancelada":
      return {
        titulo: "Reserva cancelada",
        texto: "Esta reserva foi cancelada. Se algum valor foi pago, ele é devolvido integralmente."
      };
  }
}

/** Texto de um erro ao CONSULTAR a situação. `402` ⇒ a confirmação chega por e-mail (o servidor segue). */
export function textoErroSituacao(erro: unknown): string {
  const status = statusErro(erro);
  if (status === 402) return MENSAGEM_CONFIRMACAO_POR_EMAIL;
  if (status === 404) return MENSAGEM_CONFIRMACAO_POR_EMAIL;
  return mensagemDeErro(erro);
}

// ---------------------------------------------------------------------------
// Polling da situação

/** Intervalo inicial e teto do recuo. */
export const POLLING_INICIAL_MS = 5_000;
export const POLLING_TETO_MS = 15_000;
/** Por quanto tempo vale perguntar: cartão confirma em segundos; o Pix tem a janela de 10 min do QR. */
export const LIMITE_POLLING_CARTAO_MS = 3 * 60 * 1000;
export const LIMITE_POLLING_PIX_MS = 10 * 60 * 1000;

export interface EstadoPolling {
  situacao: EstadoSituacaoPagamento | undefined;
  meio: MeioPagamento | null | undefined;
  /** A pessoa voltou do pagamento pelo "concluído" (`?retorno=concluido`). */
  retornoConcluido: boolean;
  /** Erro da ÚLTIMA consulta, se houve. */
  erro: unknown;
  /** Desde quando a tela está perguntando. */
  decorridoMs: number;
}

/** A tela deve perguntar em intervalo? Só em `aguardando_pix`, ou em `aguardando_pagamento` depois do "concluído". */
export function devePerguntar(situacao: EstadoSituacaoPagamento | undefined, retornoConcluido: boolean): boolean {
  return situacao === "aguardando_pix" || (situacao === "aguardando_pagamento" && retornoConcluido);
}

export function limitePolling(situacao: EstadoSituacaoPagamento | undefined, meio: MeioPagamento | null | undefined): number {
  return situacao === "aguardando_pix" || meio === "pix" ? LIMITE_POLLING_PIX_MS : LIMITE_POLLING_CARTAO_MS;
}

/** Passou do limite de perguntar (e a situação ainda pede pergunta)? A tela troca para "chega no e-mail". */
export function pollingEsgotado(e: Omit<EstadoPolling, "erro">): boolean {
  return devePerguntar(e.situacao, e.retornoConcluido) && e.decorridoMs >= limitePolling(e.situacao, e.meio);
}

/**
 * O `refetchInterval` da situação: 5 s, recuando linearmente até 15 s no primeiro minuto. `false` (para) em
 * estado final, em `4xx` (veredito: `402`, `404`, `429` não mudam perguntando mais rápido), fora das
 * situações que pedem pergunta, e depois do limite (3 min cartão, 10 min Pix). Erro de rede/`5xx` segue.
 */
export function intervaloPolling(e: EstadoPolling): number | false {
  const status = e.erro ? statusErro(e.erro) : undefined;
  if (status !== undefined && status >= 400 && status < 500) return false;
  if (e.erro && ehErroDeValidacao(e.erro)) return false;
  if (ehEstadoFinal(e.situacao)) return false;
  if (!devePerguntar(e.situacao, e.retornoConcluido)) return false;
  if (pollingEsgotado(e)) return false;
  const recuo = POLLING_INICIAL_MS + Math.floor(Math.max(0, e.decorridoMs) / 6);
  return Math.min(POLLING_TETO_MS, recuo);
}

// ---------------------------------------------------------------------------
// Saídas de um erro ao pagar (tabela erro × modo)

export type ModoOferta = OfertaPagamento["modo"];

export interface SaidasErroPagamento {
  mensagem: string;
  /** "Tentar de novo" (mesmo meio). */
  tentarDeNovo: boolean;
  /** "Confirmar e pagar no local". */
  pagarNoLocal: boolean;
  /** O servidor tirou este meio: some da lista. */
  meioIndisponivel: boolean;
  /** Erro nos dados (e-mail recusado, validação): a mensagem vai para junto do formulário. */
  voltarAosDados: boolean;
  /** A reserva não tem mais volta (prazo, teto, encerrada): recomeçar. */
  recomecar: boolean;
  /** Já existe um pagamento andando/pago: acompanhar pela tela de retorno. */
  acompanhar: boolean;
}

const NENHUMA: Omit<SaidasErroPagamento, "mensagem"> = {
  tentarDeNovo: false,
  pagarNoLocal: false,
  meioIndisponivel: false,
  voltarAosDados: false,
  recomecar: false,
  acompanhar: false
};

/**
 * Tabela de saídas de um erro ao PAGAR (T15, spec 11). `modo` é o do servidor (oferta do hold ou da
 * situação); `null` = não há cobrança online ligada (a oferta veio nula).
 *
 * - `409 PAGAMENTO_INDISPONIVEL` (a oferta ficou nula: estado do servidor, E4) ⇒ "Confirmar e pagar no
 *   local", também no obrigatório — o servidor dispensa, não a tela.
 * - `503` / `429` (passageiros: pagamento fora, muitas tentativas) ⇒ no OBRIGATÓRIO, só "tentar de novo";
 *   no opcional, "tentar de novo" ou "pagar no local". Oferecer o local no obrigatório faria do erro um jeito
 *   de não pagar (e o servidor recusaria de qualquer forma).
 * - `409 MEIO_INDISPONIVEL` ⇒ o meio sai da lista.
 * - `422 DADOS_RECUSADOS_PELO_PAGAMENTO` / validação ⇒ volta aos dados.
 * - prazo/teto/encerrado/expirado/inexistente ⇒ recomeçar.
 * - em processamento / já pago ⇒ acompanhar na tela de retorno.
 */
export function saidasDoErroAoPagar(erro: unknown, modo: ModoOferta | null): SaidasErroPagamento {
  const codigo = codigoErro(erro);
  const status = statusErro(erro);
  const mensagem = mensagemDeErro(erro);
  const localPermitido = modo !== "obrigatorio";

  if (ehErroDeValidacao(erro) || codigo === "VALIDATION_ERROR" || codigo === "DADOS_RECUSADOS_PELO_PAGAMENTO") {
    return { ...NENHUMA, mensagem, voltarAosDados: true };
  }
  if (codigo === "PAGAMENTO_INDISPONIVEL" && status === 409) {
    return {
      ...NENHUMA,
      mensagem: `${mensagem} Você pode confirmar a reserva e pagar no local.`,
      pagarNoLocal: true
    };
  }
  if (codigo === "MEIO_INDISPONIVEL") {
    return { ...NENHUMA, mensagem, meioIndisponivel: true };
  }
  if (
    codigo === "HOLD_EXPIRADO" ||
    codigo === "LIMITE_DE_TENTATIVAS" ||
    codigo === "PAGAMENTO_ENCERRADO" ||
    codigo === "RESERVA_NOT_FOUND"
  ) {
    return { ...NENHUMA, mensagem, recomecar: true };
  }
  if (codigo === "PAGAMENTO_EM_PROCESSAMENTO" || codigo === "PAGAMENTO_JA_CONFIRMADO") {
    return { ...NENHUMA, mensagem, acompanhar: true };
  }
  if (codigo === "PAGAMENTO_OBRIGATORIO") {
    // O servidor recusou o local: sobra pagar.
    return { ...NENHUMA, mensagem, tentarDeNovo: true };
  }
  if (status === 503 || status === 429 || status === undefined || (status !== undefined && status >= 500)) {
    // Passageiro (inclui rede: a resposta nem chegou).
    const texto =
      status === 503 && codigo === "PAGAMENTO_INDISPONIVEL"
        ? `${mensagem} Tente de novo em instantes.`
        : status === undefined
          ? "Não foi possível falar com o servidor. Confira sua conexão e tente de novo."
          : mensagem;
    return { ...NENHUMA, mensagem: texto, tentarDeNovo: true, pagarNoLocal: localPermitido };
  }
  // Qualquer outro veredito (402, 409 desconhecido…): tentar de novo; o local só onde o modo permite.
  return { ...NENHUMA, mensagem, tentarDeNovo: true, pagarNoLocal: localPermitido };
}

/**
 * Qual rota usar para "pagar no local": o `no-local` depois de QUALQUER tentativa de pagar que tenha
 * passado da validação (pode haver pagamento no servidor, e o `/confirmar` recusaria com
 * `PAGAMENTO_EM_ANDAMENTO`); o `/confirmar` para quem nunca tentou.
 */
export function rotaPagarNoLocal(tentouPagar: boolean): "no-local" | "confirmar" {
  return tentouPagar ? "no-local" : "confirmar";
}

/**
 * A tentativa de pagar "conta" como tentativa (a partir dela, o local é pelo `no-local`)? Não conta quando
 * o corpo nem saiu (zod no cliente) ou o servidor o recusou na validação (`400`): nada foi criado.
 */
export function contaComoTentativa(erro: unknown): boolean {
  if (ehErroDeValidacao(erro)) return false;
  return codigoErro(erro) !== "VALIDATION_ERROR";
}

/**
 * Depois de um erro do `no-local`: `409 PAGAMENTO_INEXISTENTE` quer dizer que a 1ª ida ao pagamento foi
 * recusada ANTES de criar o pagamento (ex.: a oferta ficou nula) — então o caminho é o `/confirmar`, com os
 * dados que a tela ainda tem em memória.
 */
export function noLocalCaiNoConfirmar(erro: unknown): boolean {
  return codigoErro(erro) === "PAGAMENTO_INEXISTENTE";
}

// ---------------------------------------------------------------------------
// Resumo do pagamento (página do token e Minhas reservas)

/**
 * Quanto volta (ou voltou), vindo do servidor (0030): o preço na devolução parcial do cliente, o total nos demais.
 * `valorDevolvidoCentavos` pode faltar numa api anterior à 0030 — aí é o total (o único caso que existia).
 */
function devolvido(p: PagamentoResumo): number {
  return p.valorDevolvidoCentavos ?? p.totalCentavos;
}

/** "Pago online · cartão · R$ 105,61 (inclui a taxa de pagamento online)" e afins. */
export function textoPagamentoResumo(p: PagamentoResumo): string {
  const base = `${nomeMeio(p.meio)} · ${reais(p.totalCentavos)}`;
  switch (p.situacao) {
    case "pago":
      return `Pago online · ${base} (inclui a taxa de pagamento online)`;
    case "reembolso_em_andamento":
    case "reembolso_falhou": // o cliente não tem o que fazer com "falhou": para ele, está andando.
      // 0030: o valor que VAI voltar (R$ 100,00), não o total pago (R$ 105,61).
      return `Devolução em andamento · ${reais(devolvido(p))} ${destinoDevolucao(p.meio)}`;
    case "reembolsado":
      return `Devolvido · ${base} devolvidos integralmente`;
    case "reembolsado_parcial": {
      // 0050 (AJ-8): na devolução de cortesia o estabelecimento pode devolver MENOS que o preço — aí "a taxa não volta"
      // daria a entender que só a taxa ficou; diz quanto não foi devolvido.
      const ficou = p.totalCentavos - devolvido(p);
      const resto =
        devolvido(p) < p.valorServicosCentavos
          ? `(${reais(ficou)} não foi devolvido)`
          : "(a taxa de pagamento online não volta)";
      return `Devolvido · ${reais(devolvido(p))} ${destinoDevolucao(p.meio)} ${resto}`;
    }
    case "sem_devolucao":
      return `Pago online · ${base} · cancelada fora do prazo de devolução, o valor não foi devolvido`;
    case "contestado":
      return `Pago online · ${base} · em contestação no seu banco ou cartão; a devolução segue por lá`;
  }
}

function destinoDevolucao(meio: MeioPagamento): string {
  return meio === "pix" ? "pelo Pix" : "no cartão";
}

/** Rótulo curto para a lista de "Minhas reservas". */
export function rotuloCurtoPagamento(p: PagamentoResumo): string {
  switch (p.situacao) {
    case "pago":
      return "Pago online";
    case "reembolso_em_andamento":
    case "reembolso_falhou":
      return "Devolução em andamento";
    case "reembolsado":
    case "reembolsado_parcial":
      return "Devolvido";
    case "sem_devolucao":
      return "Pago, sem devolução";
    case "contestado":
      return "Em contestação";
  }
}

/**
 * O cliente pode cancelar pela página do token? (0030)
 * - cancelada ⇒ não;
 * - já começou (0039: `jaComecou` do SERVIDOR — o relógio dele, não o do aparelho) ⇒ não;
 * - sem pagamento online ⇒ sim (como sempre);
 * - pago e confirmada ⇒ sim, quando o servidor mandou a PRÉVIA (é ela que mostra o que volta antes de confirmar).
 *   Sem prévia (api anterior à 0030, pagamento em andamento) ⇒ não, e a tela manda falar com o estabelecimento.
 */
export function clientePodeCancelar(
  status: string,
  pagamento: PagamentoResumo | null,
  cancelamento: PreviaCancelamento | null,
  jaComecou: boolean
): boolean {
  if (status === "cancelada") return false;
  if (jaComecou) return false;
  if (!pagamento) return true;
  // Pagamento já devolvido pelo lojista numa reserva ativa: cancela como uma reserva sem pagamento.
  if (pagamento.situacao !== "pago") return true;
  return cancelamento !== null;
}

/** 0039: a reserva já começou — o cancelamento acabou, e o caminho é o estabelecimento. */
export const MENSAGEM_RESERVA_JA_COMECOU =
  "Esta reserva já começou. Para qualquer ajuste, fale com o estabelecimento.";

export const MENSAGEM_CANCELAR_RESERVA_PAGA =
  "Esta reserva foi paga online. Para cancelar, fale com o estabelecimento.";

/** "09/10 às 09:00" — lido do ISO com offset do estabelecimento (sem `Intl`). */
export function quandoISO(iso: string): string {
  return `${iso.slice(8, 10)}/${iso.slice(5, 7)} às ${horaLocalISO(iso)}`;
}

/** O que o diálogo de cancelar diz ANTES de confirmar (0030, H5). Valores do servidor. */
export function textoPreviaCancelamento(
  previa: PreviaCancelamento,
  meio: MeioPagamento
): { mensagem: string; textoConfirmar: string } {
  switch (previa.tipo) {
    case "com_devolucao":
      return {
        mensagem:
          `Você recebe ${reais(previa.reembolsoCentavos)} de volta ${destinoDevolucao(meio)}. ` +
          (previa.taxaRetidaCentavos > 0
            ? `A taxa de pagamento online (${reais(previa.taxaRetidaCentavos)}) não é devolvida. `
            : "") +
          (previa.prazoAte ? `Prazo para cancelar com devolução: até ${quandoISO(previa.prazoAte)}. ` : "") +
          "O horário volta a ficar disponível e esta ação não pode ser desfeita.",
        textoConfirmar: `Cancelar e receber ${reais(previa.reembolsoCentavos)}`
      };
    case "fora_do_prazo":
      return {
        mensagem:
          (previa.prazoAte ? `O prazo para devolução terminou em ${quandoISO(previa.prazoAte)}. ` : "") +
          "Se cancelar, o valor não será devolvido. O horário volta a ficar disponível e esta ação não pode ser desfeita.",
        textoConfirmar: "Cancelar sem devolução"
      };
    case "contestado":
      return {
        mensagem:
          "Este pagamento está em contestação no seu banco ou cartão; a devolução segue por lá. " +
          "O horário volta a ficar disponível e esta ação não pode ser desfeita.",
        textoConfirmar: "Cancelar reserva"
      };
  }
}

/** A prévia com devolução cujo prazo já passou no relógio do aparelho: vale reler antes de abrir o diálogo. */
export function previaVencida(previa: PreviaCancelamento | null, agoraMs: number): boolean {
  return previa?.tipo === "com_devolucao" && previa.prazoAte !== null && agoraMs > Date.parse(previa.prazoAte);
}

/** A regra de devolução na escolha do meio (0030, H2): "Cancelando até 24 h antes, você recebe R$ 100,00 de volta". */
export function textoRegraDevolucao(devolucao: OfertaPagamento["devolucao"]): string | null {
  if (!devolucao) return null;
  const quando =
    devolucao.prazoHoras === 0 ? "até o horário do atendimento" : `até ${devolucao.prazoHoras} h antes do atendimento`;
  return (
    `Cancelando ${quando}, você recebe ${reais(devolucao.valorCentavos)} de volta; ` +
    "a taxa de pagamento online não é devolvida. Depois disso, o valor não volta."
  );
}

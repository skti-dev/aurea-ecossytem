import {
  calcularTaxaPagamentoOnline,
  type ItemPendenciaPagamento,
  type MeioPagamento,
  type ModoPagamentoOnline,
  type MotivoFalhaReembolso,
  type PagamentoResumo,
  type SituacaoPagamentoResumo,
  type ContestacaoResumo,
  type EventoHistoricoPagamento,
  type FiltroPagamentos,
  type MotivoContestacao,
  type MotivoReembolsoPagamento,
  type SituacaoContestacao
} from "@aurea/contracts";
import { diaCivilDoISO, horaDoISO, moedaBRL, rotuloDiaCivil } from "./horario";
import { nomeDoCliente } from "./nomeCliente";

/**
 * Textos do pagamento online na reserva (agendamento/0029) no painel. Pura, com `.spec.ts` — é o
 * padrão de teste do painel (não há teste de página).
 *
 * Linguagem leiga: o lojista não precisa saber o que é "sessão de Checkout", "refund" ou
 * "application fee". Precisa saber quanto o cliente paga, quanto ele recebe e o que fazer quando algo
 * não deu certo.
 */

// --- Modo de cobrança ------------------------------------------------------------------------------

/** Rótulo curto (select e modal de/para). `Record` de propósito: um modo novo não compila sem texto. */
export const ROTULO_MODO: Record<ModoPagamentoOnline, string> = {
  desligado: "Desligado",
  opcional: "Opcional",
  obrigatorio: "Obrigatório"
};

/** O que cada modo significa para o cliente. */
export const DESCRICAO_MODO: Record<ModoPagamentoOnline, string> = {
  desligado: "O cliente agenda e paga no local, como hoje.",
  opcional: "O cliente escolhe: pagar agora, com cartão ou Pix, ou pagar no local.",
  obrigatorio: "O cliente só confirma o horário pagando agora, com cartão ou Pix."
};

export const MODOS: readonly ModoPagamentoOnline[] = ["desligado", "opcional", "obrigatorio"];

/** Aviso E4: modo ligado, mas a conta de recebimento não pode cobrar. */
export const AVISO_PAGAMENTO_SUSPENSO =
  "O pagamento online está suspenso; seus clientes pagam no local até a conta voltar.";

/** Frase de E1: a taxa segue a tabela padrão, e a diferença para a tarifa real é do lojista. */
export const FRASE_DIFERENCA_TARIFA =
  "A taxa segue a tabela padrão do Stripe. Tarifas diferentes da tabela, como a de um cartão internacional, saem do seu recebimento.";

/** Conta ativa, mas sem Pix (o Pix do Stripe no Brasil é por convite, E5): o exemplo do Pix vale depois. */
export const NOTA_PIX_INATIVO =
  "O Pix só aparece para o cliente quando estiver ativo na sua conta do Stripe. Até lá, só cartão.";

export const NOTA_SO_DONO =
  "Só o responsável pela conta muda o pagamento online. Se precisar mudar, peça ao responsável pela conta.";

export const MOTIVO_SEM_CONTA =
  "Para ligar o pagamento online, a sua conta de recebimento precisa estar pronta para receber.";

export interface ApresentacaoCardPagamento {
  /** Só o dono troca o modo (E6). */
  podeEditar: boolean;
  /** Quais opções do `<select>` ficam habilitadas. "Desligado" SEMPRE (critério 3). */
  habilitado: Record<ModoPagamentoOnline, boolean>;
  /** Por que "Opcional"/"Obrigatório" estão desabilitados (com link para Recebimentos). */
  motivoDesabilitado: string | null;
  /** Para admin/operador. */
  notaPapel: string | null;
  /** E4. */
  avisoSuspenso: string | null;
}

/**
 * O card "Pagamento online" em Configurações. `podeCobrar` `undefined` = conta ainda carregando (ou
 * falhou): as opções que ligam ficam desabilitadas (o servidor confere de todo jeito), mas o aviso E4
 * não aparece — seria um alarme falso.
 */
export function apresentarCardPagamento({
  modo,
  podeCobrar,
  dono
}: {
  modo: ModoPagamentoOnline;
  podeCobrar: boolean | undefined;
  dono: boolean;
}): ApresentacaoCardPagamento {
  const liga = podeCobrar === true;
  return {
    podeEditar: dono,
    habilitado: { desligado: true, opcional: liga, obrigatorio: liga },
    motivoDesabilitado: dono && !liga ? MOTIVO_SEM_CONTA : null,
    notaPapel: dono ? null : NOTA_SO_DONO,
    avisoSuspenso: modo !== "desligado" && podeCobrar === false ? AVISO_PAGAMENTO_SUSPENSO : null
  };
}

/** Lê o valor do `<select>`; qualquer coisa fora dos três modos é ignorada. */
export function lerModo(valor: string): ModoPagamentoOnline | null {
  return (MODOS as readonly string[]).includes(valor) ? (valor as ModoPagamentoOnline) : null;
}

// --- Simulação (critério 4) --------------------------------------------------------------------------

export interface SimulacaoPagamento {
  precoCentavos: number;
  cartaoCentavos: number;
  pixCentavos: number;
  /** "Num serviço de R$ 100,00, o cliente paga R$ 105,61 no cartão ou R$ 102,22 no Pix." */
  texto: string;
  /** "Você recebe R$ 100,00." */
  voceRecebe: string;
}

/**
 * O exemplo do card, pela MESMA função que o servidor usa para cobrar (`calcularTaxaPagamentoOnline`
 * do contrato). O front não tem outra conta de taxa.
 */
export function simularPagamentoOnline(precoCentavos = 10000): SimulacaoPagamento {
  const cartao = calcularTaxaPagamentoOnline(precoCentavos, "cartao").totalCentavos;
  const pix = calcularTaxaPagamentoOnline(precoCentavos, "pix").totalCentavos;
  return {
    precoCentavos,
    cartaoCentavos: cartao,
    pixCentavos: pix,
    texto: `Num serviço de ${moedaBRL(precoCentavos)}, o cliente paga ${moedaBRL(cartao)} no cartão ou ${moedaBRL(pix)} no Pix.`,
    voceRecebe: `Você recebe ${moedaBRL(precoCentavos)}.`
  };
}

// --- Reserva paga ------------------------------------------------------------------------------------

export const ROTULO_MEIO: Record<MeioPagamento, string> = { cartao: "cartão", pix: "Pix" };

export type TomPagamento = "sucesso" | "neutro" | "aviso" | "erro";

const LINHA: Record<SituacaoPagamentoResumo, { rotulo: string; tom: TomPagamento }> = {
  pago: { rotulo: "Pago online", tom: "sucesso" },
  reembolso_em_andamento: { rotulo: "Devolução em andamento", tom: "neutro" },
  reembolsado: { rotulo: "Valor devolvido", tom: "neutro" },
  reembolso_falhou: { rotulo: "Devolução não feita: faça pelo seu painel do Stripe", tom: "erro" },
  // 0030
  reembolsado_parcial: { rotulo: "Devolvido ao cliente (a taxa não volta)", tom: "neutro" },
  sem_devolucao: { rotulo: "Pago, sem devolução (cancelado fora do prazo)", tom: "neutro" },
  contestado: { rotulo: "Contestado pelo cliente no banco/cartão", tom: "aviso" }
};

/**
 * O que volta (ou voltou) ao cliente (0030): o preço na devolução parcial, o total nos demais. Uma api anterior à
 * 0030 não manda o campo — aí é o total (o único caso que existia).
 */
function devolvido(p: PagamentoResumo): number {
  return p.valorDevolvidoCentavos ?? p.totalCentavos;
}

type ValoresDoPagamento = Pick<
  PagamentoResumo,
  "situacao" | "totalCentavos" | "valorServicosCentavos" | "valorDevolvidoCentavos"
>;

/**
 * O rótulo da situação com os valores (0050, AJ-8): numa devolução parcial MENOR que o preço (a cortesia), "a taxa não
 * volta" daria a entender que só a taxa ficou — aí o rótulo diz quanto não foi devolvido.
 */
export function rotuloDoPagamento(p: ValoresDoPagamento): string {
  if (
    p.situacao === "reembolsado_parcial" &&
    p.valorDevolvidoCentavos != null &&
    p.valorDevolvidoCentavos < p.valorServicosCentavos
  ) {
    return `Devolvido ao cliente (${moedaBRL(p.totalCentavos - p.valorDevolvidoCentavos)} não foi devolvido)`;
  }
  return LINHA[p.situacao].rotulo;
}

/** A linha do detalhe da reserva: "Pago online · R$ 105,61 · cartão" (e "· devolvido R$ 100,00" quando há). */
export function linhaPagamentoReserva(p: PagamentoResumo): { texto: string; tom: TomPagamento } {
  const { tom } = LINHA[p.situacao];
  const rotulo = rotuloDoPagamento(p);
  const temDevolucao = p.valorDevolvidoCentavos != null && p.valorDevolvidoCentavos !== p.totalCentavos;
  return {
    texto: `${rotulo} · ${moedaBRL(p.totalCentavos)} · ${ROTULO_MEIO[p.meio]}${
      temDevolucao ? ` · devolvido ${moedaBRL(devolvido(p))}` : ""
    }`,
    tom
  };
}

/** Rótulo curto de uma situação (lista de pagamentos). */
export function rotuloSituacaoPagamento(s: SituacaoPagamentoResumo): string {
  return LINHA[s].rotulo;
}

export function tomSituacaoPagamento(s: SituacaoPagamentoResumo): TomPagamento {
  return LINHA[s].tom;
}

// --- Contestação (0030, #137) ------------------------------------------------------------------------

const SITUACAO_CONTESTACAO: Record<SituacaoContestacao, string> = {
  consulta: "Consulta do banco",
  aberta: "Contestado",
  ganha: "Contestação ganha",
  perdida: "Contestação perdida",
  encerrada: "Contestação encerrada"
};

/** O selo "Contestado" (todos os papéis): só enquanto ela está aberta ou em consulta. */
export function seloContestacao(c: ContestacaoResumo | null | undefined): string | null {
  if (!c) return null;
  return c.situacao === "aberta" || c.situacao === "consulta" ? SITUACAO_CONTESTACAO[c.situacao] : null;
}

export function rotuloContestacao(c: ContestacaoResumo): string {
  return SITUACAO_CONTESTACAO[c.situacao];
}

/**
 * O que fazer com a contestação, em linguagem leiga. Para o dono, com o prazo do Stripe; para os outros papéis,
 * "avise o responsável pela conta".
 */
export function textoContestacao(c: ContestacaoResumo, dono: boolean): string {
  if (c.situacao === "aberta" || c.situacao === "consulta") {
    if (!dono) return "O cliente contestou este pagamento no banco ou cartão. Avise o responsável pela conta.";
    const prazo = c.prazoRespostaEm ? ` até ${dataCurtaISO(c.prazoRespostaEm)}` : "";
    return `O cliente contestou este pagamento no banco ou cartão. Responda pelo seu painel do Stripe${prazo}, enviando o que comprova o atendimento.`;
  }
  if (c.situacao === "ganha") return "A contestação foi decidida a seu favor: o valor ficou com você.";
  if (c.situacao === "perdida") return "A contestação foi decidida a favor do cliente: o banco devolveu o valor a ele.";
  return "A consulta do banco foi encerrada.";
}

/** "09/10" — lido do ISO com offset do estabelecimento (sem `Intl`). */
function dataCurtaISO(iso: string): string {
  return `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
}

/** O selo "Pago" no bloco da agenda: só enquanto o dinheiro está com o estabelecimento. */
export function reservaPaga(p: PagamentoResumo | null | undefined): boolean {
  return p?.situacao === "pago";
}

/**
 * O aviso ANTES de cancelar (critério 17). `null` quando a reserva não foi paga online (o texto de
 * hoje continua valendo).
 */
export function mensagemCancelamentoPago(p: PagamentoResumo | null | undefined): string | null {
  if (!p || p.situacao !== "pago") return null;
  // 0030 (H7): com contestação aberta o dinheiro já está com o banco — cancelar não devolve de novo.
  if (p.contestacao?.situacao === "aberta" || p.contestacao?.situacao === "perdida") {
    return "O cliente contestou este pagamento no banco ou cartão. Cancelar libera o horário, mas NÃO devolve o valor: a devolução segue pela contestação.";
  }
  return `O cliente pagou ${moedaBRL(p.totalCentavos)} online. Cancelar devolve o valor integral pelo Stripe. A tarifa que o Stripe cobrou nesse pagamento não volta para você.`;
}

/**
 * Reserva provisória no cancelamento (critério 19): o cliente pode estar na página de pagamento. Se
 * pagar mesmo assim, o valor volta (E3), e a tarifa do Stripe sai do recebimento do lojista.
 */
export const AVISO_CANCELAR_PROVISORIA =
  "Esta reserva é provisória, e o cliente pode estar pagando neste momento (um Pix já gerado não pode ser cancelado). Se ele pagar mesmo assim, o valor volta integralmente para ele, e a tarifa do Stripe sai do seu recebimento.";

export interface ToastResultado {
  tipo: "sucesso" | "info" | "erro";
  texto: string;
}

/** O toast depois de cancelar, pelo `pagamento` que a api devolve (critério 17). */
export function toastCancelamento(p: PagamentoResumo | null | undefined): ToastResultado {
  switch (p?.situacao) {
    case "reembolsado":
      return { tipo: "sucesso", texto: "Reserva cancelada e valor devolvido." };
    case "reembolso_em_andamento":
      return {
        tipo: "info",
        texto: `Reserva cancelada; a devolução de ${moedaBRL(devolvido(p))} está em andamento.`
      };
    case "contestado":
      return {
        tipo: "info",
        texto: "Reserva cancelada sem devolução: o pagamento está em contestação, e ela segue pelo banco."
      };
    case "reembolso_falhou":
      return {
        tipo: "erro",
        texto:
          "Reserva cancelada, mas o Stripe não conseguiu devolver o valor: faça o reembolso pelo seu painel do Stripe."
      };
    default:
      return { tipo: "sucesso", texto: "Reserva cancelada." };
  }
}

// --- Reembolsos com falha (critério 22) --------------------------------------------------------------

/** "1 reembolso precisa ser feito…" / "3 reembolsos precisam ser feitos…". */
export function textoAvisoReembolsos(n: number): string {
  return n === 1
    ? "1 reembolso precisa ser feito pelo seu painel do Stripe."
    : `${n} reembolsos precisam ser feitos pelo seu painel do Stripe.`;
}

export const NOTA_REEMBOLSOS_OUTROS_PAPEIS =
  "O Stripe não conseguiu devolver o valor a alguns clientes. Peça ao responsável pela conta para abrir a Agenda e resolver.";

const MOTIVO: Record<MotivoFalhaReembolso, string> = {
  saldo: "Faltou saldo na sua conta do Stripe para devolver.",
  conta_inacessivel: "Perdemos o acesso à sua conta do Stripe (ela foi desconectada).",
  recusado_pelo_stripe: "O Stripe recusou a devolução.",
  sem_resposta: "O Stripe não respondeu depois de várias tentativas.",
  // 0030 — a falha por contestação NÃO se resolve com "já devolvi" (rodada 2 do guard).
  contestada: "O cliente contestou o pagamento. Aguarde o resultado da contestação antes de devolver.",
  contestacao_perdida: "A contestação foi decidida a favor do cliente: o banco já devolveu o valor."
};

/** 0030: a falha por contestação espera a disputa — sem o botão "Já devolvi pelo Stripe". */
export function falhaAceitaDeclaracao(motivo: MotivoFalhaReembolso | null): boolean {
  return motivo !== "contestada" && motivo !== "contestacao_perdida";
}

// --- Prazo de devolução (0030, H1) -------------------------------------------------------------------

/** As opções do seletor do prazo (horas antes do atendimento). */
export const OPCOES_PRAZO_REEMBOLSO = [0, 2, 6, 12, 24, 48, 72, 168] as const;

export function rotuloPrazoReembolso(horas: number): string {
  if (horas === 0) return "Até o horário do atendimento";
  if (horas === 168) return "Até 7 dias antes";
  if (horas % 24 === 0 && horas >= 48) return `Até ${horas / 24} dias antes`;
  return `Até ${horas} ${horas === 1 ? "hora" : "horas"} antes`;
}

/**
 * A explicação do prazo, com o exemplo de R$ 100 pela MESMA conta do servidor: dentro do prazo volta o preço, a taxa
 * não; fora, nada; se o lojista cancelar, tudo volta (G1).
 */
export function explicacaoPrazoReembolso(horas: number): string {
  const { cartaoCentavos } = simularPagamentoOnline(10000);
  const taxa = cartaoCentavos - 10000;
  const quando = horas === 0 ? "até o horário do atendimento" : `até ${rotuloPrazoReembolso(horas).slice(4).toLowerCase()}`;
  return (
    `Se o cliente cancelar ${quando}, ele recebe de volta o valor do serviço (num serviço de ${moedaBRL(10000)}, ` +
    `${moedaBRL(10000)}); a taxa de pagamento online (${moedaBRL(taxa)} no cartão) não volta. Depois disso, nada ` +
    "volta. Se VOCÊ cancelar, o cliente recebe tudo de volta."
  );
}

// --- Lista e histórico de pagamentos (0030, T9) ------------------------------------------------------

export const ROTULO_FILTRO_PAGAMENTOS: Record<FiltroPagamentos, string> = {
  todos: "Todos",
  pago: "Pagos",
  devolvido: "Devolvidos",
  parcial: "Devolvidos em parte",
  em_andamento: "Devolução em andamento ou com falha",
  contestado: "Contestados"
};

export const FILTROS_PAGAMENTOS: readonly FiltroPagamentos[] = [
  "todos",
  "pago",
  "devolvido",
  "parcial",
  "em_andamento",
  "contestado"
];

const MOTIVO_REEMBOLSO: Record<MotivoReembolsoPagamento, string> = {
  cancelada_pelo_estabelecimento: "você cancelou a reserva",
  cancelada_pelo_cliente: "o cliente cancelou dentro do prazo",
  horario_indisponivel: "o pagamento chegou sem horário livre",
  valor_divergente: "o valor pago não conferiu",
  sessao_encerrada: "o pagamento chegou numa tentativa encerrada",
  estabelecimento_suspenso: "o estabelecimento estava suspenso",
  cortesia: "você devolveu por cortesia"
};

const MOTIVO_CONTESTACAO: Record<MotivoContestacao, string> = {
  fraudulent: "o cliente diz que não reconhece a compra",
  duplicate: "cobrança em duplicidade",
  product_not_received: "serviço não prestado",
  product_unacceptable: "serviço insatisfatório",
  credit_not_processed: "devolução não recebida",
  unrecognized: "compra não reconhecida",
  subscription_canceled: "assinatura cancelada",
  general: "motivo geral",
  outro: "outro motivo"
};

/** Uma linha do histórico, em linguagem leiga. */
export function textoEventoHistorico(e: EventoHistoricoPagamento): string {
  const valor = e.valorCentavos != null ? ` · ${moedaBRL(e.valorCentavos)}` : "";
  const meio = e.meio ? ` · ${ROTULO_MEIO[e.meio]}` : "";
  switch (e.tipo) {
    case "tentativa_criada":
      return `Cliente foi pagar${meio}${valor}`;
    case "pago":
      return `Pagamento aprovado${meio}${valor}`;
    case "tentativa_encerrada":
      return `Tentativa encerrada sem pagamento${meio}`;
    case "devolucao_pedida":
      return `Devolução pedida${valor}${e.motivoReembolso ? ` (${MOTIVO_REEMBOLSO[e.motivoReembolso]})` : ""}`;
    case "devolvido":
      return `Valor devolvido ao cliente${valor}`;
    case "devolucao_falhou":
      return `Devolução não feita${valor}${e.motivoFalha ? ` — ${MOTIVO[e.motivoFalha]}` : ""}`;
    case "devolucao_declarada":
      return `Você informou que devolveu pelo Stripe${valor}`;
    case "contestacao_aberta":
      return `Cliente contestou no banco/cartão${valor}${
        e.motivoContestacao ? ` (${MOTIVO_CONTESTACAO[e.motivoContestacao]})` : ""
      }`;
    case "contestacao_encerrada":
      return e.situacaoContestacao ? rotuloContestacao({ situacao: e.situacaoContestacao, prazoRespostaEm: null }) : "Contestação encerrada";
  }
}

export function textoMotivoFalha(motivo: MotivoFalhaReembolso | null): string {
  return motivo ? MOTIVO[motivo] : "O Stripe não informou o motivo.";
}

/** Uma linha da lista de reembolsos com falha, pronta para exibir. */
export function apresentarPendencia(item: ItemPendenciaPagamento): {
  cliente: string;
  quando: string;
  valor: string;
  motivo: string;
} {
  return {
    cliente: nomeDoCliente(item.consumidorNome) ?? "Cliente",
    quando: `${rotuloDiaCivil(diaCivilDoISO(item.inicio))} · ${horaDoISO(item.inicio)}`,
    // 0030: o que falta devolver (o preço na parcial do cliente — a taxa não volta).
    valor: `${moedaBRL(item.valorDevolverCentavos ?? item.totalCentavos)} · ${ROTULO_MEIO[item.meio]}`,
    motivo: textoMotivoFalha(item.motivo)
  };
}

/** O confirm do "Já devolvi pelo Stripe". */
export function mensagemConfirmarDevolucao(item: ItemPendenciaPagamento): string {
  const nome = nomeDoCliente(item.consumidorNome) ?? "o cliente";
  return `Confirme que você já devolveu ${moedaBRL(item.totalCentavos)} para ${nome} pelo seu painel do Stripe. Se a sua conta estiver conectada, conferimos lá antes de tirar o aviso.`;
}

/** O toast depois do "Já devolvi" (`reembolsoConferido` da api). */
export function toastReembolsoManual(conferido: boolean): string {
  return conferido
    ? "Encontramos a devolução no seu Stripe. Aviso resolvido."
    : "Registramos que você fez a devolução. Aviso resolvido.";
}

/** 409 REEMBOLSO_NAO_ENCONTRADO: a api não achou a devolução no Stripe do lojista. */
export const TEXTO_REEMBOLSO_NAO_ENCONTRADO =
  "Não achamos essa devolução no seu Stripe. Confira lá se o reembolso foi feito do valor total e tente de novo.";

// --- Devolução de cortesia (0050, #141) --------------------------------------------------------------

type PagamentoDaCortesia = Pick<
  PagamentoResumo,
  "situacao" | "contestacao" | "valorServicosCentavos" | "totalCentavos"
>;

/** O máximo que a cortesia devolve: o preço dos serviços, limitado ao total pago (C2). A taxa nunca. */
export function tetoCortesia(p: Pick<PagamentoResumo, "valorServicosCentavos" | "totalCentavos">): number {
  return Math.min(p.valorServicosCentavos, p.totalCentavos);
}

/**
 * O botão "Devolver ao cliente" aparece? Só para o DONO, num pagamento "Pago, sem devolução" (que só existe com a
 * reserva cancelada), sem NENHUMA contestação (AJ-2: a consulta sai `sem_devolucao` e o servidor recusaria) e com algo
 * a devolver (AJ-9). O servidor confere tudo de novo.
 */
export function podeDevolverCortesia(p: PagamentoDaCortesia | null | undefined, dono: boolean): boolean {
  if (!dono || !p) return false;
  return p.situacao === "sem_devolucao" && p.contestacao === null && tetoCortesia(p) >= 1;
}

/** O campo do valor: centavos válidos (1..teto) ou a mensagem curta sob o campo. */
export function validarValorCortesia(
  centavos: number,
  teto: number
): { ok: true } | { ok: false; mensagem: string } {
  if (!Number.isFinite(centavos)) return { ok: false, mensagem: "Valor inválido." };
  if (centavos < 1) return { ok: false, mensagem: "Informe um valor maior que zero." };
  if (centavos > teto) return { ok: false, mensagem: `O máximo é ${moedaBRL(teto)}.` };
  return { ok: true };
}

/** A dica sob o campo: o teto e a taxa que não volta. */
export function dicaValorCortesia(p: Pick<PagamentoResumo, "valorServicosCentavos" | "totalCentavos">): string {
  const teto = tetoCortesia(p);
  const taxa = p.totalCentavos - teto;
  return taxa > 0
    ? `Até ${moedaBRL(teto)} (o valor dos serviços). A taxa de pagamento online (${moedaBRL(taxa)}) não volta.`
    : `Até ${moedaBRL(teto)} (o valor dos serviços).`;
}

export const TEXTO_CORTESIA_CONTEXTO =
  "O cliente cancelou fora do prazo de devolução, então nada voltou automaticamente.";

export function textoCortesiaDestino(meio: MeioPagamento): string {
  return `O valor sai do seu saldo no Stripe e volta no ${meio === "pix" ? "Pix" : "cartão"} do cliente. Não dá para desfazer.`;
}

/** O toast depois de devolver, pelo resumo que a api devolve (critério 3). */
export function toastCortesia(p: PagamentoResumo, valorCentavos: number): ToastResultado {
  const valor = moedaBRL(valorCentavos);
  switch (p.situacao) {
    case "reembolsado_parcial":
    case "reembolsado":
      return { tipo: "sucesso", texto: `Devolução feita: ${valor} voltam para o cliente.` };
    case "reembolso_falhou":
      return {
        tipo: "erro",
        texto: "O Stripe não conseguiu fazer a devolução agora: faça pelo seu painel do Stripe."
      };
    default:
      return { tipo: "info", texto: `Devolução em andamento: ${valor} voltam para o cliente em breve.` };
  }
}

/** As recusas da api em linguagem leiga (critério 4); `null` = usar a mensagem do servidor. */
export function textoErroCortesia(codigo: string | undefined): string | null {
  switch (codigo) {
    case "DEVOLUCAO_INDISPONIVEL":
      return "Esta reserva não pode mais receber devolução pelo Aurea. A tela foi atualizada.";
    case "REEMBOLSO_EM_CONTESTACAO":
      return "Este pagamento teve contestação no banco ou cartão do cliente; a devolução segue por lá.";
    case "DEVOLUCAO_JA_FEITA_NO_STRIPE":
      return "Este pagamento já teve devolução pelo seu painel do Stripe. Se quiser devolver mais, faça por lá.";
    case "DEVOLUCAO_ACIMA_DO_PRECO":
      return "O valor passa do preço dos serviços.";
    default:
      return null;
  }
}

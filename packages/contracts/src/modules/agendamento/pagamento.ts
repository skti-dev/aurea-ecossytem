import { z } from "zod";

/**
 * Pagamento online na reserva (agendamento/0029, fatia 18b do épico #18).
 *
 * ⚠️ FOLHA: este arquivo só importa `zod`. O `index.ts` do módulo o reexporta e o `consumidor.ts` o
 * importa; se ele importasse o `index.ts` de volta, formaria o ciclo documentado no fim do `index.ts`
 * (avaliado antes da definição no bundle, e o build NÃO acusa). Os schemas de rota que precisam de
 * `TokenOpaco`/`ConfirmarReservaInput` moram no `index.ts`.
 */

/** Modo de cobrança do estabelecimento (D4). Só o dono muda (E6), e ligar exige `podeCobrar`. */
export const ModoPagamentoOnline = z.enum(["desligado", "opcional", "obrigatorio"]);
export type ModoPagamentoOnline = z.infer<typeof ModoPagamentoOnline>;

/** Meio de pagamento (D3). O Checkout de cada sessão é restrito a um só, porque a taxa depende dele. */
export const MeioPagamento = z.enum(["cartao", "pix"]);
export type MeioPagamento = z.infer<typeof MeioPagamento>;

/**
 * Tabela padrão do Stripe Brasil, conferida em 2026-09-25 (cartão nacional 3,99% + R$ 0,39; Pix 1,19%).
 * `bp` = pontos-base (1% = 100). A tarifa REAL é da conta do lojista (`fees.payer: "account"`, core/0020),
 * e a diferença para esta tabela é dele, para mais ou para menos (E1). Mudar a tabela = mudar `versao`.
 */
export const TABELA_TARIFAS_PAGAMENTO_ONLINE = {
  versao: "stripe-br-2026-09",
  /** 1% da plataforma, sobre o PREÇO (o que o lojista vende). */
  plataformaBp: 100,
  /** Mínimo por transação do Stripe em BRL, para cartão E Pix. */
  minimoCentavos: 50,
  /** Máximo do Pix por transação. */
  pixMaximoCentavos: 300000,
  meios: {
    cartao: { bp: 399, fixoCentavos: 39 },
    pix: { bp: 119, fixoCentavos: 0 }
  }
} as const;
export type TabelaTarifasPagamentoOnline = {
  versao: string;
  plataformaBp: number;
  minimoCentavos: number;
  pixMaximoCentavos: number;
  meios: Record<MeioPagamento, { bp: number; fixoCentavos: number }>;
};

/** Pix só quando o reembolso cabe na janela de 90 dias do Stripe (E5): último atendimento a até 80 dias. */
export const PIX_MAX_DIAS_ATE_ATENDIMENTO = 80;

export interface TaxaPagamentoOnline {
  /** `application_fee_amount`: o 1% da plataforma, arredondado para cima. */
  tarifaPlataformaCentavos: number;
  /** A linha "Taxa de pagamento online" = total − preço. */
  taxaCentavos: number;
  /** O que o cliente paga. */
  totalCentavos: number;
}

function divisaoParaCima(a: number, b: number): number {
  return Math.floor((a + b - 1) / b);
}

/**
 * D2 — o cliente paga a tarifa do Stripe daquele meio + o 1% da plataforma, e o lojista recebe o preço
 * cheio. Devolve o MENOR total T (inteiro, em centavos) com
 *
 *     T − (⌈T·bp/10⁴⌉ + fixo) − plataforma ≥ preço
 *
 * A tarifa do Stripe é estimada com TETO (a favor do lojista): pela tabela ele recebe `preço` ou
 * `preço + 1` centavo, nunca menos. Aritmética inteira do começo ao fim. Pura: o servidor calcula o valor
 * cobrado com ela, e o painel mostra o exemplo pela MESMA conta. O cliente nunca manda valor.
 */
export function calcularTaxaPagamentoOnline(
  precoCentavos: number,
  meio: MeioPagamento,
  tabela: TabelaTarifasPagamentoOnline = TABELA_TARIFAS_PAGAMENTO_ONLINE
): TaxaPagamentoOnline {
  if (!Number.isInteger(precoCentavos) || precoCentavos <= 0) {
    throw new RangeError("O preço precisa ser um inteiro positivo em centavos.");
  }
  const { bp, fixoCentavos } = tabela.meios[meio];
  const plataforma = divisaoParaCima(precoCentavos * tabela.plataformaBp, 10000);
  const liquido = (t: number) => t - (divisaoParaCima(t * bp, 10000) + fixoCentavos) - plataforma;

  let total = divisaoParaCima((precoCentavos + plataforma + fixoCentavos) * 10000, 10000 - bp);
  while (liquido(total) < precoCentavos) total++;
  while (total > 1 && liquido(total - 1) >= precoCentavos) total--;

  return { tarifaPlataformaCentavos: plataforma, taxaCentavos: total - precoCentavos, totalCentavos: total };
}

/**
 * Prazo de devolução quando o CLIENTE cancela uma reserva paga (agendamento/0030, H1): até quantas horas antes do
 * primeiro atendimento ele recebe o valor do serviço de volta (D6). 0 = até o horário do atendimento. Só o dono
 * muda, junto com o modo de cobrança; o `PUT /config` geral não toca.
 */
export const PRAZO_REEMBOLSO_HORAS = { padrao: 24, min: 0, max: 720 } as const;
export const PrazoReembolsoHoras = z
  .number()
  .int()
  .min(PRAZO_REEMBOLSO_HORAS.min)
  .max(PRAZO_REEMBOLSO_HORAS.max);

/** Uma forma de pagar agora, com os valores já calculados pelo servidor. */
export const OpcaoPagamento = z.object({
  meio: MeioPagamento,
  taxaCentavos: z.number().int().nonnegative(),
  totalCentavos: z.number().int().positive()
});
export type OpcaoPagamento = z.infer<typeof OpcaoPagamento>;

/**
 * A oferta de pagamento de uma reserva (T4 do plano). `null` no lugar dela = fluxo de hoje (modo
 * desligado, conta sem poder cobrar, preço zero, abaixo do mínimo). Recalculada pelo servidor em toda
 * ação; a que o agendar guardou do hold é só para exibir.
 */
export const OfertaPagamento = z.object({
  modo: z.enum(["opcional", "obrigatorio"]),
  valorServicosCentavos: z.number().int().positive(),
  opcoes: z.array(OpcaoPagamento).min(1).max(2),
  /**
   * 0030. OPCIONAL de propósito: o agendar faz `SituacaoPagamento.parse` (que contém a oferta), e uma api sem o
   * campo não pode quebrar a tela de retorno do pagamento.
   */
  devolucao: z
    .object({
      prazoHoras: z.number().int().min(0).max(720),
      valorCentavos: z.number().int().nonnegative()
    })
    .optional()
});
export type OfertaPagamento = z.infer<typeof OfertaPagamento>;

/**
 * O pagamento de uma reserva como as telas o mostram (página do token, Minhas reservas, painel). Nunca
 * carrega id do Stripe. Para o CLIENTE, `reembolso_falhou` sai como `reembolso_em_andamento` (ele não tem o
 * que fazer com "falhou"); para o PAINEL sai como está, e o lojista é orientado.
 */
export const SituacaoPagamentoResumo = z.enum([
  "pago",
  "reembolso_em_andamento",
  "reembolsado",
  "reembolso_falhou",
  // 0030 — devolução parcial do cliente (o preço volta, a taxa não).
  "reembolsado_parcial",
  // 0030 — reserva paga cancelada sem devolução (fora do prazo do lojista).
  "sem_devolucao",
  // 0030 — reserva paga cancelada com contestação aberta ou perdida: a devolução segue pelo banco/cartão.
  "contestado"
]);
export type SituacaoPagamentoResumo = z.infer<typeof SituacaoPagamentoResumo>;

/**
 * Contestação (chargeback/MED) de um pagamento (0030, H7). `consulta` = pré-disputa do banco (não bloqueia o
 * reembolso integral); `aberta` e `perdida` bloqueiam qualquer reembolso automático.
 */
export const SituacaoContestacao = z.enum(["consulta", "aberta", "ganha", "perdida", "encerrada"]);
export type SituacaoContestacao = z.infer<typeof SituacaoContestacao>;

export const ContestacaoResumo = z.object({
  situacao: SituacaoContestacao,
  prazoRespostaEm: z.string().datetime({ offset: true }).nullable()
});
export type ContestacaoResumo = z.infer<typeof ContestacaoResumo>;

export const PagamentoResumo = z.object({
  situacao: SituacaoPagamentoResumo,
  meio: MeioPagamento,
  valorServicosCentavos: z.number().int().nonnegative(),
  taxaCentavos: z.number().int().nonnegative(),
  totalCentavos: z.number().int().nonnegative(),
  /**
   * 0030 — quanto volta (ou voltou) ao cliente: em andamento, com falha ou concluída. `null` sem devolução. Na
   * parcial do cliente é o preço; nos demais motivos, o total.
   */
  valorDevolvidoCentavos: z.number().int().nonnegative().nullable(),
  /** 0030 — só na visão do PAINEL; o cliente recebe `null`. */
  contestacao: ContestacaoResumo.nullable()
});
export type PagamentoResumo = z.infer<typeof PagamentoResumo>;

/**
 * `PUT /modules/agendamento/config/pagamento-online` (só o dono). Desde a 0030 leva também o prazo de devolução
 * (ausente = mantém o gravado).
 */
export const DefinirPagamentoOnlineInput = z
  .object({ modo: ModoPagamentoOnline, prazoReembolsoHoras: PrazoReembolsoHoras.optional() })
  .strict();
export type DefinirPagamentoOnlineInput = z.infer<typeof DefinirPagamentoOnlineInput>;

/** Resposta do `PUT` do modo: só os campos, para o painel mesclar no cache da config. */
export const PagamentoOnlineDefinido = z.object({
  pagamentoOnline: ModoPagamentoOnline,
  prazoReembolsoHoras: PrazoReembolsoHoras
});
export type PagamentoOnlineDefinido = z.infer<typeof PagamentoOnlineDefinido>;

/** Motivo da falha de um reembolso, em código curto (o painel traduz). */
export const MotivoFalhaReembolso = z.enum([
  "saldo",
  "conta_inacessivel",
  "recusado_pelo_stripe",
  "sem_resposta",
  // 0030 — contestação aberta ou perdida: nenhum reembolso automático sai (H7). Ganha ⇒ a devolução volta a andar.
  "contestada",
  // 0030 — perdida: o cliente já recebeu pelo banco; fora das pendências.
  "contestacao_perdida"
]);
export type MotivoFalhaReembolso = z.infer<typeof MotivoFalhaReembolso>;

/**
 * `GET /modules/agendamento/pagamentos/pendencias`. A contagem vai para todos os papéis; os `itens`, só
 * para o dono (exposição mínima, como os `detalhes` da core/0020) — `[]` para os outros.
 */
export const ItemPendenciaPagamento = z.object({
  sessaoId: z.string().uuid(),
  consumidorNome: z.string().nullable(),
  inicio: z.string().datetime({ offset: true }),
  totalCentavos: z.number().int().nonnegative(),
  /** 0030 — o que falta devolver: o preço na parcial do cliente, o total nos demais. */
  valorDevolverCentavos: z.number().int().nonnegative(),
  meio: MeioPagamento,
  motivo: MotivoFalhaReembolso.nullable()
});
export type ItemPendenciaPagamento = z.infer<typeof ItemPendenciaPagamento>;

export const PendenciasPagamento = z.object({
  reembolsosComFalha: z.number().int().nonnegative(),
  itens: z.array(ItemPendenciaPagamento)
});
export type PendenciasPagamento = z.infer<typeof PendenciasPagamento>;

/** Máximo de itens na lista de pendências (a contagem traz o total). */
export const MAX_ITENS_PENDENCIAS_PAGAMENTO = 50;

/**
 * Hosts aceitos para o link de instruções do Pix (a fumaça F2 confirma; fora da lista, é omitido).
 * ⚠️ Validação por regex, e não por `URL`: o pacote de contratos não tem os tipos de DOM nem de Node.
 */
export const HOSTS_INSTRUCOES_PIX = ["stripe.com"] as const;

const RE_INSTRUCOES_PIX = /^https:\/\/(?:[a-z0-9-]+\.)*stripe\.com(?:[/?#]|$)/i;
const RE_CHECKOUT = /^https:\/\/checkout\.stripe\.com(?:[/?#]|$)/i;

export function urlInstrucoesPixValida(url: string): boolean {
  return RE_INSTRUCOES_PIX.test(url);
}

/** A URL de uma sessão de Checkout: `https://checkout.stripe.com/...`, nada mais (redirecionamento aberto). */
export function urlCheckoutValida(url: string): boolean {
  return RE_CHECKOUT.test(url);
}

// ---------------------------------------------------------------------------------------------------------
// agendamento/0030 — cancelamento pelo cliente, lista e histórico de pagamentos

/** A regra de devolução que o cliente vê ANTES de pagar (0030, H2): o prazo e quanto volta (o preço). */
export const DevolucaoPagamento = z.object({
  prazoHoras: PrazoReembolsoHoras,
  valorCentavos: z.number().int().nonnegative()
});
export type DevolucaoPagamento = z.infer<typeof DevolucaoPagamento>;

/**
 * Prévia do cancelamento de uma reserva PAGA, calculada no servidor (H5). Sai na leitura por token; o cancelar
 * leva de volta o `reembolsoCentavos` que a tela mostrou, e o servidor recusa se a conta dele der outro número.
 * `prazoAte` é ISO no fuso do estabelecimento (`null` em `contestado`).
 */
export const PreviaCancelamento = z.object({
  tipo: z.enum(["com_devolucao", "fora_do_prazo", "contestado"]),
  reembolsoCentavos: z.number().int().nonnegative(),
  taxaRetidaCentavos: z.number().int().nonnegative(),
  prazoAte: z.string().datetime({ offset: true }).nullable()
});
export type PreviaCancelamento = z.infer<typeof PreviaCancelamento>;

/** Teto do valor confirmado (R$ 100.000,00): só é comparado, nunca move dinheiro. */
export const MAX_REEMBOLSO_ESPERADO_CENTAVOS = 10_000_000;

/** `POST public/:slug/reservas/token/:token/cancelar`. Sem pagamento, o campo é ignorado. */
export const CancelarReservaPorTokenInput = z
  .object({
    reembolsoEsperadoCentavos: z.number().int().min(0).max(MAX_REEMBOLSO_ESPERADO_CENTAVOS).optional()
  })
  .strict();
export type CancelarReservaPorTokenInput = z.infer<typeof CancelarReservaPorTokenInput>;

/**
 * 0050 — `POST /reservas/:reservaId/pagamento/devolver` (só o dono): a devolução de cortesia. O teto daqui é técnico;
 * o de verdade (o preço dos serviços, limitado ao total pago) é do servidor.
 */
export const DevolverCortesiaInput = z
  .object({ valorCentavos: z.number().int().min(1).max(MAX_REEMBOLSO_ESPERADO_CENTAVOS) })
  .strict();
export type DevolverCortesiaInput = z.infer<typeof DevolverCortesiaInput>;

/** Filtros da lista de pagamentos do painel (só o dono). "pago" e "contestado" se sobrepõem de propósito. */
export const FiltroPagamentos = z.enum(["todos", "pago", "devolvido", "parcial", "em_andamento", "contestado"]);
export type FiltroPagamentos = z.infer<typeof FiltroPagamentos>;

export const MAX_PAGINA_PAGAMENTOS = 500;
export const ITENS_POR_PAGINA_PAGAMENTOS = 20;

export const ListarPagamentosQuery = z
  .object({
    filtro: FiltroPagamentos.default("todos"),
    pagina: z.coerce.number().int().min(1).max(MAX_PAGINA_PAGAMENTOS).default(1)
  })
  .strict();
export type ListarPagamentosQuery = z.infer<typeof ListarPagamentosQuery>;

export const ItemPagamento = z.object({
  reservaId: z.string().uuid(),
  consumidorNome: z.string().nullable(),
  inicio: z.string().datetime({ offset: true }).nullable(),
  meio: MeioPagamento,
  totalCentavos: z.number().int().nonnegative(),
  /** 0050 — o preço dos serviços (teto da devolução de cortesia, junto com o total). */
  valorServicosCentavos: z.number().int().nonnegative(),
  valorDevolvidoCentavos: z.number().int().nonnegative().nullable(),
  situacao: SituacaoPagamentoResumo,
  contestacao: ContestacaoResumo.nullable()
});
export type ItemPagamento = z.infer<typeof ItemPagamento>;

export const PaginaPagamentos = z.object({ itens: z.array(ItemPagamento), temMais: z.boolean() });
export type PaginaPagamentos = z.infer<typeof PaginaPagamentos>;

/** Motivo de um reembolso pedido (espelho do enum do banco). */
export const MotivoReembolsoPagamento = z.enum([
  "cancelada_pelo_estabelecimento",
  "cancelada_pelo_cliente",
  "horario_indisponivel",
  "valor_divergente",
  "sessao_encerrada",
  "estabelecimento_suspenso",
  /** 0050 — o dono devolveu pelo painel uma reserva cancelada fora do prazo (valor escolhido, a taxa não volta). */
  "cortesia"
]);
export type MotivoReembolsoPagamento = z.infer<typeof MotivoReembolsoPagamento>;

/** `reason` da disputa no Stripe, numa lista fechada (o resto vira `outro`). */
export const MotivoContestacao = z.enum([
  "fraudulent",
  "duplicate",
  "product_not_received",
  "product_unacceptable",
  "credit_not_processed",
  "unrecognized",
  "subscription_canceled",
  "general",
  "outro"
]);
export type MotivoContestacao = z.infer<typeof MotivoContestacao>;

export const TipoEventoHistoricoPagamento = z.enum([
  "tentativa_criada",
  "pago",
  "tentativa_encerrada",
  "devolucao_pedida",
  "devolvido",
  "devolucao_falhou",
  "devolucao_declarada",
  "contestacao_aberta",
  "contestacao_encerrada"
]);
export type TipoEventoHistoricoPagamento = z.infer<typeof TipoEventoHistoricoPagamento>;

export const EventoHistoricoPagamento = z.object({
  quando: z.string().datetime({ offset: true }),
  tipo: TipoEventoHistoricoPagamento,
  meio: MeioPagamento.nullable(),
  valorCentavos: z.number().int().nonnegative().nullable(),
  motivoReembolso: MotivoReembolsoPagamento.nullable(),
  motivoFalha: MotivoFalhaReembolso.nullable(),
  motivoContestacao: MotivoContestacao.nullable(),
  situacaoContestacao: SituacaoContestacao.nullable()
});
export type EventoHistoricoPagamento = z.infer<typeof EventoHistoricoPagamento>;

/** `GET /modules/agendamento/reservas/:reservaId/pagamento/historico` (só o dono). Nenhum id do Stripe. */
export const HistoricoPagamento = z.object({ eventos: z.array(EventoHistoricoPagamento) });
export type HistoricoPagamento = z.infer<typeof HistoricoPagamento>;

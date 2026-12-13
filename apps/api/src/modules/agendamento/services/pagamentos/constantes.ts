/**
 * Números do pagamento online na reserva (agendamento/0029). Cada um vem de uma decisão do plano; a
 * referência está ao lado. Mudar um deles muda um critério de aceite.
 */

/** E2: no máximo 3 sessões de Checkout por reserva (tentar de novo, trocar de meio). */
export const MAX_SESSOES_POR_RESERVA = 3;

/** E2: nenhum prolongamento do hold passa de 75 min desde a primeira ida ao pagamento. */
export const PRAZO_MAXIMO_PAGAMENTO_MS = 75 * 60 * 1000;

/** `expires_at` da sessão: 31 min (o mínimo do Stripe é 30; 1 de folga contra relógio). */
export const DURACAO_SESSAO_MS = 31 * 60 * 1000;

/** QR do Pix: 10 min a partir da GERAÇÃO (a sessão conclui ao gerar o QR — P16). */
export const PIX_QR_SEGUNDOS = 600;

/** Reserva = sessão + QR do Pix gerado no último segundo + 2 min de margem (T5.6). */
export const MARGEM_RESERVA_ALEM_DA_SESSAO_MS = 12 * 60 * 1000;

/** Teto por IP (/64): 10 horários em 60 min, contando toda sessão nova (T5.8). */
export const TETO_HORARIOS_POR_IP = 10;
export const JANELA_IP_MS = 60 * 60 * 1000;

/** Disjuntor por estabelecimento: 200 sessões por hora (T5.7). NUNCA dispensa o obrigatório. */
export const DISJUNTOR_SESSOES_POR_TENANT = 200;
export const JANELA_DISJUNTOR_MS = 60 * 60 * 1000;

/**
 * 0037 (D2): piso do prazo devolvido ao hold depois de uma falha do `create` — o cliente ouviu "tente de novo" e precisa
 * de tempo para isso. O mesmo `HOLD_TTL_MS` de um hold novo: desistindo, o horário volta em ≤ 5 min, não em ~43.
 */
export const FOLGA_NOVA_TENTATIVA_MS = 5 * 60 * 1000;

/** A mesma URL é devolvida no "tentar de novo" se a sessão ainda valer por mais que isto. */
export const FOLGA_REUSO_URL_MS = 2 * 60 * 1000;

/** Cooldown da releitura pela situação (T9.2). */
export const COOLDOWN_SITUACAO_MS = 10 * 1000;

/**
 * Tetos por chamada ao Stripe. Cada um limita a INATIVIDADE do socket (`req.setTimeout`), não a duração da chamada. A
 * trava do pagamento é renovada enquanto o corpo roda (`comTrava`, agendamento/0033), então a soma deles não decide se
 * ela segura — decide quanto tempo os outros esperam (409/503). Pior caso estimado: o job, ~60 s (releitura + `expire`
 * + releitura + reembolso de até 5 chamadas).
 */
export const TIMEOUT_EXPIRE_MS = 4000;
export const TIMEOUT_CREATE_MS = 8000;
export const TIMEOUT_SITUACAO_MS = 3000;
export const TIMEOUT_JOB_MS = 8000;
export const TIMEOUT_REEMBOLSO_PAINEL_MS = 5000;

/** Job (T13): tamanho do lote por tipo e a folga depois do vencimento. */
export const LOTE_RECONCILIACAO = 50;
export const FOLGA_VENCIMENTO_MS = 2 * 60 * 1000;

/** Reembolso (T12): falhas genéricas antes de desistir, e a janela do Pix por saldo. */
export const MAX_TENTATIVAS_REEMBOLSO = 24;
export const JANELA_REEMBOLSO_POR_SALDO_MS = 85 * 24 * 60 * 60 * 1000;
export const ESPERA_FALHA_GENERICA_MS = 5 * 60 * 1000;
export const ESPERA_REEMBOLSO_PENDENTE_MS = 30 * 60 * 1000;

/** Espera crescente para o reembolso recusado por saldo: 1 h, 6 h, 24 h e, depois, diária. */
export function esperaPorSaldoMs(tentativa: number): number {
  const hora = 60 * 60 * 1000;
  if (tentativa <= 0) return hora;
  if (tentativa === 1) return 6 * hora;
  return 24 * hora;
}

/**
 * 0030 — Q1 do gate (Augusto, 2026-10-05): no cancelamento pelo CLIENTE dentro do prazo, o 1% da plataforma NÃO
 * volta (`refund_application_fee: false`). A taxa que o cliente perde É a tarifa do Stripe + o 1%; devolver o 1%
 * daria ~R$ 0,95 ao lojista, não ao cliente. O cancelamento pelo LOJISTA continua devolvendo (G1).
 */
export const DEVOLVE_TARIFA_NO_CANCELAMENTO_DO_CLIENTE = false;

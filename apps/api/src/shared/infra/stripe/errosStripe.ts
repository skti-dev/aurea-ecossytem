/**
 * Leitura defensiva dos erros do SDK do Stripe (agendamento/0029). O SDK expõe `type` (nome da classe,
 * ex. `StripeInvalidRequestError`), `rawType` (`invalid_request_error`), `code` e `param`; nenhum deles é
 * garantido, então tudo aqui tolera ausência.
 */
interface ErroStripeLido {
  type?: unknown;
  rawType?: unknown;
  code?: unknown;
  param?: unknown;
  message?: unknown;
}

function lido(erro: unknown): ErroStripeLido {
  return (erro && typeof erro === "object" ? erro : {}) as ErroStripeLido;
}

export function codigoStripe(erro: unknown): string | undefined {
  const c = lido(erro).code;
  return typeof c === "string" ? c : undefined;
}

export function paramStripe(erro: unknown): string | undefined {
  const p = lido(erro).param;
  return typeof p === "string" ? p : undefined;
}

/** `invalid_request_error`: o Stripe recusou os parâmetros (não é rede nem permissão). */
export function erroDeRequisicaoInvalida(erro: unknown): boolean {
  const e = lido(erro);
  return e.rawType === "invalid_request_error" || e.type === "StripeInvalidRequestError";
}

/** O Stripe recusou por um dado do CLIENTE (o e-mail), e não por configuração nossa (rodada 3, R3-4). */
export function erroDeDadosDoCliente(erro: unknown): boolean {
  const p = paramStripe(erro);
  return (
    erroDeRequisicaoInvalida(erro) &&
    (p === "customer_email" || p === "payment_intent_data[receipt_email]" || p === "payment_intent_data.receipt_email")
  );
}

/** Idempotency key reaproveitada com parâmetros diferentes, ou ainda em voo. */
export function erroDeIdempotencia(erro: unknown): boolean {
  const e = lido(erro);
  return e.type === "StripeIdempotencyError" || e.rawType === "idempotency_error";
}

/** Conta conectada inacessível (acesso revogado) — o mesmo código da core/0020. */
export function erroContaInacessivel(erro: unknown): boolean {
  return codigoStripe(erro) === "account_invalid";
}

/** O reembolso esbarrou no saldo da conta (dinheiro recém-pago ainda indisponível). */
export function erroDeSaldo(erro: unknown): boolean {
  const c = codigoStripe(erro);
  return c === "balance_insufficient" || c === "insufficient_funds";
}

/** Mensagem do Stripe para o LOG (nunca para o cliente). */
export function mensagemStripe(erro: unknown): string {
  const m = lido(erro).message;
  return typeof m === "string" ? m : String(erro);
}

/**
 * 0030: o Stripe recusou o reembolso porque a cobrança está em disputa (`charge_disputed`,
 * `refund_disputed_payment` — `PaymentIntents.d.ts`, `type Code`). Chega como `invalid_request_error`: o chamador
 * testa isto ANTES do ramo genérico.
 */
export function erroDeContestacao(erro: unknown): boolean {
  const c = codigoStripe(erro);
  return c === "charge_disputed" || c === "refund_disputed_payment";
}

/**
 * core/0039: o portal do Stripe recusou o fluxo direto de troca de plano (`flow_data.subscription_update`)
 * porque a configuração do portal não tem a troca de plano ligada. Só ISTO vira "abrir o portal comum".
 *
 * ⚠️ Estreito de propósito (H2 do guard): o Stripe usa o mesmo `param` em `flow_data…` para um `sub_` que não
 * existe mais e para assinatura de outro customer (`resource_missing`) — esses têm de SUBIR, não virar portal
 * comum calado. Exige: requisição inválida, NÃO `resource_missing`, `param` ausente ou no `flow_data`, e a mensagem
 * falando da CONFIGURAÇÃO do portal E do recurso desligado.
 *
 * O erro real (conferido no Stripe de teste em 2026-11-11) vem SEM `code` e SEM `param`: "This subscription cannot be
 * updated because the subscription update feature in the portal configuration is disabled." Por isso o `param` ausente
 * conta; um `param` fora do `flow_data` (outro campo do pedido) continua subindo.
 */
export function erroDeFluxoDoPortalIndisponivel(erro: unknown): boolean {
  if (!erroDeRequisicaoInvalida(erro)) return false;
  if (codigoStripe(erro) === "resource_missing") return false;
  const p = paramStripe(erro);
  if (p && !p.startsWith("flow_data")) return false;
  const m = mensagemStripe(erro).toLowerCase();
  const falaDaConfiguracao = m.includes("portal configuration") || m.includes("configuration");
  const desligado = m.includes("disabled") || m.includes("not enabled") || m.includes("not available");
  return falaDaConfiguracao && desligado;
}

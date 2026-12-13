import "dotenv/config";
import Stripe from "stripe";
import { calcularTaxaPagamentoOnline, type MeioPagamento } from "@aurea/contracts";
import { VERSAO_API_STRIPE } from "../src/shared/infra/stripe/StripeClient";
import { chaveDeProducao } from "../src/modules/agendamento/services/pagamentos/ambientePagamento";

/**
 * FUMAÇA DO PAGAMENTO NA RESERVA (agendamento/0029, tarefa A21) — confere, numa conta conectada de TESTE,
 * as premissas do Stripe que o repositório não consegue provar (P16–P20, P23, P25). NÃO toca o banco (o gate
 * de escritores de pagamento varre `scripts/` também). Cada passo imprime o que o Stripe respondeu.
 *
 *   pnpm --filter @aurea/api pagamentos:fumaca -- --conta acct_... --criar cartao [--preco 10000]
 *   pnpm --filter @aurea/api pagamentos:fumaca -- --conta acct_... --criar pix    [--preco 10000]
 *       F1/F2 — cria uma sessão de Checkout com EXATAMENTE os parâmetros de produção (plan T5.11) e
 *       imprime a URL. Pague no navegador (cartão de teste 4242 4242 4242 4242; no Pix, gere o QR).
 *
 *   pnpm --filter @aurea/api pagamentos:fumaca -- --conta acct_... --ler cs_...
 *       F1/F2 — relê a sessão (status, payment_status, PI, `next_action.pix_display_qr_code`) e, se pago,
 *       a cobrança: `balance_transaction.fee_details` (tarifa real e impostos, E1) e a `application_fee`.
 *
 *   pnpm --filter @aurea/api pagamentos:fumaca -- --conta acct_... --reembolsar pi_...
 *       F3/F5 — reembolso integral com `refund_application_fee: true` (como o `ReembolsarSessaoService`),
 *       imprimindo status, `failure_reason` e o CÓDIGO de erro. Rode logo depois de pagar para ver a recusa
 *       por saldo (F5) e de novo mais tarde; confira se a tarifa do Stripe voltou (P15).
 *
 *   pnpm --filter @aurea/api pagamentos:fumaca -- --conta acct_... --revogar cs_...
 *       F4 — numa sessão Pix com QR gerado: tenta `sessions.expire` e `paymentIntents.cancel` e imprime os
 *       erros (P25: esperado recusar os dois). Depois espere o QR vencer e rode `--ler` (esperado:
 *       `requires_payment_method`, e o evento `checkout.session.async_payment_failed`).
 *
 * agendamento/0030 (fatia 18c):
 *
 *   pnpm --filter @aurea/api pagamentos:fumaca -- --conta acct_... --reembolsar-parcial pi_... --valor 10000 [--com-tarifa]
 *       F6 — reembolso PARCIAL (o preço, como o cancelamento pelo cliente). Sem `--com-tarifa` usa
 *       `refund_application_fee: false` (Q1 do gate); com ele, `true`, para conferir o proporcional. Imprime o
 *       reembolso e o `amount_refunded` da `application_fee`. Use pagamentos diferentes para os dois casos.
 *
 *   pnpm --filter @aurea/api pagamentos:fumaca -- --conta acct_... --disputa pi_...
 *       F7 — pague antes com o cartão de teste que gera disputa (4000 0000 0000 0259). Lista as disputas da
 *       cobrança e imprime o PREFIXO do id, o status, o `payment_intent` e o prazo (P3/P4); depois tenta reembolsar
 *       a cobrança contestada e imprime o CÓDIGO de erro (P5: esperado `charge_disputed`).
 *
 * ⚠️ Recusa chave de PRODUÇÃO (qualquer uma que não seja `sk_test_`/`rk_test_`, a regra do T4.3).
 */
async function main(): Promise<void> {
  const chave = process.env.STRIPE_SECRET_KEY;
  if (!chave) sair("STRIPE_SECRET_KEY ausente.");
  if (chaveDeProducao(chave)) sair("Chave de PRODUÇÃO. A fumaça de pagamentos só roda em modo de teste.");

  const stripe = new Stripe(chave!, { apiVersion: VERSAO_API_STRIPE });
  const conta = argumento("--conta");
  if (!conta?.startsWith("acct_")) sair("Informe a conta conectada de teste: --conta acct_...");
  const opcoes: Stripe.RequestOptions = { stripeAccount: conta! };

  const criar = argumento("--criar");
  const ler = argumento("--ler");
  const reembolsar = argumento("--reembolsar");
  const revogar = argumento("--revogar");
  const parcial = argumento("--reembolsar-parcial");
  const disputa = argumento("--disputa");

  if (criar === "cartao" || criar === "pix") {
    await criarSessao(stripe, opcoes, criar, Number(argumento("--preco") ?? 10000));
  } else if (ler?.startsWith("cs_")) {
    await lerSessao(stripe, opcoes, ler);
  } else if (reembolsar?.startsWith("pi_")) {
    await reembolsarIntegral(stripe, opcoes, reembolsar);
  } else if (revogar?.startsWith("cs_")) {
    await tentarRevogar(stripe, opcoes, revogar);
  } else if (parcial?.startsWith("pi_")) {
    const valor = Number(argumento("--valor"));
    if (!Number.isInteger(valor) || valor <= 0) sair("Informe --valor em centavos (ex.: 10000).");
    await reembolsarParcial(stripe, opcoes, parcial, valor, process.argv.includes("--com-tarifa"));
  } else if (disputa?.startsWith("pi_")) {
    await lerDisputa(stripe, opcoes, disputa);
  } else {
    sair(
      "Uso: --criar cartao|pix | --ler cs_... | --reembolsar pi_... | --revogar cs_... | " +
        "--reembolsar-parcial pi_... --valor N [--com-tarifa] | --disputa pi_... (veja o cabeçalho)."
    );
  }
}

/** F6 (0030): reembolso parcial, com ou sem a devolução proporcional do 1%. */
async function reembolsarParcial(
  stripe: Stripe,
  opcoes: Stripe.RequestOptions,
  pi: string,
  valor: number,
  comTarifa: boolean
): Promise<void> {
  try {
    const r = await stripe.refunds.create(
      { payment_intent: pi, amount: valor, refund_application_fee: comTarifa, reason: "requested_by_customer" },
      opcoes
    );
    console.log(
      `reembolso parcial ${r.id}: status=${r.status} amount=${r.amount} refund_application_fee=${comTarifa} ` +
        `failure_reason=${r.failure_reason ?? "—"}`
    );
  } catch (erro) {
    const e = erro as { code?: string; type?: string; message?: string };
    console.log(`❌ reembolso parcial recusado: code=${e.code ?? "—"} type=${e.type ?? "—"} ${e.message ?? ""}`);
  }
  const completo = await stripe.paymentIntents.retrieve(pi, { expand: ["latest_charge.application_fee"] }, opcoes);
  const cobranca = typeof completo.latest_charge === "object" ? completo.latest_charge : null;
  const fee = cobranca && typeof cobranca.application_fee === "object" ? cobranca.application_fee : null;
  console.log(
    `   cobrança ${cobranca?.id}: amount_refunded=${cobranca?.amount_refunded} ` +
      `application_fee=${fee?.amount ?? "—"} devolvido_da_tarifa=${fee?.amount_refunded ?? "—"}`
  );
}

/** F7 (0030): disputas de uma cobrança — prefixo do id, status, PI, prazo — e a recusa do reembolso. */
async function lerDisputa(stripe: Stripe, opcoes: Stripe.RequestOptions, pi: string): Promise<void> {
  const lista = await stripe.disputes.list({ payment_intent: pi, limit: 10 }, opcoes);
  if (lista.data.length === 0) console.log("nenhuma disputa ainda (o Stripe leva alguns segundos para abrir).");
  for (const d of lista.data) {
    const piDaDisputa = typeof d.payment_intent === "string" ? d.payment_intent : d.payment_intent?.id;
    console.log(
      `disputa ${d.id} (prefixo ${d.id.split("_")[0]}_): status=${d.status} reason=${d.reason} amount=${d.amount} ` +
        `payment_intent=${piDaDisputa ?? "—"} due_by=${d.evidence_details?.due_by ?? "—"}`
    );
  }
  try {
    const r = await stripe.refunds.create({ payment_intent: pi, reason: "requested_by_customer" }, opcoes);
    console.log(`⚠️ reembolso de cobrança contestada ACEITO: ${r.id} status=${r.status} (a P5 esperava recusa).`);
  } catch (erro) {
    const e = erro as { code?: string; type?: string; message?: string };
    console.log(`reembolso da contestada recusou: code=${e.code ?? "—"} type=${e.type ?? "—"} ${e.message ?? ""}`);
  }
}

async function criarSessao(
  stripe: Stripe,
  opcoes: Stripe.RequestOptions,
  meio: MeioPagamento,
  preco: number
): Promise<void> {
  const taxa = calcularTaxaPagamentoOnline(preco, meio);
  const expiresAt = Math.floor(Date.now() / 1000) + 31 * 60;
  const sessao = await stripe.checkout.sessions.create(
    {
      mode: "payment",
      locale: "pt-BR",
      expires_at: expiresAt,
      adaptive_pricing: { enabled: false },
      payment_method_types: [meio === "pix" ? "pix" : "card"],
      payment_method_options:
        meio === "pix"
          ? { pix: { expires_after_seconds: 600 } }
          : { card: { installments: { enabled: false } } },
      line_items: [
        { quantity: 1, price_data: { currency: "brl", unit_amount: preco, product_data: { name: "Serviço (fumaça)" } } },
        {
          quantity: 1,
          price_data: { currency: "brl", unit_amount: taxa.taxaCentavos, product_data: { name: "Taxa de pagamento online" } }
        }
      ],
      payment_intent_data: { application_fee_amount: taxa.tarifaPlataformaCentavos, receipt_email: "fumaca@exemplo.com" },
      customer_email: "fumaca@exemplo.com",
      metadata: { fumaca: "0029" },
      success_url: "https://example.com/pagamento?retorno=concluido",
      cancel_url: "https://example.com/pagamento?retorno=cancelado"
    },
    opcoes
  );
  console.log(`✅ Sessão ${meio}: ${sessao.id}`);
  console.log(`   total ${taxa.totalCentavos} (preço ${preco} + taxa ${taxa.taxaCentavos}); 1% = ${taxa.tarifaPlataformaCentavos}`);
  console.log(`   url: ${sessao.url}`);
}

async function lerSessao(stripe: Stripe, opcoes: Stripe.RequestOptions, id: string): Promise<void> {
  const s = await stripe.checkout.sessions.retrieve(id, { expand: ["payment_intent"] }, opcoes);
  const pi = typeof s.payment_intent === "object" ? s.payment_intent : null;
  console.log(`sessão ${s.id}: status=${s.status} payment_status=${s.payment_status} amount_total=${s.amount_total} ${s.currency}`);
  if (pi) {
    console.log(`   PI ${pi.id}: status=${pi.status} application_fee_amount=${pi.application_fee_amount}`);
    const qr = pi.next_action?.pix_display_qr_code;
    if (qr) {
      console.log(`   pix: expires_at=${qr.expires_at ?? "—"} hosted_instructions_url=${qr.hosted_instructions_url ?? "—"}`);
    }
    if (pi.status === "succeeded") {
      const completo = await stripe.paymentIntents.retrieve(
        pi.id,
        { expand: ["latest_charge.balance_transaction"] },
        opcoes
      );
      const cobranca = typeof completo.latest_charge === "object" ? completo.latest_charge : null;
      const bt =
        cobranca && typeof cobranca.balance_transaction === "object" ? cobranca.balance_transaction : null;
      console.log(`   cobrança ${cobranca?.id}: application_fee=${JSON.stringify(cobranca?.application_fee)}`);
      if (bt) {
        console.log(`   líquido=${bt.net} tarifa=${bt.fee}`);
        for (const f of bt.fee_details) console.log(`     - ${f.type}: ${f.amount} (${f.description ?? ""})`);
      }
    }
  }
}

async function reembolsarIntegral(stripe: Stripe, opcoes: Stripe.RequestOptions, pi: string): Promise<void> {
  try {
    const r = await stripe.refunds.create(
      { payment_intent: pi, refund_application_fee: true, reason: "requested_by_customer" },
      opcoes
    );
    console.log(`reembolso ${r.id}: status=${r.status} failure_reason=${r.failure_reason ?? "—"} amount=${r.amount}`);
  } catch (erro) {
    const e = erro as { code?: string; type?: string; message?: string };
    console.log(`❌ reembolso recusado: code=${e.code ?? "—"} type=${e.type ?? "—"} ${e.message ?? ""}`);
  }
  const lista = await stripe.refunds.list({ payment_intent: pi, limit: 10 }, opcoes);
  for (const r of lista.data) console.log(`   - ${r.id} ${r.status} ${r.amount} ${r.failure_reason ?? ""}`);
}

async function tentarRevogar(stripe: Stripe, opcoes: Stripe.RequestOptions, id: string): Promise<void> {
  try {
    await stripe.checkout.sessions.expire(id, {}, opcoes);
    console.log("⚠️ sessions.expire ACEITOU (a P25 esperava recusa numa sessão com QR gerado).");
  } catch (erro) {
    const e = erro as { code?: string; message?: string };
    console.log(`sessions.expire recusou: code=${e.code ?? "—"} ${e.message ?? ""}`);
  }
  const s = await stripe.checkout.sessions.retrieve(id, {}, opcoes);
  const pi = typeof s.payment_intent === "string" ? s.payment_intent : s.payment_intent?.id;
  if (!pi) return console.log("sessão sem PaymentIntent.");
  try {
    await stripe.paymentIntents.cancel(pi, {}, opcoes);
    console.log("⚠️ paymentIntents.cancel ACEITOU (a P25 esperava recusa em PI de Checkout).");
  } catch (erro) {
    const e = erro as { code?: string; message?: string };
    console.log(`paymentIntents.cancel recusou: code=${e.code ?? "—"} ${e.message ?? ""}`);
  }
}

function argumento(nome: string): string | undefined {
  const i = process.argv.indexOf(nome);
  return i === -1 ? undefined : process.argv[i + 1];
}

function sair(mensagem: string): never {
  console.error(`❌ ${mensagem}`);
  process.exit(1);
}

main().catch((erro) => {
  console.error(erro);
  process.exit(1);
});

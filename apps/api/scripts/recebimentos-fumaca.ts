import "dotenv/config";
import Stripe from "stripe";
import { VERSAO_API_STRIPE } from "../src/shared/infra/stripe/StripeClient";

/**
 * FUMAÇA DO CONNECT (core/0020, tarefa A12) — confere, na conta de TESTE do Stripe, as premissas
 * que o repositório não consegue provar sozinho. NÃO toca o banco (não é escritor de
 * `conta_recebimento`; o gate de escritores varre `scripts/` também).
 *
 *   pnpm --filter @aurea/api recebimentos:fumaca
 *       Cria uma conta conectada de teste com EXATAMENTE os parâmetros de produção (plan T1),
 *       imprime o que o Stripe devolveu e uma URL de cadastro. Confere a P7 (a conta nasce com
 *       `card_payments` e aceita `account_onboarding`) e a P9 (Connect ativado na plataforma).
 *
 *   pnpm --filter @aurea/api recebimentos:fumaca --desconectada acct_...
 *       Tenta ler a conta e rodar `accounts.list({ limit: 1 })`, e imprime o CÓDIGO de cada erro.
 *       Confere a P15: desconecte uma conta de teste pelo Stripe e rode isto duas vezes — com a
 *       chave normal (esperado: `account_invalid` na conta e a listagem OK ⇒ seria marcada) e com
 *       uma chave RESTRITA sem permissão de Connect (esperado: a listagem falha ⇒ nada marcado).
 *       Para a P10, use `stripe trigger account.application.deauthorized` com o endpoint Connect.
 *
 * ⚠️ Recusa `sk_live_`: isto cria contas conectadas de verdade.
 */
async function main(): Promise<void> {
  const chave = process.env.STRIPE_SECRET_KEY;
  if (!chave) {
    console.error("❌ STRIPE_SECRET_KEY ausente.");
    process.exit(1);
  }
  if (chave.startsWith("sk_live_") || chave.startsWith("rk_live_")) {
    console.error("❌ Chave de PRODUÇÃO. A fumaça do Connect só roda em modo de teste.");
    process.exit(1);
  }

  const stripe = new Stripe(chave, { apiVersion: VERSAO_API_STRIPE });
  const indice = process.argv.indexOf("--desconectada");

  if (indice !== -1) {
    const conta = process.argv[indice + 1];
    if (!conta?.startsWith("acct_")) {
      console.error("❌ Uso: recebimentos:fumaca --desconectada acct_...");
      process.exit(1);
    }
    await conferirDesconectada(stripe, conta);
    return;
  }

  await criarContaDeTeste(stripe);
}

async function criarContaDeTeste(stripe: Stripe): Promise<void> {
  const conta = await stripe.accounts.create({
    country: "BR",
    controller: {
      stripe_dashboard: { type: "full" },
      fees: { payer: "account" },
      losses: { payments: "stripe" },
      requirement_collection: "stripe"
    },
    metadata: { tenantId: "fumaca-0020" }
  });

  console.log("✅ Conta criada:", conta.id);
  console.log("   charges_enabled:", conta.charges_enabled, "| payouts_enabled:", conta.payouts_enabled);
  console.log("   details_submitted:", conta.details_submitted);
  console.log("   capabilities:", JSON.stringify(conta.capabilities ?? {}));
  console.log(
    "   requirements: currently_due =",
    conta.requirements?.currently_due?.length ?? 0,
    "| past_due =",
    conta.requirements?.past_due?.length ?? 0,
    "| disabled_reason =",
    conta.requirements?.disabled_reason ?? null
  );

  const link = await stripe.accountLinks.create({
    account: conta.id,
    type: "account_onboarding",
    refresh_url: "https://example.com/recebimentos?cadastro=expirado",
    return_url: "https://example.com/recebimentos?cadastro=retorno"
  });
  console.log("🔗 Cadastro hospedado (expira em minutos):", link.url);
  console.log(
    "   P7: confira acima se `card_payments` apareceu em capabilities; depois de completar o",
    "cadastro de teste, rode de novo a leitura pelo dashboard e veja charges_enabled = true."
  );
}

function codigo(erro: unknown): string {
  const e = erro as { type?: string; code?: string; message?: string };
  return `${e.type ?? "erro"} / code=${e.code ?? "(nenhum)"}`;
}

async function conferirDesconectada(stripe: Stripe, conta: string): Promise<void> {
  let leuConta = false;
  try {
    await stripe.accounts.retrieve(conta);
    leuConta = true;
    console.log("ℹ️  A conta AINDA é legível — ela não está desconectada da plataforma.");
  } catch (erro) {
    console.log("📭 Ler a conta falhou:", codigo(erro));
  }

  let listou = false;
  try {
    await stripe.accounts.list({ limit: 1 });
    listou = true;
    console.log("✅ accounts.list respondeu (a chave lê contas conectadas).");
  } catch (erro) {
    console.log("⛔ accounts.list falhou:", codigo(erro));
  }

  if (!leuConta) {
    console.log(
      listou
        ? "➡️  A api MARCARIA esta conta como sem acesso (reversível) — se o código acima for account_invalid."
        : "➡️  A api NÃO marcaria nada (confirmação falhou) — é o comportamento certo para chave restrita."
    );
  }
}

main().catch((erro) => {
  console.error("❌ Falhou:", codigo(erro));
  process.exit(1);
});

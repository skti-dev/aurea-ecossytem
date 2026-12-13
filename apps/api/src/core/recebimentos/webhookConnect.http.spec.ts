import "reflect-metadata";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import request from "supertest";
import crypto from "crypto";

/**
 * Teste HTTP do webhook CONNECT (core/0020), pela cadeia REAL do Express.
 *
 * A assinatura HMAC é montada com o algoritmo do Stripe, então a verificação exercitada é a real
 * (`constructEvent`). O SDK só é espionado onde sairia para a rede (`accounts.retrieve/list`).
 *
 * Trava: (a) nada passa sem a assinatura do segredo CONNECT — nem a do Billing; (b) o tenant sai do
 * nosso banco pelo `event.account`, e o corpo nunca vira escrita (a conta é RELIDA); (c) o B1 na
 * forma reversível; (d) idempotência que não engole evento, inclusive no timeout; (e) resposta
 * fixa; (f) o ledger do Billing intocado; (g) os dois webhooks não se atravessam (A14).
 */
const { SEGREDO_CONNECT, SEGREDO_BILLING, prismaMock, ledger, processadorFalso } = vi.hoisted(() => {
  const connect = "whsec_connect_0020";
  const billing = "whsec_billing_0020";
  process.env.STRIPE_SECRET_KEY = "sk_test_0020_webhook";
  process.env.STRIPE_WEBHOOK_SECRET = billing;
  process.env.STRIPE_CONNECT_WEBHOOK_SECRET = connect;

  const ledger = new Map<string, Record<string, unknown>>();
  return {
    SEGREDO_CONNECT: connect,
    SEGREDO_BILLING: billing,
    ledger,
    prismaMock: {
      contaRecebimento: {} as Record<string, unknown>,
      stripeConnectEvento: {
        create: vi.fn(async ({ data }: { data: { id: string } }) => {
          if (ledger.has(data.id)) throw Object.assign(new Error("dup"), { code: "P2002" });
          ledger.set(data.id, { ...data });
          return data;
        }),
        update: vi.fn(async ({ where, data }: { where: { id: string }; data: object }) => {
          ledger.set(where.id, { ...ledger.get(where.id), ...data });
          return {};
        }),
        delete: vi.fn(async ({ where }: { where: { id: string } }) => {
          ledger.delete(where.id);
          return {};
        })
      },
      stripeWebhookEvent: { create: vi.fn(), update: vi.fn(), delete: vi.fn() },
      tenant: { findUnique: vi.fn() },
      subscription: { findUnique: vi.fn(), update: vi.fn() },
      // agendamento/0029 — só o bloco "exceção de entitlement" usa (o processador REAL de pagamento).
      sessaoPagamento: { findFirst: vi.fn(), updateMany: vi.fn(), count: vi.fn() },
      pagamentoReserva: { findFirst: vi.fn(), updateMany: vi.fn() },
      reserva: { findFirst: vi.fn(), updateMany: vi.fn() },
      consumidor: { updateMany: vi.fn() },
      $transaction: vi.fn()
    },
    processadorFalso: { processar: vi.fn() }
  };
});

vi.mock("../../shared/infra/prisma/client", () => ({ prisma: prismaMock }));

import { container } from "../../container";
import { HoldStoreMemoria } from "../../shared/infra/contadores/HoldStoreMemoria";
import { FilaNotificacoesMemoria } from "../../modules/agendamento/services/notificacoes/FilaNotificacoesMemoria";
container.registerInstance("HoldStore", new HoldStoreMemoria());
container.registerInstance("FilaNotificacoes", new FilaNotificacoesMemoria());
container.registerInstance("PrismaClient", prismaMock);
// agendamento/0029 (T8): o processador de PAGAMENTO é do módulo; aqui, um falso — o core só entrega.
container.registerInstance("ProcessadorPagamentoConnect", processadorFalso);

import { createApp } from "../../app";
import { env } from "../../env";
import { obterStripe } from "../../shared/infra/stripe/StripeClient";
import { criarContaRecebimentoFalsa } from "../../shared/testing/contaRecebimentoFalsa";
import { ProcessarEventoConnectService } from "./services/ProcessarEventoConnectService";
import { ProcessarEventoStripeService } from "../billing/services/ProcessarEventoStripeService";
import { rateLimitWebhookConnect } from "./http/rateLimitWebhookConnect";
import { TIPOS_EVENTO_PAGAMENTO, type TipoEventoPagamento } from "./ProcessadorPagamentoConnect";
import { ProcessarEventoPagamentoService } from "../../modules/agendamento/services/pagamentos/ProcessarEventoPagamentoService";
import { AgendarNotificacaoService } from "../../modules/agendamento/services/notificacoes/AgendarNotificacaoService";
import { EntitlementsService } from "../subscriptions/services/EntitlementsService";

const app = createApp();
const ROTA = "/webhooks/stripe-connect";

function assinar(corpo: string, segredo = SEGREDO_CONNECT) {
  const quando = Math.floor(Date.now() / 1000);
  const hmac = crypto.createHmac("sha256", segredo).update(`${quando}.${corpo}`).digest("hex");
  return `t=${quando},v1=${hmac}`;
}

function enviar(evento: unknown, opcoes: { segredo?: string; rota?: string; header?: string } = {}) {
  const corpo = JSON.stringify(evento);
  return request(app)
    .post(opcoes.rota ?? ROTA)
    .set("Content-Type", "application/json")
    .set("stripe-signature", opcoes.header ?? assinar(corpo, opcoes.segredo))
    .send(corpo);
}

let seq = 0;
function evento(tipo: string, account: string | undefined, objeto: Record<string, unknown> = {}) {
  return {
    id: `evt_${++seq}_${Math.random().toString(36).slice(2)}`,
    type: tipo,
    created: Math.floor(Date.now() / 1000),
    ...(account ? { account } : {}),
    data: { object: { id: account ?? "x", ...objeto } }
  };
}

function contaLida(id: string, over: Record<string, unknown> = {}) {
  return {
    id,
    details_submitted: true,
    charges_enabled: false,
    payouts_enabled: false,
    capabilities: {},
    requirements: { currently_due: [], past_due: [], current_deadline: null, disabled_reason: null },
    lastResponse: { headers: { date: new Date().toUTCString() } },
    ...over
  };
}

const acessoRevogado = () => Object.assign(new Error("revogado"), { code: "account_invalid" });

let conta: ReturnType<typeof criarContaRecebimentoFalsa>;
let retrieve: ReturnType<typeof vi.fn>;
let listar: ReturnType<typeof vi.fn>;

beforeEach(async () => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
  ledger.clear();
  env.STRIPE_CONNECT_WEBHOOK_SECRET = SEGREDO_CONNECT;
  conta = criarContaRecebimentoFalsa();
  prismaMock.contaRecebimento = conta;
  conta.semear("t1", "acct_1", { cadastroEnviado: true });

  retrieve = vi.fn(async (id: string) => contaLida(id));
  listar = vi.fn(async () => ({ data: [] }));
  vi.spyOn(obterStripe().accounts, "retrieve").mockImplementation(retrieve as never);
  vi.spyOn(obterStripe().accounts, "list").mockImplementation(listar as never);

  await rateLimitWebhookConnect.resetKey("::ffff:127.0.0.1");
  await rateLimitWebhookConnect.resetKey("127.0.0.1");
  await rateLimitWebhookConnect.resetKey("::1");
});

const resultadoDe = (e: { id: string }) => ledger.get(e.id)?.resultado;

describe("INVARIANTE 3 — nada passa sem a assinatura do segredo CONNECT", () => {
  it("sem STRIPE_CONNECT_WEBHOOK_SECRET ⇒ 503 RECEBIMENTOS_INDISPONIVEL, sem banco", async () => {
    env.STRIPE_CONNECT_WEBHOOK_SECRET = undefined;
    const res = await enviar(evento("account.updated", "acct_1"));

    expect(res.status).toBe(503);
    expect(res.body.code).toBe("RECEBIMENTOS_INDISPONIVEL");
    expect(prismaMock.stripeConnectEvento.create).not.toHaveBeenCalled();
  });

  it("assinatura forjada ⇒ 400, sem banco", async () => {
    const res = await enviar(evento("account.updated", "acct_1"), { segredo: "whsec_do_atacante" });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("ASSINATURA_INVALIDA");
    expect(prismaMock.stripeConnectEvento.create).not.toHaveBeenCalled();
    expect(conta.updateMany).not.toHaveBeenCalled();
  });

  it("assinado com o segredo do BILLING ⇒ 400 (um segredo não valida o outro endpoint)", async () => {
    const res = await enviar(evento("account.updated", "acct_1"), { segredo: SEGREDO_BILLING });
    expect(res.status).toBe(400);
    expect(prismaMock.stripeConnectEvento.create).not.toHaveBeenCalled();
  });

  it("Content-Type que não é JSON ⇒ 400, nunca 500", async () => {
    const corpo = JSON.stringify(evento("account.updated", "acct_1"));
    const res = await request(app)
      .post(ROTA)
      .set("Content-Type", "text/plain")
      .set("stripe-signature", assinar(corpo))
      .send(corpo);
    expect(res.status).toBe(400);
  });
});

describe("INVARIANTE 1 — o tenant sai do nosso banco, e o corpo não vira escrita", () => {
  it("account.updated: relê a conta com teto de 4 s e aplica o RELIDO — o data.object é ignorado", async () => {
    const e = evento("account.updated", "acct_1", { charges_enabled: true, details_submitted: true });
    retrieve.mockImplementation(async (id: string) => contaLida(id, { charges_enabled: false }));

    const res = await enviar(e);

    expect(res.status).toBe(200);
    expect(retrieve).toHaveBeenCalledWith("acct_1", {}, { timeout: 4000, maxNetworkRetries: 0 });
    expect(conta.linhas.get("t1")?.cobrancasHabilitadas).toBe(false);
    expect(resultadoDe(e)).toBe("aplicado");
    expect(ledger.get(e.id)?.tenantId).toBe("t1");
  });

  it("capability.updated também relê", async () => {
    retrieve.mockImplementation(async (id: string) => contaLida(id, { capabilities: { pix_payments: "active" } }));
    await enviar(evento("capability.updated", "acct_1"));
    expect(conta.linhas.get("t1")?.pixAtivo).toBe(true);
  });

  it("conta relida com id DIFERENTE ⇒ conta_divergente, nada escrito", async () => {
    retrieve.mockImplementation(async () => contaLida("acct_de_outro", { charges_enabled: true }));
    const erro = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const e = evento("account.updated", "acct_1");

    const res = await enviar(e);

    expect(res.status).toBe(200);
    expect(resultadoDe(e)).toBe("conta_divergente");
    expect(conta.linhas.get("t1")?.cobrancasHabilitadas).toBe(false);
    expect(conta.linhas.get("t1")?.sincronizadoEm).toBeNull();
    erro.mockRestore();
  });

  it("acct_ desconhecido ⇒ sem_conta, 200, nada lido no Stripe nem escrito", async () => {
    const e = evento("account.updated", "acct_que_nao_e_nosso");
    const res = await enviar(e);

    expect(res.status).toBe(200);
    expect(resultadoDe(e)).toBe("sem_conta");
    expect(retrieve).not.toHaveBeenCalled();
    expect(conta.updateMany).not.toHaveBeenCalled();
  });

  it("evento SEM account (da própria plataforma, endpoint errado) ⇒ sem_conta", async () => {
    const e = evento("account.updated", undefined);
    await enviar(e);
    expect(resultadoDe(e)).toBe("sem_conta");
    expect(retrieve).not.toHaveBeenCalled();
  });
});

describe("desconexão", () => {
  it("account.application.deauthorized ⇒ desconectada (terminal); o evento seguinte é ignorado sem Stripe", async () => {
    const e = evento("account.application.deauthorized", "acct_1");
    await enviar(e);

    expect(resultadoDe(e)).toBe("desconectado");
    expect(conta.linhas.get("t1")?.desconectadaEm).toBeInstanceOf(Date);

    const depois = evento("account.updated", "acct_1");
    await enviar(depois);
    expect(resultadoDe(depois)).toBe("ignorado");
    expect(retrieve).not.toHaveBeenCalled();
  });

  it("(B1) account_invalid + accounts.list responde ⇒ marca SEM ACESSO, nunca desconectadaEm", async () => {
    retrieve.mockRejectedValue(acessoRevogado());
    const e = evento("account.updated", "acct_1");

    const res = await enviar(e);

    expect(res.status).toBe(200);
    expect(resultadoDe(e)).toBe("sem_acesso");
    expect(listar).toHaveBeenCalledWith({ limit: 1 }, { timeout: 4000, maxNetworkRetries: 0 });
    expect(conta.linhas.get("t1")?.semAcessoDesde).toBeInstanceOf(Date);
    expect(conta.linhas.get("t1")?.desconectadaEm).toBeNull();
  });

  it("(B1) account_invalid + accounts.list FALHA (chave restrita) ⇒ sem_acesso, NADA marcado", async () => {
    retrieve.mockRejectedValue(acessoRevogado());
    listar.mockRejectedValue(Object.assign(new Error("x"), { type: "StripePermissionError" }));
    const e = evento("account.updated", "acct_1");

    await enviar(e);

    expect(resultadoDe(e)).toBe("sem_acesso");
    expect(conta.linhas.get("t1")?.semAcessoDesde).toBeNull();
  });

  it("conta marcada sem acesso recebe account.updated e o retrieve LÊ ⇒ aplicado e a marca some", async () => {
    conta.semear("t1", "acct_1", { semAcessoDesde: new Date("2026-09-20T00:00:00.000Z") });
    const e = evento("account.updated", "acct_1");

    await enviar(e);

    expect(resultadoDe(e)).toBe("aplicado");
    expect(conta.linhas.get("t1")?.semAcessoDesde).toBeNull();
  });
});

describe("idempotência que não engole evento", () => {
  it("reentrega do mesmo event.id ⇒ 200 sem reprocessar", async () => {
    const e = evento("account.updated", "acct_1");
    await enviar(e);
    await enviar(e);

    expect(retrieve).toHaveBeenCalledTimes(1);
  });

  it("TIMEOUT da releitura ⇒ reivindicação DEVOLVIDA e erro propagado; a reentrega processa", async () => {
    retrieve.mockRejectedValueOnce(Object.assign(new Error("timeout"), { type: "StripeConnectionError" }));
    const erro = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const e = evento("account.updated", "acct_1");

    const primeira = await enviar(e);
    expect(primeira.status).toBe(500);
    expect(ledger.has(e.id)).toBe(false);

    const reentrega = await enviar(e);
    expect(reentrega.status).toBe(200);
    expect(resultadoDe(e)).toBe("aplicado");
    erro.mockRestore();
  });

  it("as DUAS chamadas lentas (retrieve e list) usam 4 s cada — pior caso 8 s", async () => {
    retrieve.mockRejectedValue(acessoRevogado());
    await enviar(evento("account.updated", "acct_1"));

    expect(retrieve.mock.calls[0]![2]).toEqual({ timeout: 4000, maxNetworkRetries: 0 });
    expect(listar.mock.calls[0]![1]).toEqual({ timeout: 4000, maxNetworkRetries: 0 });
  });

  it("tipo não tratado ⇒ ignorado, 200", async () => {
    const e = evento("payout.paid", "acct_1");
    const res = await enviar(e);
    expect(res.status).toBe(200);
    expect(resultadoDe(e)).toBe("ignorado");
  });
});

describe("exposição mínima e ledgers separados", () => {
  it("toda resposta é exatamente { recebido: true }, qualquer que seja o desfecho", async () => {
    const corpos = [
      (await enviar(evento("account.updated", "acct_1"))).body,
      (await enviar(evento("account.updated", "acct_1TESTE0000000002"))).body,
      (await enviar(evento("payout.paid", "acct_1"))).body
    ];
    for (const c of corpos) expect(c).toEqual({ recebido: true });
  });

  it("NENHUMA linha no ledger do Billing (sinal de saúde da 0013)", async () => {
    await enviar(evento("account.updated", "acct_1"));
    await enviar(evento("account.application.deauthorized", "acct_1"));
    expect(prismaMock.stripeWebhookEvent.create).not.toHaveBeenCalled();
    expect(prismaMock.stripeWebhookEvent.update).not.toHaveBeenCalled();
  });

  it("o payload não é persistido: o ledger guarda id, tipo, conta, tenant e resultado", async () => {
    const e = evento("account.updated", "acct_1");
    await enviar(e);
    expect(Object.keys(ledger.get(e.id)!).sort()).toEqual(["id", "resultado", "stripeContaId", "tenantId", "tipo"]);
  });
});

describe("A14 — os dois webhooks não se atravessam", () => {
  it("POST /webhooks/stripe-connect nunca chega ao processador do Billing", async () => {
    const billing = vi.spyOn(ProcessarEventoStripeService.prototype, "execute");
    await enviar(evento("account.updated", "acct_1"));
    expect(billing).not.toHaveBeenCalled();
  });

  it("POST /webhooks/stripe nunca chega ao processador do Connect", async () => {
    const connect = vi.spyOn(ProcessarEventoConnectService.prototype, "execute");
    prismaMock.stripeWebhookEvent.create.mockResolvedValue({});
    prismaMock.stripeWebhookEvent.update.mockResolvedValue({});
    prismaMock.tenant.findUnique.mockResolvedValue(null);

    const res = await enviar(evento("customer.subscription.updated", undefined, { customer: "cus_x" }), {
      rota: "/webhooks/stripe",
      segredo: SEGREDO_BILLING
    });

    expect(res.status).toBe(200);
    expect(connect).not.toHaveBeenCalled();
  });
});

describe("rate-limit por IP", () => {
  // 0029: 300/min (antes 100): os eventos de pagamento do dashboard do lojista chegam todos aqui.
  it("depois de 300 no minuto ⇒ 429", async () => {
    let ultimo = 0;
    for (let i = 0; i < 301; i++) {
      ultimo = (await enviar(evento("payout.paid", "acct_1"))).status;
    }
    expect(ultimo).toBe(429);
  });
});

/**
 * agendamento/0029 (T8, tarefa A16): os eventos de PAGAMENTO das contas conectadas. O core só resolve o tenant
 * pela conta, confere o prefixo do id amarrado ao tipo e ENTREGA ao processador do módulo (aqui, um falso);
 * nada mais do corpo é lido (só o id, e o `payment_intent` do `charge.refunded` como pré-filtro).
 */
describe("[0029] eventos de pagamento chegam ao processador do módulo", () => {
  const ID_POR_TIPO: Record<TipoEventoPagamento, string> = {
    "checkout.session.completed": "cs_test_1",
    "checkout.session.async_payment_succeeded": "cs_test_2",
    "checkout.session.async_payment_failed": "cs_test_3",
    "checkout.session.expired": "cs_test_4",
    "refund.updated": "re_1",
    "refund.failed": "pyr_1",
    "charge.refunded": "ch_1",
    // 0030 (#137)
    "charge.dispute.created": "dp_1",
    "charge.dispute.updated": "dp_2",
    "charge.dispute.closed": "du_3",
    "charge.dispute.funds_withdrawn": "dp_4",
    "charge.dispute.funds_reinstated": "dp_5"
  };

  beforeEach(() => {
    processadorFalso.processar.mockResolvedValue("pagamento_confirmado");
  });

  it("checkout.session.completed assinado, de conta conhecida ⇒ processador com o tenant DA CONTA e o id do objeto", async () => {
    // O corpo tenta apontar outro tenant pelos campos que o lojista controla: nada disso é lido.
    const e = evento("checkout.session.completed", "acct_1", {
      id: "cs_test_1",
      metadata: { tenantId: "t2", reservaId: "r-de-outro" },
      client_reference_id: "r-de-outro",
      amount_total: 1
    });

    const res = await enviar(e);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ recebido: true });
    expect(processadorFalso.processar).toHaveBeenCalledTimes(1);
    expect(processadorFalso.processar).toHaveBeenCalledWith({
      tenantId: "t1",
      stripeContaId: "acct_1",
      tipo: "checkout.session.completed",
      objetoId: "cs_test_1",
      paymentIntentDoCorpo: null,
      timeoutMs: 4000
    });
    expect(resultadoDe(e)).toBe("pagamento_confirmado");
    expect(ledger.get(e.id)?.tenantId).toBe("t1");
    // Pagamento não relê a CONTA.
    expect(retrieve).not.toHaveBeenCalled();
  });

  it("todos os tipos chegam (os sete da 0029 + os cinco de contestação da 0030), cada um com o seu prefixo", async () => {
    expect(Object.keys(ID_POR_TIPO).sort()).toEqual([...TIPOS_EVENTO_PAGAMENTO].sort());
    for (const tipo of TIPOS_EVENTO_PAGAMENTO) {
      processadorFalso.processar.mockClear();
      await enviar(evento(tipo, "acct_1", { id: ID_POR_TIPO[tipo] }));
      expect(processadorFalso.processar, tipo).toHaveBeenCalledWith(
        expect.objectContaining({ tenantId: "t1", tipo, objetoId: ID_POR_TIPO[tipo] })
      );
    }
  });

  it("charge.refunded leva o payment_intent do corpo SÓ como pré-filtro (e só se tiver cara de pi_)", async () => {
    await enviar(evento("charge.refunded", "acct_1", { id: "ch_1", payment_intent: "pi_123" }));
    expect(processadorFalso.processar.mock.calls[0]![0].paymentIntentDoCorpo).toBe("pi_123");

    processadorFalso.processar.mockClear();
    await enviar(evento("charge.refunded", "acct_1", { id: "ch_1", payment_intent: { id: "pi_obj" } }));
    expect(processadorFalso.processar.mock.calls[0]![0].paymentIntentDoCorpo).toBeNull();
  });

  it("[0030] charge.dispute.* leva o payment_intent do corpo SÓ como pré-filtro (e só se tiver cara de pi_)", async () => {
    await enviar(evento("charge.dispute.created", "acct_1", { id: "dp_1", payment_intent: "pi_123" }));
    expect(processadorFalso.processar.mock.calls[0]![0]).toMatchObject({
      tipo: "charge.dispute.created",
      objetoId: "dp_1",
      paymentIntentDoCorpo: "pi_123",
      tenantId: "t1"
    });

    processadorFalso.processar.mockClear();
    await enviar(evento("charge.dispute.closed", "acct_1", { id: "dp_1", payment_intent: "pi_1; drop" }));
    expect(processadorFalso.processar.mock.calls[0]![0].paymentIntentDoCorpo).toBeNull();
  });

  it("[0030] disputa de conta DESCONHECIDA ⇒ sem_conta, sem chamar o processador", async () => {
    const e = evento("charge.dispute.created", "acct_de_ninguem", { id: "dp_1", payment_intent: "pi_1" });
    const res = await enviar(e);
    expect(res.status).toBe(200);
    expect(resultadoDe(e)).toBe("sem_conta");
    expect(processadorFalso.processar).not.toHaveBeenCalled();
  });

  it.each([
    ["disputa com id de reembolso", "charge.dispute.created", "re_x"],
    ["disputa com id de cobrança", "charge.dispute.closed", "ch_x"],
    ["reembolso com id de disputa", "refund.updated", "dp_x"],
    ["checkout com id de reembolso", "checkout.session.completed", "re_x"],
    ["checkout com id de cobrança", "checkout.session.expired", "ch_x"],
    ["reembolso com id de checkout", "refund.updated", "cs_x"],
    ["cobrança com id de reembolso", "charge.refunded", "re_x"],
    ["id com caractere estranho", "checkout.session.completed", "cs_x;DROP"],
    ["id que não é string", "checkout.session.completed", 42]
  ])("prefixo trocado (%s) ⇒ ignorado, sem chamar o processador", async (_caso, tipo, id) => {
    const e = evento(tipo, "acct_1", { id });

    const res = await enviar(e);

    expect(res.status).toBe(200);
    expect(resultadoDe(e)).toBe("ignorado");
    expect(processadorFalso.processar).not.toHaveBeenCalled();
  });

  it("conta DESCONECTADA ⇒ ignorado, sem processador nem Stripe", async () => {
    conta.semear("t1", "acct_1", { cadastroEnviado: true, desconectadaEm: new Date("2026-09-20T00:00:00.000Z") });
    const e = evento("checkout.session.completed", "acct_1", { id: "cs_test_1" });

    await enviar(e);

    expect(resultadoDe(e)).toBe("ignorado");
    expect(processadorFalso.processar).not.toHaveBeenCalled();
    expect(retrieve).not.toHaveBeenCalled();
  });

  it("conta desconhecida ⇒ sem_conta, sem processador", async () => {
    const e = evento("checkout.session.completed", "acct_de_ninguem", { id: "cs_test_1" });
    await enviar(e);
    expect(resultadoDe(e)).toBe("sem_conta");
    expect(processadorFalso.processar).not.toHaveBeenCalled();
  });

  it("evento de PAGAMENTO no endpoint do Billing ⇒ ignorado ANTES do ledger, e nunca vira pagamento", async () => {
    const aviso = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const billing = vi.spyOn(ProcessarEventoStripeService.prototype, "execute");

    const res = await enviar(evento("checkout.session.completed", "acct_1", { id: "cs_test_1" }), {
      rota: "/webhooks/stripe",
      segredo: SEGREDO_BILLING
    });

    expect(res.status).toBe(200);
    expect(prismaMock.stripeWebhookEvent.create).not.toHaveBeenCalled();
    expect(billing).not.toHaveBeenCalled();
    expect(processadorFalso.processar).not.toHaveBeenCalled();
    expect(prismaMock.stripeConnectEvento.create).not.toHaveBeenCalled();
    aviso.mockRestore();
  });

  it("o processador lança (timeout do Stripe) ⇒ reivindicação DEVOLVIDA e a reentrega processa", async () => {
    const erro = vi.spyOn(console, "error").mockImplementation(() => undefined);
    processadorFalso.processar.mockRejectedValueOnce(
      Object.assign(new Error("timeout"), { type: "StripeConnectionError" })
    );
    const e = evento("checkout.session.completed", "acct_1", { id: "cs_test_1" });

    expect((await enviar(e)).status).toBe(500);
    expect(ledger.has(e.id)).toBe(false);
    expect((await enviar(e)).status).toBe(200);
    expect(resultadoDe(e)).toBe("pagamento_confirmado");
    erro.mockRestore();
  });
});

/**
 * agendamento/0029 (tarefa A20, spec §Invariantes 2): a EXCEÇÃO declarada. O webhook finaliza um pagamento
 * que o cliente JÁ fez mesmo com a assinatura do estabelecimento vencida — recusar deixaria o dinheiro sem
 * destino. Provado por COMPORTAMENTO, com o processador REAL: a assinatura está vencida no banco e o
 * `EntitlementsService` nunca é consultado.
 */
describe("[0029] exceção de entitlement: o webhook finaliza com a assinatura VENCIDA", () => {
  const S_ID = "77777777-7777-4777-8777-777777777777";
  const P_ID = "55555555-5555-4555-8555-555555555555";
  const R_ID = "33333333-3333-4333-8333-333333333333";
  // 0034: o confirmar ocupa a agenda — a transação lê os itens, toma a trava da ocupação e relê a sobreposição.
  const tx = {
    sessaoPagamento: { updateMany: vi.fn() },
    pagamentoReserva: { updateMany: vi.fn() },
    reserva: { updateMany: vi.fn() },
    reservaServico: { findMany: vi.fn(), findFirst: vi.fn() },
    $queryRaw: vi.fn()
  };

  beforeEach(() => {
    container.register("ProcessadorPagamentoConnect", { useClass: ProcessarEventoPagamentoService });

    prismaMock.subscription.findUnique.mockResolvedValue({
      status: "trial",
      trialEndsAt: new Date(Date.now() - 200 * 24 * 60 * 60 * 1000)
    });
    prismaMock.tenant.findUnique.mockResolvedValue({ status: "ativo" });
    const sessao = {
      id: S_ID,
      tenantId: "t1",
      pagamentoId: P_ID,
      status: "aberta",
      checkoutSessionId: "cs_test_1",
      stripeContaId: "acct_1",
      meio: "cartao",
      totalCentavos: 5305,
      tarifaPlataformaCentavos: 50,
      expiraEm: new Date(Date.now() + 20 * 60 * 1000)
    };
    prismaMock.sessaoPagamento.findFirst.mockImplementation(
      async (args: { where: Record<string, unknown>; select?: Record<string, boolean> }) =>
        args.select?.pagamentoId ? { pagamentoId: P_ID } : args.select?.id ? { id: S_ID } : sessao
    );
    prismaMock.pagamentoReserva.findFirst.mockResolvedValue({
      id: P_ID,
      tenantId: "t1",
      reservaId: R_ID,
      status: "em_andamento",
      motivoEncerramento: null,
      consumidorId: null,
      consumidorNome: "João",
      consumidorTelefone: "+5511999998888",
      consumidorEmail: "joao@exemplo.com"
    });
    prismaMock.reserva.findFirst.mockResolvedValue({
      id: R_ID,
      tenantId: "t1",
      status: "hold",
      expiraEm: new Date(Date.now() + 20 * 60 * 1000),
      itens: []
    });
    tx.sessaoPagamento.updateMany.mockResolvedValue({ count: 1 });
    tx.pagamentoReserva.updateMany.mockResolvedValue({ count: 1 });
    tx.reserva.updateMany.mockResolvedValue({ count: 1 });
    tx.reservaServico.findMany.mockResolvedValue([
      { profissionalId: "prof1", inicio: new Date(Date.now() + 86_400_000), fim: new Date(Date.now() + 90_000_000) }
    ]);
    tx.reservaServico.findFirst.mockResolvedValue(null);
    tx.$queryRaw.mockResolvedValue([{ ok: true }]);
    prismaMock.$transaction.mockImplementation(async (corpo: (t: typeof tx) => Promise<unknown>) => corpo(tx));
  });

  afterEach(() => {
    container.registerInstance("ProcessadorPagamentoConnect", processadorFalso);
  });

  it("checkout.session.completed ⇒ reserva confirmada, sem consultar a assinatura", async () => {
    const releitura = vi.spyOn(obterStripe().checkout.sessions, "retrieve").mockResolvedValue({
      id: "cs_test_1",
      status: "complete",
      payment_status: "paid",
      amount_total: 5305,
      currency: "brl",
      created: Math.floor(Date.now() / 1000),
      payment_intent: { id: "pi_1", status: "succeeded", application_fee_amount: 50 }
    } as never);
    const assertAtiva = vi.spyOn(EntitlementsService.prototype, "assertAtiva");
    const situacao = vi.spyOn(EntitlementsService.prototype, "situacao");
    const aoConfirmar = vi.spyOn(AgendarNotificacaoService.prototype, "aoConfirmar").mockResolvedValue(undefined);
    const e = evento("checkout.session.completed", "acct_1", { id: "cs_test_1" });

    const res = await enviar(e);

    expect(res.status).toBe(200);
    expect(resultadoDe(e)).toBe("pagamento_confirmado");
    // A sessão foi achada no NOSSO banco, pela conta do evento, antes do Stripe.
    expect(prismaMock.sessaoPagamento.findFirst.mock.calls[0]![0].where).toEqual({
      tenantId: "t1",
      stripeContaId: "acct_1",
      checkoutSessionId: "cs_test_1"
    });
    expect(releitura.mock.calls[0]![2]).toMatchObject({ stripeAccount: "acct_1" });
    expect(tx.reserva.updateMany.mock.calls[0]![0].data.status).toBe("confirmada");
    expect(aoConfirmar).toHaveBeenCalledWith("t1", R_ID);
    // A exceção: com a assinatura vencida no banco, o portão nunca foi perguntado.
    expect(assertAtiva).not.toHaveBeenCalled();
    expect(situacao).not.toHaveBeenCalled();
    expect(prismaMock.subscription.findUnique).not.toHaveBeenCalled();
  });
});

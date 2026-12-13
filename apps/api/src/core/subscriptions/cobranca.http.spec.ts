import "reflect-metadata";
import { describe, it, expect, beforeEach, vi } from "vitest";
import request from "supertest";
import jwt from "jsonwebtoken";
import { DIAS_GRACA } from "@aurea/contracts";

/**
 * Teste HTTP do checkout e do portal (0005), exercendo as cadeias REAIS.
 *
 * O que trava, em ordem de importância:
 *
 * (a) INVARIANTE 2 — a 3ª exceção ao `ensureEntitlement` é o PONTO da feature: estas rotas
 *     precisam responder com a assinatura VENCIDA, porque é exatamente aí que o lojista
 *     precisa pagar. Se alguém "corrigir a inconsistência" pendurando o gate, este arquivo
 *     quebra;
 * (b) INVARIANTE 1 — o tenant sai da sessão; `moduleKey` mandado no corpo é ignorado;
 * (c) o customer é REUSADO e gravado antes da sessão (nada de dois customers por tenant);
 * (d) a guarda contra cobrança duplicada (ajuste A2 do `critique.md`);
 * (e) fail-closed sem as chaves.
 */
const { prismaMock, stripeMock } = vi.hoisted(() => {
  process.env.STRIPE_SECRET_KEY = "sk_test_0005";
  /**
   * As TRÊS envs são fixadas aqui, não só a que os casos usam.
   *
   * `dotenv` não sobrescreve o que já está em `process.env`, e o bloco içado roda antes do
   * import de `env.ts` — então fixar aqui é o que impede o `.env` da máquina de quem roda os
   * testes de entrar na rede de bootstrap e mudar o resultado de um caso para outro dev.
   */
  process.env.STRIPE_PRICE_BASICO = "price_do_env_basico";
  process.env.STRIPE_PRICE_STANDARD = "price_do_env";
  process.env.STRIPE_PRICE_PREMIUM = "price_do_env_premium";

  return {
    prismaMock: {
      tenant: { findUnique: vi.fn(), update: vi.fn() },
      user: { findFirst: vi.fn(), findUnique: vi.fn() },
      subscription: { findUnique: vi.fn() },
      planoCatalog: { findMany: vi.fn(), findUnique: vi.fn() }
    },
    stripeMock: {
      customers: { create: vi.fn() },
      subscriptions: { list: vi.fn() },
      checkout: { sessions: { create: vi.fn() } },
      billingPortal: { sessions: { create: vi.fn() } },
      prices: { retrieve: vi.fn(), list: vi.fn() },
      products: { retrieve: vi.fn() }
    }
  };
});

vi.mock("../../shared/infra/prisma/client", () => ({ prisma: prismaMock }));
vi.mock("../../shared/infra/stripe/StripeClient", async (original) => {
  const real = await original<typeof import("../../shared/infra/stripe/StripeClient")>();
  return { ...real, obterStripe: () => stripeMock };
});

import { container } from "../../container";
import { HoldStoreMemoria } from "../../shared/infra/contadores/HoldStoreMemoria";
import { FilaNotificacoesMemoria } from "../../modules/agendamento/services/notificacoes/FilaNotificacoesMemoria";
container.registerInstance("HoldStore", new HoldStoreMemoria());
container.registerInstance("FilaNotificacoes", new FilaNotificacoesMemoria());
container.registerInstance("PrismaClient", prismaMock);

import { createApp } from "../../app";
import { env } from "../../env";
import { usuarioDaSessao } from "../../shared/testing/sessao";
import { rateLimitCobranca } from "./http/rateLimitCobranca";
import { limparCachePrecos } from "./services/PlanosService";
import { fimDoTesteNoCheckout } from "./services/CriarCheckoutSessionService";
import { CABECALHO_PROPRIO } from "../../shared/testing/cabecalhoProprio";

const app = createApp();
const sessao = jwt.sign({ sub: "u1", tenantId: "t1", role: "owner" }, env.JWT_SECRET);
const DIA_MS = 24 * 60 * 60 * 1000;
const daqui = (dias: number) => new Date(Date.now() + dias * DIA_MS);

/** Assinatura `trial` vencida há N dias, contando do fim do TESTE (antes da graça). */
function trialVencidoHa(dias: number) {
  prismaMock.subscription.findUnique.mockResolvedValue({
    status: "trial",
    trialEndsAt: daqui(-dias),
    fimDoPeriodo: null,
    cancelaNoFimDoPeriodo: false,
    pagamentoPendente: false,
    planoKey: "basico"
  });
}

function postar(rota: string, corpo: Record<string, unknown> = {}) {
  return request(app).post(rota).set(CABECALHO_PROPRIO).set("Cookie", `aurea.token=${sessao}`).send(corpo);
}

/** O checkout exige um plano — `standard` é o default destes testes. */
function checkout(corpo: Record<string, unknown> = {}) {
  return postar("/assinatura/checkout", { planoKey: "standard", ...corpo });
}

/** Linhas do catálogo de planos, como o Prisma as devolveria. */
const CATALOGO = [
  {
    moduleKey: "agendamento",
    key: "basico",
    nome: "Básico",
    descricao: null,
    stripePriceId: "price_basico",
    ordem: 1,
    destaque: false,
    ativo: true
  },
  {
    moduleKey: "agendamento",
    key: "standard",
    nome: "Standard",
    descricao: null,
    stripePriceId: "price_standard",
    ordem: 2,
    destaque: true,
    ativo: true
  },
  {
    moduleKey: "agendamento",
    key: "premium",
    nome: "Premium",
    descricao: null,
    stripePriceId: "price_premium",
    ordem: 3,
    destaque: false,
    ativo: true
  }
];

beforeEach(async () => {
  // 0007: o ensureAuthenticated passou a conferir `senhaAlteradaEm` contra o `iat` do token.
  prismaMock.user.findUnique.mockResolvedValue(usuarioDaSessao());
  vi.clearAllMocks();

  /**
   * O `rateLimitCobranca` é um singleton de módulo com contador em memória, e o teto real
   * (10/h) é MENOR que o número de casos aqui — sem zerar, os últimos receberiam 429 e o
   * arquivo passaria a testar o rate-limit em vez do checkout.
   *
   * Zerado em vez de mockado de propósito: assim a cadeia exercitada continua sendo a de
   * produção, middleware por middleware. Que o limite exista e venha antes do handler é
   * responsabilidade do teste do próprio limitador, não deste arquivo.
   */
  await rateLimitCobranca.resetKey("::ffff:127.0.0.1");
  await rateLimitCobranca.resetKey("127.0.0.1");
  await rateLimitCobranca.resetKey("::1");

  prismaMock.tenant.findUnique.mockResolvedValue({
    id: "t1",
    slug: "demo",
    status: "ativo",
    nome: "Demo",
    stripeCustomerId: null
  });
  prismaMock.tenant.update.mockResolvedValue({});
  prismaMock.user.findFirst.mockResolvedValue({ email: "owner@demo.local" });
  prismaMock.planoCatalog.findMany.mockResolvedValue(CATALOGO);
  limparCachePrecos();
  stripeMock.prices.retrieve.mockResolvedValue({
    unit_amount: 8990,
    currency: "brl",
    recurring: { interval: "month" }
  });
  prismaMock.subscription.findUnique.mockResolvedValue({
    status: "trial",
    trialEndsAt: daqui(5),
    fimDoPeriodo: null,
    cancelaNoFimDoPeriodo: false,
    pagamentoPendente: false,
    planoKey: "basico"
  });
  stripeMock.customers.create.mockResolvedValue({ id: "cus_novo" });
  stripeMock.subscriptions.list.mockResolvedValue({ data: [] });
  stripeMock.checkout.sessions.create.mockResolvedValue({
    url: "https://checkout.stripe.com/c/sessao"
  });
  stripeMock.billingPortal.sessions.create.mockResolvedValue({
    url: "https://billing.stripe.com/p/sessao"
  });
  stripeMock.products.retrieve.mockResolvedValue({ default_price: "price_do_produto" });
  stripeMock.prices.list.mockResolvedValue({ data: [] });
});

/** Catálogo com o ponteiro de UM plano trocado (o resto fica como está). */
function catalogoCom(key: string, ponteiro: string) {
  return CATALOGO.map((linha) =>
    linha.key === key ? { ...linha, stripePriceId: ponteiro } : linha
  );
}

/**
 * Ponteiro do catálogo: `price_…` OU `prod_…`.
 *
 * O dashboard do Stripe mostra o id do PRODUTO em destaque na página e esconde o id do PREÇO
 * dentro do bloco "Pricing" — então `prod_…` é o que a mão pega primeiro, e foi o que aconteceu
 * na configuração real deste ambiente. Antes disso ser tratado, o engano era mudo nos dois
 * lados: a vitrine aparecia sem valor e o clique em "Assinar" morria dentro do Stripe.
 */
describe("Ponteiro do catálogo: `prod_…` ou `price_…`", () => {
  it("com `prod_…`, cobra o preço PADRÃO do produto", async () => {
    prismaMock.planoCatalog.findMany.mockResolvedValue(catalogoCom("standard", "prod_abc"));

    const res = await checkout();

    expect(res.status).toBe(200);
    expect(stripeMock.products.retrieve).toHaveBeenCalledWith("prod_abc");
    expect(stripeMock.checkout.sessions.create).toHaveBeenCalledWith(
      expect.objectContaining({
        line_items: [{ price: "price_do_produto", quantity: 1 }]
      })
    );
  });

  it("com `price_…`, NÃO pergunta nada ao Stripe sobre produto", async () => {
    const res = await checkout();

    expect(res.status).toBe(200);
    expect(stripeMock.products.retrieve).not.toHaveBeenCalled();
    expect(stripeMock.checkout.sessions.create).toHaveBeenCalledWith(
      expect.objectContaining({ line_items: [{ price: "price_standard", quantity: 1 }] })
    );
  });

  it("produto sem preço padrão, mas com UM recorrente ativo, usa esse", async () => {
    prismaMock.planoCatalog.findMany.mockResolvedValue(catalogoCom("standard", "prod_abc"));
    stripeMock.products.retrieve.mockResolvedValue({ default_price: null });
    stripeMock.prices.list.mockResolvedValue({
      data: [
        { id: "price_avulso", recurring: null },
        { id: "price_mensal", recurring: { interval: "month" } }
      ]
    });

    const res = await checkout();

    expect(res.status).toBe(200);
    expect(stripeMock.checkout.sessions.create).toHaveBeenCalledWith(
      expect.objectContaining({ line_items: [{ price: "price_mensal", quantity: 1 }] })
    );
  });

  /**
   * Dois preços recorrentes e nenhum padrão: escolher por conta própria seria ADIVINHAR quanto
   * cobrar do lojista. O plano deixa de ser vendável, que é o mesmo tratamento de "plano sem
   * preço" — some da vitrine e o checkout recusa com erro claro, em vez de cobrar um chute.
   */
  it("produto ambíguo (dois recorrentes, sem padrão) ⇒ 503, nunca um chute", async () => {
    prismaMock.planoCatalog.findMany.mockResolvedValue(catalogoCom("standard", "prod_abc"));
    stripeMock.products.retrieve.mockResolvedValue({ default_price: null });
    stripeMock.prices.list.mockResolvedValue({
      data: [
        { id: "price_um", recurring: { interval: "month" } },
        { id: "price_dois", recurring: { interval: "month" } }
      ]
    });

    const res = await checkout();

    expect(res.status).toBe(503);
    expect(stripeMock.checkout.sessions.create).not.toHaveBeenCalled();
  });

  it("Stripe fora do ar ao resolver o produto ⇒ o plano some, não vira 500", async () => {
    prismaMock.planoCatalog.findMany.mockResolvedValue(catalogoCom("standard", "prod_abc"));
    stripeMock.products.retrieve.mockRejectedValue(new Error("rede"));

    const res = await checkout();

    expect(res.status).toBe(503);
  });
});

/**
 * Vitrine do paywall. O preço é o motivo de esta rota existir: sem ele o lojista escolheria
 * um plano sem saber quanto custa, e descobriria dentro do checkout.
 */
describe("GET /assinatura/planos", () => {
  function planos() {
    return request(app).get("/assinatura/planos").set(CABECALHO_PROPRIO).set("Cookie", `aurea.token=${sessao}`);
  }

  it("exige sessão (superfície privada)", async () => {
    const res = await request(app).get("/assinatura/planos");
    expect(res.status).toBe(401);
  });

  it("FUNCIONA com a assinatura vencida — é a vitrine do paywall", async () => {
    trialVencidoHa(DIAS_GRACA + 5);

    const res = await planos();

    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(3);
  });

  it("devolve o preço lido do Stripe, em centavos", async () => {
    const res = await planos();

    expect(res.status).toBe(200);
    expect(res.body[0]).toMatchObject({
      key: "basico",
      preco: { centavos: 8990, moeda: "brl", intervalo: "mes" }
    });
  });

  it("com `prod_…`, o preço vem do preço padrão do produto", async () => {
    prismaMock.planoCatalog.findMany.mockResolvedValue(catalogoCom("standard", "prod_abc"));

    const res = await planos();

    expect(res.status).toBe(200);
    expect(stripeMock.prices.retrieve).toHaveBeenCalledWith("price_do_produto");
    expect(res.body.find((p: { key: string }) => p.key === "standard").preco).toMatchObject({
      centavos: 8990
    });
  });

  /**
   * Preço apagado no dashboard ou Stripe fora do ar: a opção CONTINUA na tela, sem valor. O
   * checkout mostra o número antes de cobrar, então esconder o plano custaria uma venda para
   * proteger contra nada.
   */
  it("Stripe sem responder ⇒ plano fica sem valor, mas continua vendável", async () => {
    stripeMock.prices.retrieve.mockRejectedValue(new Error("rede"));

    const res = await planos();

    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(3);
    expect(res.body[0].preco).toBeNull();
  });

  /**
   * Linha com uma chave que o contrato não conhece (catálogo à frente do deploy, ou um plano
   * escrito à mão no banco): é ignorada. Derrubar a vitrine inteira por causa dela deixaria o
   * lojista sem NENHUM caminho de compra por causa de uma linha que ninguém ia vender.
   */
  it("linha com chave fora do contrato é ignorada, não derruba a vitrine", async () => {
    prismaMock.planoCatalog.findMany.mockResolvedValue([
      ...CATALOGO,
      { ...CATALOGO[0]!, key: "plano_do_futuro", stripePriceId: "price_futuro" }
    ]);

    const res = await planos();

    expect(res.status).toBe(200);
    expect(res.body.map((p: { key: string }) => p.key)).toEqual([
      "basico",
      "standard",
      "premium"
    ]);
  });
});

describe("POST /assinatura/checkout", () => {
  it("exige sessão (superfície privada)", async () => {
    const res = await request(app).post("/assinatura/checkout").send({});
    expect(res.status).toBe(401);
  });

  /**
   * ⚠️ O CORAÇÃO da 3ª exceção ao `ensureEntitlement`. Se o checkout passasse pelo portão, o
   * lojista vencido receberia 402 ao tentar pagar — o portão trancaria a única porta capaz de
   * abri-lo. É o mesmo beco sem saída que a 0004 evitou para a tela de assinatura.
   */
  it("FUNCIONA com a assinatura VENCIDA — é quando ele importa", async () => {
    trialVencidoHa(DIAS_GRACA + 30);

    const res = await checkout();

    expect(res.status).toBe(200);
    expect(res.body.url).toContain("checkout.stripe.com");
  });

  it("recusa quem já está em dia (a rota não confia no front esconder o botão)", async () => {
    prismaMock.subscription.findUnique.mockResolvedValue({
      status: "ativa",
      trialEndsAt: null,
      fimDoPeriodo: daqui(20),
      cancelaNoFimDoPeriodo: false,
      pagamentoPendente: false,
      planoKey: "standard"
    });

    const res = await checkout();

    expect(res.status).toBe(409);
    expect(res.body.code).toBe("JA_ASSINADO");
    expect(stripeMock.checkout.sessions.create).not.toHaveBeenCalled();
  });

  it("cria o customer e o grava no tenant ANTES de abrir a sessão", async () => {
    await checkout();

    expect(prismaMock.tenant.update).toHaveBeenCalledWith({
      where: { id: "t1" },
      data: { stripeCustomerId: "cus_novo" }
    });

    // A ordem é o ponto: gravar depois deixaria customer órfão numa falha no meio, e o
    // próximo checkout criaria um segundo — dois customers para um tenant.
    const gravou = prismaMock.tenant.update.mock.invocationCallOrder[0]!;
    const abriu = stripeMock.checkout.sessions.create.mock.invocationCallOrder[0]!;
    expect(gravou).toBeLessThan(abriu);
  });

  it("REUSA o customer existente em vez de criar outro", async () => {
    prismaMock.tenant.findUnique.mockResolvedValue({
      id: "t1",
      slug: "demo",
      status: "ativo",
      nome: "Demo",
      stripeCustomerId: "cus_existente"
    });

    const res = await checkout();

    expect(res.status).toBe(200);
    expect(stripeMock.customers.create).not.toHaveBeenCalled();
    expect(stripeMock.checkout.sessions.create).toHaveBeenCalledWith(
      expect.objectContaining({ customer: "cus_existente" })
    );
  });

  /**
   * Ajuste A2 do `critique.md`: o 409 por `estado === "ativa"` não fecha a janela concorrente
   * (duas abas, duas sessions antes de qualquer webhook). Sem esta checagem o cliente sairia
   * com DUAS assinaturas no Stripe — debitado duas vezes.
   */
  it("recusa se o customer já tem assinatura viva no Stripe (cobrança duplicada)", async () => {
    prismaMock.tenant.findUnique.mockResolvedValue({
      id: "t1",
      slug: "demo",
      status: "ativo",
      nome: "Demo",
      stripeCustomerId: "cus_existente"
    });
    stripeMock.subscriptions.list.mockResolvedValue({
      data: [{ id: "sub_1", status: "past_due" }]
    });

    const res = await checkout();

    expect(res.status).toBe(409);
    expect(res.body.code).toBe("JA_ASSINADO");
    expect(stripeMock.checkout.sessions.create).not.toHaveBeenCalled();
  });

  it("assinatura já cancelada no Stripe não impede um novo checkout", async () => {
    prismaMock.tenant.findUnique.mockResolvedValue({
      id: "t1",
      slug: "demo",
      status: "ativo",
      nome: "Demo",
      stripeCustomerId: "cus_existente"
    });
    stripeMock.subscriptions.list.mockResolvedValue({
      data: [{ id: "sub_antiga", status: "canceled" }]
    });

    const res = await checkout();
    expect(res.status).toBe(200);
  });

  it("usa o preço do PLANO escolhido, não de qualquer plano", async () => {
    await checkout({ planoKey: "premium" });

    expect(stripeMock.checkout.sessions.create).toHaveBeenCalledWith(
      expect.objectContaining({
        line_items: [{ price: "price_premium", quantity: 1 }]
      })
    );
  });

  it("sem preço no catálogo, cai na env (rede de bootstrap)", async () => {
    prismaMock.planoCatalog.findMany.mockResolvedValue([
      { ...CATALOGO[1], stripePriceId: null }
    ]);

    await checkout();

    expect(stripeMock.checkout.sessions.create).toHaveBeenCalledWith(
      expect.objectContaining({ line_items: [{ price: "price_do_env", quantity: 1 }] })
    );
  });

  it("plano fora do enum ⇒ 400, sem chegar ao Stripe", async () => {
    const res = await postar("/assinatura/checkout", { planoKey: "empresarial" });

    expect(res.status).toBe(400);
    expect(stripeMock.checkout.sessions.create).not.toHaveBeenCalled();
  });

  it("sem plano no corpo ⇒ 400 (a rota não escolhe por ele)", async () => {
    const res = await postar("/assinatura/checkout");
    expect(res.status).toBe(400);
  });

  /**
   * O enum diz que "premium" é uma palavra válida; o CATÁLOGO diz se este módulo vende
   * premium. Um plano desativado passa no enum e tem que morrer aqui.
   */
  it("plano válido no enum mas DESATIVADO no catálogo ⇒ 503", async () => {
    prismaMock.planoCatalog.findMany.mockResolvedValue([CATALOGO[0], CATALOGO[1]]);

    const res = await checkout({ planoKey: "premium" });

    expect(res.status).toBe(503);
    expect(stripeMock.checkout.sessions.create).not.toHaveBeenCalled();
  });

  /**
   * INVARIANTE 1: `moduleKey` é constante do SERVIDOR. Aceitá-lo do corpo permitiria pedir
   * checkout de um módulo e gravar assinatura em outro no dia em que houver o 2º módulo.
   */
  it("IGNORA `moduleKey` mandado no corpo do request", async () => {
    await checkout({ moduleKey: "outro-modulo" });

    expect(prismaMock.planoCatalog.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { moduleKey: "agendamento", ativo: true } })
    );
    expect(stripeMock.checkout.sessions.create).toHaveBeenCalledWith(
      expect.objectContaining({
        subscription_data: expect.objectContaining({
          metadata: { tenantId: "t1", moduleKey: "agendamento" }
        })
      })
    );
  });

  it("INVARIANTE 1: o tenant sai da sessão, não do header", async () => {
    await request(app)
      .post("/assinatura/checkout")
      .set(CABECALHO_PROPRIO).set("Cookie", `aurea.token=${sessao}`)
      .set("x-tenant-slug", "outro-tenant")
      .send({});

    expect(prismaMock.tenant.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "t1" } })
    );
  });

  it("o e-mail do customer é lido escopado por tenant", async () => {
    await checkout();

    expect(prismaMock.user.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "u1", tenantId: "t1" } })
    );
  });
});

describe("POST /assinatura/portal", () => {
  it("exige sessão", async () => {
    const res = await request(app).post("/assinatura/portal").send({});
    expect(res.status).toBe(401);
  });

  it("sem cobrança criada ⇒ 409, não 500", async () => {
    const res = await postar("/assinatura/portal");

    expect(res.status).toBe(409);
    expect(res.body.code).toBe("SEM_COBRANCA");
  });

  it("com customer, devolve a URL do portal", async () => {
    prismaMock.tenant.findUnique.mockResolvedValue({
      id: "t1",
      slug: "demo",
      status: "ativo",
      nome: "Demo",
      stripeCustomerId: "cus_existente"
    });

    const res = await postar("/assinatura/portal");

    expect(res.status).toBe(200);
    expect(res.body.url).toContain("billing.stripe.com");
    expect(stripeMock.billingPortal.sessions.create).toHaveBeenCalledWith(
      expect.objectContaining({ customer: "cus_existente" })
    );
  });

  /** O portal precisa funcionar com o acesso vencido: é onde se troca o cartão que falhou. */
  it("FUNCIONA com a assinatura vencida", async () => {
    trialVencidoHa(DIAS_GRACA + 30);
    prismaMock.tenant.findUnique.mockResolvedValue({
      id: "t1",
      slug: "demo",
      status: "ativo",
      nome: "Demo",
      stripeCustomerId: "cus_existente"
    });

    const res = await postar("/assinatura/portal");
    expect(res.status).toBe(200);
  });
});

/**
 * core/0039 — o portal direto na troca de plano (o "Mudar para o Premium" do recurso travado).
 */
describe("POST /assinatura/portal com fluxo (core/0039)", () => {
  function comCustomer() {
    prismaMock.tenant.findUnique.mockResolvedValue({
      id: "t1",
      slug: "demo",
      status: "ativo",
      nome: "Demo",
      stripeCustomerId: "cus_existente"
    });
  }

  function comAssinaturaNoStripe(stripeSubscriptionId: string | null = "sub_do_t1") {
    prismaMock.subscription.findUnique.mockResolvedValue({
      status: "ativa",
      trialEndsAt: null,
      fimDoPeriodo: daqui(20),
      cancelaNoFimDoPeriodo: false,
      pagamentoPendente: false,
      planoKey: "basico",
      stripeSubscriptionId
    });
  }

  /** Último pedido ao Stripe. */
  const ultimoPedido = () => stripeMock.billingPortal.sessions.create.mock.calls.at(-1)![0];

  /** Erro do SDK na FORMA que ele chega (duck typing — `type`/`rawType`/`code`/`param`). */
  function erroStripe(campos: Record<string, unknown>) {
    return Object.assign(new Error(String(campos.message ?? "erro")), {
      type: "StripeInvalidRequestError",
      rawType: "invalid_request_error",
      ...campos
    });
  }

  it("sem corpo: o portal comum de sempre, sem `flow_data`", async () => {
    comCustomer();
    comAssinaturaNoStripe();

    const res = await postar("/assinatura/portal");

    expect(res.status).toBe(200);
    expect(ultimoPedido()).not.toHaveProperty("flow_data");
  });

  it("com `trocar_plano`: abre na troca de plano da assinatura DO TENANT DA SESSÃO", async () => {
    comCustomer();
    comAssinaturaNoStripe("sub_do_t1");

    const res = await postar("/assinatura/portal", { fluxo: "trocar_plano" });

    expect(res.status).toBe(200);
    expect(prismaMock.subscription.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenantId_moduleKey: { tenantId: "t1", moduleKey: "agendamento" } }
      })
    );
    expect(ultimoPedido()).toMatchObject({
      customer: "cus_existente",
      flow_data: {
        type: "subscription_update",
        subscription_update: { subscription: "sub_do_t1" },
        after_completion: { type: "redirect" }
      }
    });
  });

  it("volta para a tela de origem (lista fechada), com a marca para o painel reler a assinatura (0044)", async () => {
    comCustomer();
    comAssinaturaNoStripe();

    await postar("/assinatura/portal");
    expect(ultimoPedido().return_url).toMatch(/\/assinatura\?portal=voltou$/);

    await postar("/assinatura/portal", { fluxo: "trocar_plano", retorno: "promocoes" });
    expect(ultimoPedido().return_url).toMatch(/\/agendamento\/promocoes\?portal=voltou$/);
    expect(ultimoPedido().flow_data.after_completion.redirect.return_url).toMatch(
      /\/agendamento\/promocoes\?portal=voltou$/
    );
  });

  it.each([["https://golpe.example/x"], ["/qualquer/caminho"], ["../assinatura"]])(
    "retorno fora da lista (%s) ⇒ 400, sem chamar o Stripe (nada de redirecionamento aberto)",
    async (retorno) => {
      comCustomer();
      comAssinaturaNoStripe();
      const res = await postar("/assinatura/portal", { retorno });
      expect(res.status).toBe(400);
      expect(stripeMock.billingPortal.sessions.create).not.toHaveBeenCalled();
    }
  );

  it("o corpo não escolhe assinatura nem módulo: campo extra ⇒ 400, sem chamar o Stripe", async () => {
    comCustomer();
    comAssinaturaNoStripe();

    const res = await postar("/assinatura/portal", {
      fluxo: "trocar_plano",
      subscription: "sub_de_outro"
    });

    expect(res.status).toBe(400);
    expect(stripeMock.billingPortal.sessions.create).not.toHaveBeenCalled();
  });

  it("fluxo desconhecido ⇒ 400", async () => {
    comCustomer();
    const res = await postar("/assinatura/portal", { fluxo: "cancelar" });
    expect(res.status).toBe(400);
  });

  it("sem assinatura no Stripe ⇒ portal comum (não há o que trocar)", async () => {
    comCustomer();
    comAssinaturaNoStripe(null);

    const res = await postar("/assinatura/portal", { fluxo: "trocar_plano" });

    expect(res.status).toBe(200);
    expect(stripeMock.billingPortal.sessions.create).toHaveBeenCalledTimes(1);
    expect(ultimoPedido()).not.toHaveProperty("flow_data");
  });

  it("portal sem troca de plano configurada ⇒ portal comum, com aviso no log", async () => {
    comCustomer();
    comAssinaturaNoStripe();
    const aviso = vi.spyOn(console, "warn").mockImplementation(() => {});
    stripeMock.billingPortal.sessions.create.mockRejectedValueOnce(
      erroStripe({
        param: "flow_data.type",
        message:
          "This flow is not available because subscription update is disabled in your portal configuration."
      })
    );

    const res = await postar("/assinatura/portal", { fluxo: "trocar_plano" });

    expect(res.status).toBe(200);
    expect(stripeMock.billingPortal.sessions.create).toHaveBeenCalledTimes(2);
    expect(ultimoPedido()).not.toHaveProperty("flow_data");
    expect(aviso).toHaveBeenCalledWith(expect.stringContaining("[portal]"));
    aviso.mockRestore();
  });

  it("o erro REAL do Stripe (sem `code`, sem `param`) ⇒ portal comum (conferido em 2026-11-11)", async () => {
    comCustomer();
    comAssinaturaNoStripe();
    const aviso = vi.spyOn(console, "warn").mockImplementation(() => {});
    stripeMock.billingPortal.sessions.create.mockRejectedValueOnce(
      erroStripe({
        message:
          "This subscription cannot be updated because the subscription update feature in the portal configuration is disabled."
      })
    );

    const res = await postar("/assinatura/portal", { fluxo: "trocar_plano" });

    expect(res.status).toBe(200);
    expect(stripeMock.billingPortal.sessions.create).toHaveBeenCalledTimes(2);
    expect(ultimoPedido()).not.toHaveProperty("flow_data");
    aviso.mockRestore();
  });

  it.each([
    ["`param` fora do `flow_data`", { param: "customer", message: "The portal configuration is disabled for this customer." }],
    ["mensagem sem falar da configuração", { message: "This subscription cannot be updated because it is canceled." }],
    ["configuração sem dizer desligado", { message: "Invalid portal configuration id." }]
  ])("%s SOBE, não cai no portal comum", async (_c, campos) => {
    comCustomer();
    comAssinaturaNoStripe();
    stripeMock.billingPortal.sessions.create.mockRejectedValueOnce(erroStripe(campos));

    const res = await postar("/assinatura/portal", { fluxo: "trocar_plano" });

    expect(res.status).toBeGreaterThanOrEqual(500);
    expect(stripeMock.billingPortal.sessions.create).toHaveBeenCalledTimes(1);
  });

  /**
   * H2 do guard: o Stripe usa o mesmo `param` no `flow_data` para assinatura que não existe mais ou
   * de outro customer (`resource_missing`). Isso NÃO pode virar portal comum calado.
   */
  it("assinatura inexistente/de outro customer (`resource_missing`) SOBE, não cai no portal comum", async () => {
    comCustomer();
    comAssinaturaNoStripe();
    stripeMock.billingPortal.sessions.create.mockRejectedValueOnce(
      erroStripe({
        code: "resource_missing",
        param: "flow_data.subscription_update.subscription",
        message: "No such subscription: 'sub_do_t1'"
      })
    );

    const res = await postar("/assinatura/portal", { fluxo: "trocar_plano" });

    expect(res.status).toBeGreaterThanOrEqual(500);
    expect(stripeMock.billingPortal.sessions.create).toHaveBeenCalledTimes(1);
  });

  it("outro erro do Stripe sobe", async () => {
    comCustomer();
    comAssinaturaNoStripe();
    stripeMock.billingPortal.sessions.create.mockRejectedValueOnce(new Error("rede caiu"));

    const res = await postar("/assinatura/portal", { fluxo: "trocar_plano" });

    expect(res.status).toBe(500);
    expect(stripeMock.billingPortal.sessions.create).toHaveBeenCalledTimes(1);
  });
});

// ---------------------------------------------------------------------------

describe("core/0036 — assinar no teste não joga fora os dias", () => {
  /** O `subscription_data` da última sessão criada. */
  function dadosDaAssinatura() {
    return stripeMock.checkout.sessions.create.mock.calls.at(-1)![0].subscription_data;
  }

  function linhaEmTeste(trialEndsAt: Date | null) {
    prismaMock.subscription.findUnique.mockResolvedValue({
      status: "trial",
      trialEndsAt,
      fimDoPeriodo: null,
      cancelaNoFimDoPeriodo: false,
      pagamentoPendente: false,
      planoKey: "basico"
    });
  }

  it("em teste com 5 dias: `trial_end` = o fim do NOSSO teste, em segundos", async () => {
    const fim = daqui(5);
    linhaEmTeste(fim);

    const res = await checkout();

    expect(res.status).toBe(200);
    expect(dadosDaAssinatura()).toEqual({
      metadata: { tenantId: "t1", moduleKey: "agendamento" },
      trial_end: Math.floor(fim.getTime() / 1000)
    });
  });

  it("nas últimas 49 h: o mínimo do Stripe vence (agora + 49 h)", async () => {
    linhaEmTeste(new Date(Date.now() + 10 * 60 * 60 * 1000));
    const antes = Math.floor((Date.now() + 49 * 60 * 60 * 1000) / 1000);

    await checkout();

    const trialEnd = dadosDaAssinatura().trial_end;
    expect(trialEnd).toBeGreaterThanOrEqual(antes);
    expect(trialEnd).toBeLessThanOrEqual(antes + 5);
  });

  it("teste já vencido (tolerância): cobra na hora, sem `trial_end`", async () => {
    linhaEmTeste(daqui(-2));

    await checkout();

    expect(dadosDaAssinatura()).toEqual({ metadata: { tenantId: "t1", moduleKey: "agendamento" } });
  });

  it("em teste SEM prazo (fail-open): cobra na hora (A10)", async () => {
    linhaEmTeste(null);

    await checkout();

    expect(dadosDaAssinatura().trial_end).toBeUndefined();
  });

  it("coleta o cartão SEMPRE, explícito (E1c)", async () => {
    linhaEmTeste(daqui(5));

    await checkout();

    expect(stripeMock.checkout.sessions.create).toHaveBeenCalledWith(
      expect.objectContaining({ payment_method_collection: "always" })
    );
  });

  it("o `trial_end` do corpo da requisição é ignorado (o zod descarta)", async () => {
    linhaEmTeste(daqui(5));

    await checkout({ trial_end: 9999999999 });

    expect(dadosDaAssinatura().trial_end).toBe(Math.floor(daqui(5).getTime() / 1000));
  });
});

describe("fimDoTesteNoCheckout (pura)", () => {
  const AGORA = new Date("2026-10-11T12:00:00.000Z");

  it.each(["em_graca", "vencida", "encerrada", "ativa"] as const)("`%s` ⇒ null", (estado) => {
    expect(fimDoTesteNoCheckout({ estado, trialEndsAt: AGORA }, AGORA)).toBeNull();
  });

  it("`em_teste` longe do fim ⇒ o próprio `trialEndsAt`", () => {
    const fim = new Date(AGORA.getTime() + 7 * 86_400_000);
    expect(fimDoTesteNoCheckout({ estado: "em_teste", trialEndsAt: fim }, AGORA)).toBe(
      fim.getTime() / 1000
    );
  });

  it("`em_teste` a 1 h do fim ⇒ agora + 49 h", () => {
    const fim = new Date(AGORA.getTime() + 3_600_000);
    expect(fimDoTesteNoCheckout({ estado: "em_teste", trialEndsAt: fim }, AGORA)).toBe(
      AGORA.getTime() / 1000 + 49 * 3600
    );
  });
});

import "reflect-metadata";
import { describe, it, expect, beforeEach, vi } from "vitest";
import request from "supertest";

/**
 * Teste HTTP das rotas PRIVADAS de recebimentos (core/0020), com as cadeias REAIS de middleware.
 *
 * O que trava, em ordem de importância:
 * (a) INVARIANTE 1 — o tenant sai da SESSÃO; corpo com `tenantId`/`account` é recusado; toda
 *     escrita e toda leitura usam o tenant da sessão, e toda chamada ao Stripe o `acct_` do banco;
 * (b) só o DONO conecta, e só ele vê os `detalhes`;
 * (c) o fluxo do cadastro: primeira conta, reuso, clique duplo, 409 por estado RECÉM-lido;
 * (d) o B1 na forma da revisão 3 — perda de acesso confirmada DUAS vezes antes de trocar a conta,
 *     e nunca trocar na dúvida;
 * (e) AUSÊNCIA de entitlement por COMPORTAMENTO (A10) e o fail-closed sem chave.
 *
 * O Stripe é mockado em `obterStripe`; o `carimboDaResposta` e o resto do módulo são os reais.
 */
const { prismaMock, stripeMock, contaFalsa } = vi.hoisted(() => {
  process.env.STRIPE_SECRET_KEY = "sk_test_0020_http";
  return {
    prismaMock: {
      user: { findUnique: vi.fn() },
      tenant: { findUnique: vi.fn() },
      subscription: { findUnique: vi.fn() },
      contaRecebimento: {} as Record<string, unknown>
    },
    stripeMock: {
      accounts: { create: vi.fn(), retrieve: vi.fn(), list: vi.fn() },
      accountLinks: { create: vi.fn() }
    },
    contaFalsa: { atual: null as null | ReturnType<typeof import("../../shared/testing/contaRecebimentoFalsa").criarContaRecebimentoFalsa> }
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
import { tokenDeSessao, usuarioDaSessao } from "../../shared/testing/sessao";
import { criarContaRecebimentoFalsa } from "../../shared/testing/contaRecebimentoFalsa";
import { rateLimitCadastroRecebimento, rateLimitRecebimentos } from "./http/rateLimitRecebimentos";
import { CABECALHO_PROPRIO } from "../../shared/testing/cabecalhoProprio";

const app = createApp();

// core/0041: `origem` e `podeVincular` entraram na raiz.
const CHAVES_PAINEL = ["detalhes", "estado", "origem", "podeCobrar", "podeVincular"];
const CHAVES_DETALHES = ["pendenciasAbertas", "pixAtivo", "prazoPendencias", "repassesHabilitados", "sincronizadoEm"];

function comSessao(req: request.Test, tenantId = "t1") {
  return req.set(CABECALHO_PROPRIO).set("Cookie", `aurea.token=${tokenDeSessao({ tenantId })}`);
}
const get = (tenantId = "t1") => comSessao(request(app).get("/recebimentos"), tenantId);
const post = (corpo: object = {}, tenantId = "t1") =>
  comSessao(request(app).post("/recebimentos/cadastro"), tenantId).send(corpo);

function comoPapel(role: string, tenantId = "t1") {
  prismaMock.user.findUnique.mockResolvedValue(usuarioDaSessao({ role, tenantId }));
}

/** Uma `Stripe.Account` como o `retrieve` devolve (com o header do carimbo). */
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
const erroDeRede = () => Object.assign(new Error("rede"), { type: "StripeConnectionError" });

let conta: ReturnType<typeof criarContaRecebimentoFalsa>;

beforeEach(async () => {
  vi.clearAllMocks();
  env.STRIPE_SECRET_KEY = "sk_test_0020_http";

  conta = criarContaRecebimentoFalsa();
  contaFalsa.atual = conta;
  prismaMock.contaRecebimento = conta;

  comoPapel("owner");
  prismaMock.tenant.findUnique.mockImplementation(async ({ where }: { where: { id: string } }) => ({
    id: where.id,
    slug: `slug-${where.id}`,
    nome: `Nome de ${where.id}`,
    status: "ativo"
  }));
  prismaMock.subscription.findUnique.mockResolvedValue(null);

  let n = 0;
  stripeMock.accounts.create.mockImplementation(async () => ({ id: `acct_novo_${++n}` }));
  stripeMock.accounts.retrieve.mockImplementation(async (id: string) => contaLida(id));
  stripeMock.accounts.list.mockResolvedValue({ data: [] });
  stripeMock.accountLinks.create.mockResolvedValue({ url: "https://connect.stripe.com/setup/s/abc" });

  for (const t of ["t1", "t2"]) {
    await rateLimitRecebimentos.resetKey(t);
    await rateLimitCadastroRecebimento.resetKey(t);
  }
});

describe("sessão e tenant", () => {
  it("sem sessão ⇒ 401 no GET e no POST, sem Stripe", async () => {
    expect((await request(app).get("/recebimentos")).status).toBe(401);
    expect((await request(app).post("/recebimentos/cadastro").send({})).status).toBe(401);
    expect(stripeMock.accounts.create).not.toHaveBeenCalled();
  });

  it("tenant suspenso ⇒ 404 (o do withTenant), sem Stripe", async () => {
    prismaMock.tenant.findUnique.mockResolvedValue({ id: "t1", slug: "s", nome: "n", status: "suspenso" });
    expect((await get()).status).toBe(404);
    expect((await post()).status).toBe(404);
    expect(stripeMock.accounts.create).not.toHaveBeenCalled();
  });
});

describe("GET /recebimentos — exposição mínima por papel", () => {
  beforeEach(() => {
    // Verificada agora: dentro do cooldown, o GET não relê — o que se testa aqui é a projeção.
    conta.semear("t1", "acct_1", {
      cadastroEnviado: true,
      cobrancasHabilitadas: true,
      pendenciasAbertas: 1,
      verificadoEm: new Date()
    });
  });

  it("fora do cooldown, o GET relê no Stripe e responde o estado RECÉM-lido", async () => {
    conta.semear("t1", "acct_1", { cadastroEnviado: true, verificadoEm: null });
    stripeMock.accounts.retrieve.mockImplementation(async (id: string) => contaLida(id, { charges_enabled: true }));

    const res = await get();

    expect(stripeMock.accounts.retrieve).toHaveBeenCalledWith("acct_1", {}, { timeout: 3000, maxNetworkRetries: 0 });
    expect(res.body.estado).toBe("ativa");
    expect(res.body.detalhes.sincronizadoEm).not.toBeNull();
  });

  it("dono ⇒ estado + detalhes, chaves EXATAS, nenhum acct_", async () => {
    const res = await get();

    expect(res.status).toBe(200);
    expect(Object.keys(res.body).sort()).toEqual(CHAVES_PAINEL);
    expect(Object.keys(res.body.detalhes).sort()).toEqual(CHAVES_DETALHES);
    expect(res.body.estado).toBe("ativa");
    expect(res.body.podeCobrar).toBe(true);
    expect(JSON.stringify(res.body)).not.toContain("acct_");
  });

  it.each(["admin", "operador"])("%s ⇒ estado, sem detalhes", async (papel) => {
    comoPapel(papel);
    const res = await get();

    expect(res.status).toBe(200);
    expect(res.body.detalhes).toBeNull();
    expect(res.body.podeCobrar).toBe(true);
  });

  it("sem conta ⇒ nao_conectada", async () => {
    conta.linhas.clear();
    const res = await get();
    expect(res.body).toEqual({
      estado: "nao_conectada",
      podeCobrar: false,
      detalhes: null,
      origem: null,
      // Sem `STRIPE_CONNECT_CLIENT_ID` nos testes: o vínculo não está configurado.
      podeVincular: false
    });
  });
});

describe("POST /recebimentos/cadastro — portões", () => {
  it.each(["admin", "operador"])("%s ⇒ 403 PAPEL_INSUFICIENTE, sem Stripe e sem banco", async (papel) => {
    comoPapel(papel);
    const res = await post();

    expect(res.status).toBe(403);
    expect(res.body.code).toBe("PAPEL_INSUFICIENTE");
    expect(stripeMock.accounts.create).not.toHaveBeenCalled();
    expect(conta.create).not.toHaveBeenCalled();
  });

  it.each([[{ tenantId: "t2" }], [{ account: "acct_do_atacante" }]])(
    "corpo %j ⇒ 400, sem Stripe (recusado, não ignorado)",
    async (corpo) => {
      const res = await post(corpo);
      expect(res.status).toBe(400);
      expect(stripeMock.accounts.create).not.toHaveBeenCalled();
      expect(stripeMock.accountLinks.create).not.toHaveBeenCalled();
    }
  );
});

describe("POST /recebimentos/cadastro — primeira conta e reuso", () => {
  it("primeira vez: cria com o controller do D1, SEM email, chave :0; vincula; link com URLs de env; libera a releitura", async () => {
    const res = await post();

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ url: "https://connect.stripe.com/setup/s/abc" });

    expect(stripeMock.accounts.create).toHaveBeenCalledTimes(1);
    const [params, opcoes] = stripeMock.accounts.create.mock.calls[0]!;
    expect(params).toEqual({
      country: "BR",
      controller: {
        stripe_dashboard: { type: "full" },
        fees: { payer: "account" },
        losses: { payments: "stripe" },
        requirement_collection: "stripe"
      },
      metadata: { tenantId: "t1" }
    });
    expect(params).not.toHaveProperty("email");
    expect(params).not.toHaveProperty("capabilities");
    expect(opcoes).toMatchObject({ idempotencyKey: "aurea-conta-recebimento:t1:0" });

    expect(conta.linhas.get("t1")?.stripeContaId).toBe("acct_novo_1");
    expect(stripeMock.accountLinks.create).toHaveBeenCalledWith(
      {
        account: "acct_novo_1",
        type: "account_onboarding",
        refresh_url: `${env.APP_PAINEL_URL}/recebimentos?cadastro=expirado`,
        return_url: `${env.APP_PAINEL_URL}/recebimentos?cadastro=retorno`
      },
      expect.anything()
    );
    expect(conta.linhas.get("t1")?.verificadoEm).toBeNull();
  });

  it("segunda vez: relê DIRETO a conta do banco, NÃO cria outra, gera link para ela e libera a releitura", async () => {
    conta.semear("t1", "acct_1", { cadastroEnviado: false, verificadoEm: new Date() });

    const res = await post();

    expect(res.status).toBe(200);
    expect(stripeMock.accounts.create).not.toHaveBeenCalled();
    expect(stripeMock.accounts.retrieve).toHaveBeenCalledWith("acct_1", {}, expect.objectContaining({ maxNetworkRetries: 0 }));
    expect(stripeMock.accountLinks.create.mock.calls[0]![0].account).toBe("acct_1");
    expect(conta.linhas.get("t1")?.verificadoEm).toBeNull();
  });

  it("clique duplo: P2002 e a linha tem o MESMO acct_ ⇒ 200", async () => {
    stripeMock.accounts.create.mockImplementation(async () => {
      conta.semear("t1", "acct_mesma"); // o outro clique gravou primeiro
      return { id: "acct_mesma" };
    });

    const res = await post();

    expect(res.status).toBe(200);
    expect(stripeMock.accountLinks.create.mock.calls[0]![0].account).toBe("acct_mesma");
  });

  it("P2002 com OUTRO acct_ na linha ⇒ 409 CADASTRO_EM_ANDAMENTO (nunca segue por outra chave)", async () => {
    stripeMock.accounts.create.mockImplementation(async () => {
      conta.semear("t1", "acct_outra");
      return { id: "acct_minha" };
    });
    const erro = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const res = await post();

    expect(res.status).toBe(409);
    expect(res.body.code).toBe("CADASTRO_EM_ANDAMENTO");
    expect(stripeMock.accountLinks.create).not.toHaveBeenCalled();
    erro.mockRestore();
  });
});

describe("POST /recebimentos/cadastro — decide pelo estado RECÉM-lido", () => {
  it("o banco diz 'pendente', o Stripe diz ativa sem pendência ⇒ 409 CONTA_JA_ATIVA", async () => {
    conta.semear("t1", "acct_1");
    stripeMock.accounts.retrieve.mockImplementation(async (id: string) => contaLida(id, { charges_enabled: true }));

    const res = await post();

    expect(res.status).toBe(409);
    expect(res.body.code).toBe("CONTA_JA_ATIVA");
    expect(stripeMock.accountLinks.create).not.toHaveBeenCalled();
  });

  it("ativa COM pendência ⇒ gera o link (há o que preencher)", async () => {
    conta.semear("t1", "acct_1");
    stripeMock.accounts.retrieve.mockImplementation(async (id: string) =>
      contaLida(id, {
        charges_enabled: true,
        requirements: { currently_due: ["x"], past_due: [], current_deadline: null, disabled_reason: null }
      })
    );

    expect((await post()).status).toBe(200);
  });

  it("a releitura falha (rede) numa conta viva ⇒ NÃO decide 409 por dado velho: gera o link", async () => {
    conta.semear("t1", "acct_1", { cobrancasHabilitadas: true });
    stripeMock.accounts.retrieve.mockRejectedValue(erroDeRede());
    const aviso = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    const res = await post();

    expect(res.status).toBe(200);
    expect(stripeMock.accounts.create).not.toHaveBeenCalled();
    aviso.mockRestore();
  });
});

describe("POST /recebimentos/cadastro — perda de acesso (B1, revisão 3)", () => {
  it("conta viva, acesso revogado confirmado DUAS vezes ⇒ troca a conta, com a chave da marca", async () => {
    conta.semear("t1", "acct_velha", { cobrancasHabilitadas: true });
    stripeMock.accounts.retrieve.mockRejectedValue(acessoRevogado());

    const res = await post();

    expect(res.status).toBe(200);
    // Duas releituras + duas confirmações antes de criar qualquer coisa.
    expect(stripeMock.accounts.retrieve).toHaveBeenCalledTimes(2);
    expect(stripeMock.accounts.list).toHaveBeenCalledTimes(2);
    const [, opcoes] = stripeMock.accounts.create.mock.calls[0]!;
    expect(opcoes.idempotencyKey).toMatch(/^aurea-conta-recebimento:t1:\d{13}$/);
    expect(opcoes.idempotencyKey).not.toBe("aurea-conta-recebimento:t1:0");
    expect(conta.linhas.get("t1")).toMatchObject({ stripeContaId: "acct_novo_1", semAcessoDesde: null });
  });

  it("acesso revogado mas a confirmação FALHA (chave restrita) ⇒ nada marcado, nada criado; segue com a conta", async () => {
    conta.semear("t1", "acct_1");
    stripeMock.accounts.retrieve.mockRejectedValue(acessoRevogado());
    stripeMock.accounts.list.mockRejectedValue(Object.assign(new Error("x"), { type: "StripePermissionError" }));

    const res = await post();

    expect(res.status).toBe(200);
    expect(stripeMock.accounts.create).not.toHaveBeenCalled();
    expect(conta.linhas.get("t1")?.semAcessoDesde).toBeNull();
  });

  it("linha marcada sem acesso e a releitura LÊ ⇒ a marca se desfaz, sem conta nova", async () => {
    conta.semear("t1", "acct_1", { semAcessoDesde: new Date("2026-09-20T00:00:00.000Z") });

    const res = await post();

    expect(res.status).toBe(200);
    expect(stripeMock.accounts.create).not.toHaveBeenCalled();
    expect(conta.linhas.get("t1")?.semAcessoDesde).toBeNull();
    expect(stripeMock.accountLinks.create.mock.calls[0]![0].account).toBe("acct_1");
  });

  it("linha marcada sem acesso e a releitura falha por OUTRO motivo ⇒ 503, NUNCA cria conta na dúvida", async () => {
    conta.semear("t1", "acct_1", { semAcessoDesde: new Date("2026-09-20T00:00:00.000Z") });
    stripeMock.accounts.retrieve.mockRejectedValue(erroDeRede());
    const erro = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const res = await post();

    expect(res.status).toBe(503);
    expect(res.body.code).toBe("RECEBIMENTOS_INDISPONIVEL");
    expect(stripeMock.accounts.create).not.toHaveBeenCalled();
    erro.mockRestore();
  });

  it("linha marcada, a releitura confirma de novo ⇒ troca com a chave da marca EXISTENTE", async () => {
    const marca = new Date("2026-09-20T00:00:00.000Z");
    conta.semear("t1", "acct_velha", { semAcessoDesde: marca });
    stripeMock.accounts.retrieve.mockRejectedValue(acessoRevogado());

    const res = await post();

    expect(res.status).toBe(200);
    expect(stripeMock.accounts.create.mock.calls[0]![1].idempotencyKey).toBe(
      `aurea-conta-recebimento:t1:${marca.getTime()}`
    );
  });

  it("desconectada por evento (terminal) ⇒ cria direto com a chave da desconexão, sem reler", async () => {
    const quando = new Date("2026-09-21T10:00:00.000Z");
    conta.semear("t1", "acct_velha", { desconectadaEm: quando });

    const res = await post();

    expect(res.status).toBe(200);
    expect(stripeMock.accounts.retrieve).not.toHaveBeenCalled();
    expect(stripeMock.accounts.create.mock.calls[0]![1].idempotencyKey).toBe(
      `aurea-conta-recebimento:t1:${quando.getTime()}`
    );
    expect(conta.linhas.get("t1")).toMatchObject({ stripeContaId: "acct_novo_1", desconectadaEm: null });
  });
});

describe("POST /recebimentos/cadastro — erros do Stripe", () => {
  it("StripeIdempotencyError ⇒ 409 CADASTRO_EM_ANDAMENTO", async () => {
    stripeMock.accounts.create.mockRejectedValue(Object.assign(new Error("em voo"), { type: "StripeIdempotencyError" }));
    const res = await post();
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("CADASTRO_EM_ANDAMENTO");
  });

  it("outro erro (ex.: Connect não ativado) ⇒ 503 sem NENHUM detalhe do gateway", async () => {
    stripeMock.accounts.create.mockRejectedValue(
      Object.assign(new Error("You can only create new accounts if you've signed up for Connect"), {
        type: "StripeInvalidRequestError"
      })
    );
    const erro = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const res = await post();

    expect(res.status).toBe(503);
    expect(res.body.code).toBe("RECEBIMENTOS_INDISPONIVEL");
    expect(JSON.stringify(res.body)).not.toMatch(/Connect|signed up/);
    erro.mockRestore();
  });
});

/**
 * Caso real do teste funcional (2026-09-25): o 1º clique foi ANTES de o Connect estar ativado, e o
 * Stripe guardou o erro na chave de idempotência do estabelecimento por 24 h. Depois de ativar,
 * todo clique recebia o mesmo erro do cache (`idempotent-replayed: true`).
 */
describe("POST /recebimentos/cadastro — erro antigo guardado no cache de idempotência", () => {
  const erroDoCache = () =>
    Object.assign(new Error("You can only create new accounts if you've signed up for Connect"), {
      type: "StripeInvalidRequestError",
      headers: { "idempotent-replayed": "true" }
    });

  it("erro REPETIDO do cache ⇒ tenta UMA vez com chave nova e segue", async () => {
    stripeMock.accounts.create
      .mockRejectedValueOnce(erroDoCache())
      .mockImplementationOnce(async () => ({ id: "acct_depois_do_connect" }));
    const aviso = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    const res = await post();

    expect(res.status).toBe(200);
    expect(stripeMock.accounts.create).toHaveBeenCalledTimes(2);
    const [chave1, chave2] = stripeMock.accounts.create.mock.calls.map(([, o]) => o.idempotencyKey);
    expect(chave1).toBe("aurea-conta-recebimento:t1:0");
    expect(chave2).toMatch(/^aurea-conta-recebimento:t1:0:r\d{13}$/);
    // Os PARÂMETROS da nova tentativa são os mesmos (só a chave muda).
    expect(stripeMock.accounts.create.mock.calls[1]![0]).toEqual(stripeMock.accounts.create.mock.calls[0]![0]);
    expect(conta.linhas.get("t1")?.stripeContaId).toBe("acct_depois_do_connect");
    aviso.mockRestore();
  });

  it("a nova tentativa também falha ⇒ 503, e não tenta uma terceira vez", async () => {
    stripeMock.accounts.create.mockRejectedValue(erroDoCache());
    const aviso = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const erro = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const res = await post();

    expect(res.status).toBe(503);
    expect(stripeMock.accounts.create).toHaveBeenCalledTimes(2);
    aviso.mockRestore();
    erro.mockRestore();
  });

  it("erro NOVO (não veio do cache) ⇒ nenhuma nova tentativa", async () => {
    stripeMock.accounts.create.mockRejectedValue(
      Object.assign(new Error("qualquer"), { type: "StripeInvalidRequestError", headers: {} })
    );
    const erro = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const res = await post();

    expect(res.status).toBe(503);
    expect(stripeMock.accounts.create).toHaveBeenCalledTimes(1);
    erro.mockRestore();
  });
});

describe("INVARIANTE 1 — isolamento", () => {
  it("a sessão de t2 só lê e escreve a linha de t2, e só chama o Stripe com a conta de t2", async () => {
    conta.semear("t1", "acct_de_t1", { cadastroEnviado: true });
    conta.semear("t2", "acct_de_t2");
    comoPapel("owner", "t2");

    await get("t2");
    const res = await post({}, "t2");

    expect(res.status).toBe(200);
    for (const [arg] of conta.findUnique.mock.calls) {
      expect(arg.where).toEqual({ tenantId: "t2" });
    }
    for (const [arg] of conta.updateMany.mock.calls) {
      expect(arg.where.tenantId).toBe("t2");
    }
    for (const [id] of stripeMock.accounts.retrieve.mock.calls) {
      expect(id).toBe("acct_de_t2");
    }
    expect(stripeMock.accountLinks.create.mock.calls[0]![0].account).toBe("acct_de_t2");
    expect(conta.linhas.get("t1")).toMatchObject({ stripeContaId: "acct_de_t1", cadastroEnviado: true });
  });
});

describe("rate-limit por TENANT, depois da sessão", () => {
  it("o 11º POST na hora ⇒ 429 para t1, e t2 segue passando", async () => {
    conta.semear("t1", "acct_1");
    for (let i = 0; i < 10; i++) {
      expect((await post()).status).toBe(200);
    }
    expect((await post()).status).toBe(429);

    comoPapel("owner", "t2");
    expect((await post({}, "t2")).status).toBe(200);
  });

  it("o 121º GET na hora ⇒ 429 para t1, e t2 segue passando", async () => {
    for (let i = 0; i < 120; i++) {
      await get();
    }
    expect((await get()).status).toBe(429);

    comoPapel("owner", "t2");
    expect((await get("t2")).status).toBe(200);
  });

  it("um operador que leva 403 NÃO consome a cota do dono", async () => {
    comoPapel("operador");
    for (let i = 0; i < 12; i++) {
      expect((await post()).status).toBe(403);
    }
    comoPapel("owner");
    expect((await post()).status).toBe(200);
  });
});

/**
 * A10 — a AUSÊNCIA de `ensureEntitlement`, provada por COMPORTAMENTO. Com a assinatura vencida no
 * banco, as duas rotas respondem. Quem pendurar o portão recebe 402 aqui (o `EntitlementsService`
 * lê esta mesma `subscription.findUnique`) e precisa ler a justificativa em `routes.ts`.
 */
describe("A10 — sem entitlement, por comportamento", () => {
  beforeEach(() => {
    prismaMock.subscription.findUnique.mockResolvedValue({
      tenantId: "t1",
      moduleKey: "agendamento",
      status: "cancelada",
      trialEndsAt: new Date("2026-01-01T00:00:00.000Z"),
      fimDoPeriodo: new Date("2026-02-01T00:00:00.000Z"),
      planoKey: "basico",
      cancelaNoFimDoPeriodo: false,
      pagamentoPendente: false
    });
  });

  it("assinatura vencida: GET ⇒ 200", async () => {
    expect((await get()).status).toBe(200);
  });

  it("assinatura vencida: POST ⇒ 200 (quem vai reativar não perde o cadastro do Stripe)", async () => {
    expect((await post()).status).toBe(200);
  });
});

describe("fail-closed sem STRIPE_SECRET_KEY", () => {
  it("GET ⇒ 200 com o estado do banco (a tela continua), POST ⇒ 503, /health responde", async () => {
    env.STRIPE_SECRET_KEY = undefined;
    conta.semear("t1", "acct_1", { cadastroEnviado: true });

    const leitura = await get();
    expect(leitura.status).toBe(200);
    expect(leitura.body.estado).toBe("em_analise");
    expect(stripeMock.accounts.retrieve).not.toHaveBeenCalled();

    const cadastro = await post();
    expect(cadastro.status).toBe(503);
    expect(cadastro.body.code).toBe("RECEBIMENTOS_INDISPONIVEL");

    expect((await request(app).get("/health")).status).toBe(200);
  });
});

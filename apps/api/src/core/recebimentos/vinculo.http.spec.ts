import "reflect-metadata";
import { describe, it, expect, beforeEach, vi } from "vitest";
import request from "supertest";

/**
 * Teste HTTP do VÍNCULO da conta Stripe que o lojista já tem (core/0041, #132), com as cadeias REAIS de middleware.
 *
 * O que trava, em ordem de importância:
 * (a) USO ÚNICO do código: o `state` é consumido antes de falar com o Stripe; o segundo envio não chama o Stripe;
 * (b) INVARIANTE 1: o `state` é do estabelecimento E do usuário da sessão; o `acct_` só vem do Stripe;
 * (c) DINHEIRO: uma conta que já cobrou (carimbo ou sessão de pagamento) nunca é trocada; a marca "sem acesso" sozinha
 *     não basta;
 * (d) desfazer a conexão só de conta que nenhum estabelecimento usa viva;
 * (e) só o dono; corpo estrito; fail-closed sem configuração; modo da chave (`rk_live_` é produção).
 */
const { prismaMock, stripeMock } = vi.hoisted(() => {
  process.env.STRIPE_SECRET_KEY = "sk_test_0041_http";
  process.env.STRIPE_CONNECT_CLIENT_ID = "ca_0041teste";
  return {
    prismaMock: {
      user: { findUnique: vi.fn() },
      tenant: { findUnique: vi.fn() },
      subscription: { findUnique: vi.fn() },
      sessaoPagamento: { findFirst: vi.fn() },
      contaRecebimento: {} as Record<string, unknown>,
      estadoOAuthRecebimento: {} as Record<string, unknown>
    },
    stripeMock: {
      accounts: { create: vi.fn(), retrieve: vi.fn(), list: vi.fn() },
      accountLinks: { create: vi.fn() },
      oauth: { authorizeUrl: vi.fn(), token: vi.fn(), deauthorize: vi.fn() }
    }
  };
});

vi.mock("../../shared/infra/prisma/client", () => ({ prisma: prismaMock }));
vi.mock("../../shared/infra/stripe/StripeClient", async (original) => {
  const real = await original<typeof import("../../shared/infra/stripe/StripeClient")>();
  return { ...real, obterStripe: () => stripeMock };
});

import { HEADER_SESSAO_ESPERADA } from "@aurea/contracts";
import { container } from "../../container";
import { HoldStoreMemoria } from "../../shared/infra/contadores/HoldStoreMemoria";
import { FilaNotificacoesMemoria } from "../../modules/agendamento/services/notificacoes/FilaNotificacoesMemoria";
container.registerInstance("HoldStore", new HoldStoreMemoria());
container.registerInstance("FilaNotificacoes", new FilaNotificacoesMemoria());
container.registerInstance("PrismaClient", prismaMock);

import { createApp } from "../../app";
import { env } from "../../env";
import { tokenDeSessao, usuarioDaSessao } from "../../shared/testing/sessao";
import { criarContaRecebimentoFalsa, criarEstadosOAuthFalsos } from "../../shared/testing/contaRecebimentoFalsa";
import {
  rateLimitCadastroRecebimento,
  rateLimitConfirmarVinculo,
  rateLimitIniciarVinculo,
  rateLimitRecebimentos
} from "./http/rateLimitRecebimentos";
import { CABECALHO_PROPRIO } from "../../shared/testing/cabecalhoProprio";
import { hashToken } from "../../shared/infra/tokens/tokenOpaco";

const app = createApp();

function comSessao(req: request.Test, tenantId = "t1", userId = "u1") {
  return req.set(CABECALHO_PROPRIO).set("Cookie", `aurea.token=${tokenDeSessao({ tenantId, userId })}`);
}
const iniciar = (corpo: object = {}, tenantId = "t1", userId = "u1") =>
  comSessao(request(app).post("/recebimentos/vinculo"), tenantId, userId).send(corpo);
const confirmar = (corpo: object, tenantId = "t1", userId = "u1") =>
  comSessao(request(app).post("/recebimentos/vinculo/confirmar"), tenantId, userId).send(corpo);
const get = (tenantId = "t1") => comSessao(request(app).get("/recebimentos"), tenantId);

function comoPapel(role: string, tenantId = "t1") {
  prismaMock.user.findUnique.mockResolvedValue(usuarioDaSessao({ role, tenantId }));
}

/** O `state` em claro que o `POST /vinculo` pôs na URL de autorização. */
function stateDaUltimaUrl(): string {
  const chamadas = stripeMock.oauth.authorizeUrl.mock.calls;
  return chamadas[chamadas.length - 1]![0].state as string;
}

/** Inicia como o dono de `t1` e devolve o corpo de confirmação com o `state` dele. */
async function iniciarEPegarState(tenantId = "t1", userId = "u1") {
  comoPapel("owner", tenantId);
  const r = await iniciar({}, tenantId, userId);
  expect(r.status).toBe(200);
  return { code: "ac_codigoDeTeste123", state: stateDaUltimaUrl() };
}

function respostaToken(over: Record<string, unknown> = {}) {
  return { stripe_user_id: "acct_existente", scope: "read_write", livemode: false, token_type: "bearer", ...over };
}

function contaLida(id: string, over: Record<string, unknown> = {}) {
  return {
    id,
    details_submitted: true,
    charges_enabled: true,
    payouts_enabled: true,
    capabilities: {},
    requirements: { currently_due: [], past_due: [], current_deadline: null, disabled_reason: null },
    lastResponse: { headers: { date: new Date().toUTCString() } },
    ...over
  };
}

let conta: ReturnType<typeof criarContaRecebimentoFalsa>;
let estados: ReturnType<typeof criarEstadosOAuthFalsos>;

beforeEach(async () => {
  vi.clearAllMocks();
  env.STRIPE_SECRET_KEY = "sk_test_0041_http";
  env.STRIPE_CONNECT_CLIENT_ID = "ca_0041teste";
  env.APP_PAINEL_URL = "http://localhost:5173";

  conta = criarContaRecebimentoFalsa();
  estados = criarEstadosOAuthFalsos();
  prismaMock.contaRecebimento = conta;
  prismaMock.estadoOAuthRecebimento = estados;

  comoPapel("owner");
  prismaMock.tenant.findUnique.mockImplementation(async ({ where }: { where: { id: string } }) => ({
    id: where.id,
    slug: `slug-${where.id}`,
    nome: `Nome de ${where.id}`,
    status: "ativo"
  }));
  prismaMock.subscription.findUnique.mockResolvedValue(null);
  prismaMock.sessaoPagamento.findFirst.mockResolvedValue(null);

  stripeMock.oauth.authorizeUrl.mockImplementation(
    (p: { state: string }) => `https://connect.stripe.com/oauth/authorize?state=${p.state}`
  );
  stripeMock.oauth.token.mockResolvedValue(respostaToken());
  stripeMock.oauth.deauthorize.mockResolvedValue({ stripe_user_id: "acct_existente" });
  stripeMock.accounts.retrieve.mockImplementation(async (id: string) => contaLida(id));
  stripeMock.accounts.list.mockResolvedValue({ data: [] });

  for (const t of ["t1", "t2"]) {
    await rateLimitRecebimentos.resetKey(t);
    await rateLimitCadastroRecebimento.resetKey(t);
    await rateLimitIniciarVinculo.resetKey(t);
    await rateLimitConfirmarVinculo.resetKey(t);
  }
});

describe("POST /recebimentos/vinculo — portões e o `state`", () => {
  it("sem sessão ⇒ 401; operador/admin ⇒ 403 (papel do BANCO); suspenso ⇒ 404 — nada gravado", async () => {
    expect((await request(app).post("/recebimentos/vinculo").send({})).status).toBe(401);
    for (const role of ["operador", "admin"]) {
      comoPapel(role);
      const r = await iniciar();
      expect(r.status).toBe(403);
      expect(r.body.code).toBe("PAPEL_INSUFICIENTE");
    }
    comoPapel("owner");
    prismaMock.tenant.findUnique.mockResolvedValue({ id: "t1", slug: "s", nome: "n", status: "suspenso" });
    expect((await iniciar()).status).toBe(404);
    expect(estados.upsert).not.toHaveBeenCalled();
    expect(stripeMock.oauth.authorizeUrl).not.toHaveBeenCalled();
  });

  it("corpo com `tenantId` ⇒ 400 (recusado, não ignorado)", async () => {
    const r = await iniciar({ tenantId: "t2" });
    expect(r.status).toBe(400);
    expect(estados.upsert).not.toHaveBeenCalled();
  });

  it("URL só com dado de env; o `state` é aleatório e só o HASH fica no banco, preso a tenant + usuário", async () => {
    const r = await iniciar();
    expect(r.status).toBe(200);
    const params = stripeMock.oauth.authorizeUrl.mock.calls[0]![0];
    expect(params).toMatchObject({
      response_type: "code",
      client_id: "ca_0041teste",
      scope: "read_write",
      redirect_uri: "http://localhost:5173/recebimentos/vinculo"
    });
    expect(params.state).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(r.body).toEqual({ url: `https://connect.stripe.com/oauth/authorize?state=${params.state}` });

    const guardado = estados.linhas.get("t1")!;
    expect(guardado).toMatchObject({ tenantId: "t1", userId: "u1", stateHash: hashToken(params.state) });
    expect(JSON.stringify(guardado)).not.toContain(params.state);
    expect((guardado.expiraEm as Date).getTime()).toBeGreaterThan(Date.now() + 9 * 60 * 1000);
  });

  it("um pedido novo SUBSTITUI o anterior (um pendente por estabelecimento)", async () => {
    await iniciar();
    const primeiro = stateDaUltimaUrl();
    await iniciar();
    expect(estados.linhas.size).toBe(1);
    expect(estados.linhas.get("t1")!.stateHash).not.toBe(hashToken(primeiro));
  });

  it("conta que já cobrou (carimbo) ⇒ 409 VINCULO_NAO_PERMITIDO, nada gravado", async () => {
    conta.semear("t1", "acct_criada", { cobrancasHabilitadasDesde: new Date("2026-10-01T00:00:00Z") });
    const r = await iniciar();
    expect(r.status).toBe(409);
    expect(r.body.code).toBe("VINCULO_NAO_PERMITIDO");
    expect(estados.upsert).not.toHaveBeenCalled();
  });

  it("conta sem carimbo mas COM sessão de pagamento (a porta) ⇒ 409, com tenant E conta na consulta", async () => {
    conta.semear("t1", "acct_criada");
    prismaMock.sessaoPagamento.findFirst.mockResolvedValue({ id: "s1" });
    const r = await iniciar();
    expect(r.status).toBe(409);
    expect(prismaMock.sessaoPagamento.findFirst).toHaveBeenCalledWith({
      where: { tenantId: "t1", stripeContaId: "acct_criada" },
      select: { id: true }
    });
  });

  it("marca 'sem acesso' SOZINHA não libera a troca de uma conta que cobrou", async () => {
    conta.semear("t1", "acct_criada", {
      semAcessoDesde: new Date(),
      cobrancasHabilitadasDesde: new Date("2026-10-01T00:00:00Z")
    });
    expect((await iniciar()).status).toBe(409);
  });

  it("conta DESCONECTADA pelo evento ⇒ pode (terminal), mesmo tendo cobrado", async () => {
    conta.semear("t1", "acct_velha", {
      desconectadaEm: new Date(),
      cobrancasHabilitadasDesde: new Date("2026-10-01T00:00:00Z")
    });
    expect((await iniciar()).status).toBe(200);
  });

  it("sem `client_id` ⇒ 503 e o GET diz podeVincular false", async () => {
    env.STRIPE_CONNECT_CLIENT_ID = undefined;
    const r = await iniciar();
    expect(r.status).toBe(503);
    expect(r.body.code).toBe("RECEBIMENTOS_INDISPONIVEL");
    expect((await get()).body.podeVincular).toBe(false);
  });

  it("chave de PRODUÇÃO com o painel em localhost ⇒ 503 (o redirect de produção exige https)", async () => {
    env.STRIPE_SECRET_KEY = "rk_live_0041";
    expect((await iniciar()).status).toBe(503);
  });

  it("GET: podeVincular só para o dono", async () => {
    expect((await get()).body).toMatchObject({ estado: "nao_conectada", origem: null, podeVincular: true });
    comoPapel("operador");
    expect((await get()).body.podeVincular).toBe(false);
  });
});

describe("POST /recebimentos/vinculo/confirmar — uso único (C5)", () => {
  it("o primeiro vincula; o SEGUNDO envio do mesmo `state` ⇒ 400 sem chamar o Stripe", async () => {
    const corpo = await iniciarEPegarState();

    const r1 = await confirmar(corpo);
    expect(r1.status).toBe(200);
    expect(r1.body).toMatchObject({ estado: "ativa", origem: "vinculada" });
    expect(JSON.stringify(r1.body)).not.toContain("acct_");

    const r2 = await confirmar(corpo);
    expect(r2.status).toBe(400);
    expect(r2.body.code).toBe("VINCULO_EXPIRADO");
    expect(stripeMock.oauth.token).toHaveBeenCalledTimes(1);
  });

  it("troca o código sem retentativa automática, e lê só o id da conta (vincula com origem e vinculadaEm)", async () => {
    const corpo = await iniciarEPegarState();
    await confirmar(corpo);
    expect(stripeMock.oauth.token).toHaveBeenCalledWith(
      { grant_type: "authorization_code", code: "ac_codigoDeTeste123" },
      expect.objectContaining({ maxNetworkRetries: 0 })
    );
    expect(conta.create).toHaveBeenCalledWith({
      data: { tenantId: "t1", stripeContaId: "acct_existente", origem: "vinculada", vinculadaEm: expect.any(Date) }
    });
  });

  it("`state` de OUTRO estabelecimento ⇒ 400 sem Stripe (e o de t2 continua valendo para t2)", async () => {
    const deT2 = await iniciarEPegarState("t2");
    comoPapel("owner", "t1");
    const r = await confirmar(deT2, "t1");
    expect(r.status).toBe(400);
    expect(stripeMock.oauth.token).not.toHaveBeenCalled();
    expect(estados.linhas.has("t2")).toBe(true);
  });

  it("`state` de OUTRO usuário do mesmo estabelecimento ⇒ 400 sem Stripe", async () => {
    const corpo = await iniciarEPegarState("t1", "u1");
    comoPapel("owner");
    const r = await confirmar(corpo, "t1", "u9");
    expect(r.status).toBe(400);
    expect(stripeMock.oauth.token).not.toHaveBeenCalled();
  });

  it("`state` vencido ⇒ 400 sem Stripe", async () => {
    const corpo = await iniciarEPegarState();
    estados.linhas.get("t1")!.expiraEm = new Date(Date.now() - 1000);
    const r = await confirmar(corpo);
    expect(r.status).toBe(400);
    expect(stripeMock.oauth.token).not.toHaveBeenCalled();
  });

  it("código recusado pelo Stripe (`invalid_grant`) ⇒ 400 VINCULO_EXPIRADO, nada gravado", async () => {
    const corpo = await iniciarEPegarState();
    stripeMock.oauth.token.mockRejectedValue(Object.assign(new Error("no"), { type: "StripeInvalidGrantError" }));
    const r = await confirmar(corpo);
    expect(r.status).toBe(400);
    expect(r.body.code).toBe("VINCULO_EXPIRADO");
    expect(conta.linhas.size).toBe(0);
  });

  it("o log do erro da troca nunca leva o código", async () => {
    const corpo = await iniciarEPegarState();
    const erro = vi.spyOn(console, "error").mockImplementation(() => undefined);
    stripeMock.oauth.token.mockRejectedValue(
      Object.assign(new Error("Authorization code does not exist: ac_codigoDeTeste123"), { type: "StripeAPIError" })
    );
    expect((await confirmar(corpo)).status).toBe(503);
    expect(erro.mock.calls.flat().join(" ")).not.toContain("ac_codigoDeTeste123");
    erro.mockRestore();
  });

  it("a tela é de outro usuário ⇒ 409 SESSAO_DIVERGENTE, nada consumido, sem Stripe", async () => {
    const corpo = await iniciarEPegarState();
    const r = await comSessao(request(app).post("/recebimentos/vinculo/confirmar"))
      .set(HEADER_SESSAO_ESPERADA, "u2")
      .send(corpo);
    expect(r.status).toBe(409);
    expect(r.body.code).toBe("SESSAO_DIVERGENTE");
    expect(estados.linhas.has("t1")).toBe(true);
    expect(stripeMock.oauth.token).not.toHaveBeenCalled();
  });

  it.each([{ account: "acct_x" }, { stripeContaId: "acct_x" }, { tenantId: "t2" }])(
    "corpo com campo a mais (%o) ⇒ 400, nada consumido",
    async (extra) => {
      const corpo = await iniciarEPegarState();
      const r = await confirmar({ ...corpo, ...extra });
      expect(r.status).toBe(400);
      expect(estados.linhas.has("t1")).toBe(true);
    }
  );

  it("operador ⇒ 403 sem consumir", async () => {
    const corpo = await iniciarEPegarState();
    comoPapel("operador");
    expect((await confirmar(corpo)).status).toBe(403);
    expect(estados.linhas.has("t1")).toBe(true);
  });
});

describe("POST /recebimentos/vinculo/confirmar — a resposta do Stripe (C7)", () => {
  it.each([
    ["modo divergente", { livemode: true }],
    ["escopo errado", { scope: "read_only" }]
  ])("%s ⇒ 503, nada gravado, e a conexão é desfeita (ninguém a usa)", async (_n, over) => {
    const corpo = await iniciarEPegarState();
    stripeMock.oauth.token.mockResolvedValue(respostaToken(over));
    const r = await confirmar(corpo);
    expect(r.status).toBe(503);
    expect(conta.linhas.size).toBe(0);
    expect(stripeMock.oauth.deauthorize).toHaveBeenCalledWith(
      { client_id: "ca_0041teste", stripe_user_id: "acct_existente" },
      expect.objectContaining({ maxNetworkRetries: 0 })
    );
  });

  it("`acct_` malformado ⇒ 503, nada gravado, nada desfeito (não há o que desfazer com segurança)", async () => {
    const corpo = await iniciarEPegarState();
    stripeMock.oauth.token.mockResolvedValue(respostaToken({ stripe_user_id: "acct_x; drop" }));
    expect((await confirmar(corpo)).status).toBe(503);
    expect(stripeMock.oauth.deauthorize).not.toHaveBeenCalled();
  });

  it("chave restrita de PRODUÇÃO (`rk_live_`) com livemode true ⇒ vincula (a chave restrita é produção)", async () => {
    env.STRIPE_SECRET_KEY = "rk_live_0041";
    env.APP_PAINEL_URL = "https://painel.aurea.app";
    const corpo = await iniciarEPegarState();
    stripeMock.oauth.token.mockResolvedValue(respostaToken({ livemode: true }));
    const r = await confirmar(corpo);
    expect(r.status).toBe(200);
    expect(r.body.origem).toBe("vinculada");
  });
});

describe("POST /recebimentos/vinculo/confirmar — onde dá para vincular (C9, C10, E1–E8)", () => {
  it("troca uma conta CRIADA que nunca cobrou: origem vinculada, carimbo zerado, vinculadaEm gravado", async () => {
    conta.semear("t1", "acct_criada", { cadastroEnviado: false });
    const corpo = await iniciarEPegarState();
    const r = await confirmar(corpo);
    expect(r.status).toBe(200);
    expect(conta.linhas.get("t1")).toMatchObject({ stripeContaId: "acct_existente", origem: "vinculada" });
    expect(conta.linhas.get("t1")!.vinculadaEm).toBeInstanceOf(Date);
  });

  it("a conta passou a cobrar enquanto o dono estava no Stripe (sessão nova) ⇒ 409 e a conexão é desfeita", async () => {
    conta.semear("t1", "acct_criada");
    const corpo = await iniciarEPegarState();
    // Início e pré-checagem: nunca cobrou. Logo antes de escrever: já cobrou.
    prismaMock.sessaoPagamento.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: "s1" })
      .mockResolvedValue({ id: "s1" });
    const r = await confirmar(corpo);
    expect(r.status).toBe(409);
    expect(r.body.code).toBe("VINCULO_NAO_PERMITIDO");
    expect(conta.linhas.get("t1")!.stripeContaId).toBe("acct_criada");
    expect(stripeMock.oauth.deauthorize).toHaveBeenCalled();
  });

  it("a conta foi carimbada entre a pré-checagem e a escrita ⇒ o `where` do escritor segura (count 0) ⇒ 409", async () => {
    conta.semear("t1", "acct_criada");
    const corpo = await iniciarEPegarState();
    stripeMock.oauth.token.mockImplementation(async () => {
      conta.linhas.get("t1")!.cobrancasHabilitadasDesde = new Date();
      return respostaToken();
    });
    const r = await confirmar(corpo);
    expect(r.status).toBe(409);
    expect(conta.linhas.get("t1")!.stripeContaId).toBe("acct_criada");
  });

  it("conta que já cobrou ⇒ 409 ANTES de trocar o código (o código não usado vence sozinho)", async () => {
    const corpo = await iniciarEPegarState();
    conta.semear("t1", "acct_criada", { cobrancasHabilitadasDesde: new Date() });
    const r = await confirmar(corpo);
    expect(r.status).toBe(409);
    expect(stripeMock.oauth.token).not.toHaveBeenCalled();
  });

  it("conta Stripe já VIVA em outro estabelecimento ⇒ 409 CONTA_STRIPE_EM_USO e NADA desfeito", async () => {
    conta.semear("t2", "acct_existente", { cobrancasHabilitadas: true });
    const corpo = await iniciarEPegarState();
    const r = await confirmar(corpo);
    expect(r.status).toBe(409);
    expect(r.body.code).toBe("CONTA_STRIPE_EM_USO");
    expect(stripeMock.oauth.deauthorize).not.toHaveBeenCalled();
    expect(conta.linhas.get("t2")!.stripeContaId).toBe("acct_existente");
  });

  it("conta Stripe numa linha DESCONECTADA de outro estabelecimento ⇒ 409 e a conexão nova é desfeita", async () => {
    conta.semear("t2", "acct_existente", { desconectadaEm: new Date() });
    const corpo = await iniciarEPegarState();
    const r = await confirmar(corpo);
    expect(r.status).toBe(409);
    expect(r.body.code).toBe("CONTA_STRIPE_EM_USO");
    expect(stripeMock.oauth.deauthorize).toHaveBeenCalledTimes(1);
  });

  it("a MESMA conta criada pelo Aurea, desconectada e autorizada de novo ⇒ continua CRIADA, com o carimbo", async () => {
    const carimbo = new Date("2026-10-01T00:00:00Z");
    conta.semear("t1", "acct_existente", { desconectadaEm: new Date(), cobrancasHabilitadasDesde: carimbo });
    const corpo = await iniciarEPegarState();
    const r = await confirmar(corpo);
    expect(r.status).toBe(200);
    const linha = conta.linhas.get("t1")!;
    expect(linha).toMatchObject({ origem: "criada", desconectadaEm: null, cobrancasHabilitadasDesde: carimbo });
    expect(linha.vinculadaEm).toBeInstanceOf(Date);
    expect(stripeMock.oauth.deauthorize).not.toHaveBeenCalled();
  });
});

describe("POST /recebimentos/cadastro com conta vinculada (C14)", () => {
  it("vinculada viva ⇒ 409 CONTA_VINCULADA, sem chamar o Stripe", async () => {
    conta.semear("t1", "acct_existente", { origem: "vinculada", pendenciasAbertas: 2 });
    const r = await comSessao(request(app).post("/recebimentos/cadastro")).send({});
    expect(r.status).toBe(409);
    expect(r.body.code).toBe("CONTA_VINCULADA");
    expect(stripeMock.accountLinks.create).not.toHaveBeenCalled();
    expect(stripeMock.accounts.retrieve).not.toHaveBeenCalled();
  });

  it("vinculada com a marca sem acesso que a releitura DESFAZ ⇒ 409, nunca um link para ela", async () => {
    conta.semear("t1", "acct_existente", { origem: "vinculada", semAcessoDesde: new Date() });
    stripeMock.accounts.retrieve.mockImplementation(async (id: string) =>
      contaLida(id, { charges_enabled: false, details_submitted: false })
    );
    const r = await comSessao(request(app).post("/recebimentos/cadastro")).send({});
    expect(r.status).toBe(409);
    expect(r.body.code).toBe("CONTA_VINCULADA");
    expect(stripeMock.accountLinks.create).not.toHaveBeenCalled();
  });
});

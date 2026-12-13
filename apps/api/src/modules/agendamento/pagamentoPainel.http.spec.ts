import "reflect-metadata";
import { describe, it, expect, beforeEach, vi } from "vitest";
import request from "supertest";

/**
 * Teste HTTP da SUPERFÍCIE PRIVADA do pagamento online (agendamento/0029, tarefas A15, A18 e A20), pela cadeia
 * REAL `ensureAuthenticated → withTenant → ensureEntitlement("agendamento") [→ ensurePapel] → handler`.
 *
 * O papel vem da LINHA do usuário (`ensureAuthenticated` relê o banco), então "admin" aqui é o
 * `user.findUnique` devolvendo `role: "admin"`, não um token forjado.
 *
 * O que trava:
 * - o modo de cobrança: só o dono; ligar exige `podeCobrar`; desligar sempre; o `upsert` cria a linha com os
 *   padrões completos; o `PUT /config` geral não mexe no campo; o `GET /config` o devolve;
 * - pendências: a contagem para todos, os itens só para o dono;
 * - reembolso manual: só o dono; sessão de outro tenant ⇒ 404;
 * - cancelar pelo painel uma reserva paga ⇒ cancelamento + pedido de reembolso numa `$transaction`, DEPOIS o
 *   `refunds.create` com `refund_application_fee: true`;
 * - INVARIANTE 2: assinatura vencida ⇒ 402 em todas, com zero chamadas ao Stripe.
 */
const { prismaMock, stripeFake, obterStripeMock, tx } = vi.hoisted(() => {
  process.env.STRIPE_SECRET_KEY = "sk_test_0029_http_painel";
  const modelo = () => ({
    findFirst: vi.fn(),
    findUnique: vi.fn(),
    findMany: vi.fn(),
    count: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
    upsert: vi.fn(),
    delete: vi.fn(),
    deleteMany: vi.fn()
  });
  const stripeFake = {
    checkout: { sessions: { create: vi.fn(), expire: vi.fn(), retrieve: vi.fn() } },
    refunds: { create: vi.fn(), list: vi.fn(), retrieve: vi.fn() },
    paymentIntents: { retrieve: vi.fn(), cancel: vi.fn() },
    charges: { retrieve: vi.fn() },
    applicationFees: { createRefund: vi.fn() },
    accounts: { retrieve: vi.fn(), list: vi.fn() }
  };
  return {
    stripeFake,
    obterStripeMock: vi.fn(() => stripeFake),
    tx: {
      reserva: { updateMany: vi.fn() },
      sessaoPagamento: { updateMany: vi.fn() },
      pagamentoReserva: { updateMany: vi.fn() }
    },
    prismaMock: {
      tenant: modelo(),
      user: modelo(),
      subscription: modelo(),
      agendamentoConfig: modelo(),
      contaRecebimento: modelo(),
      servico: modelo(),
      profissional: modelo(),
      reserva: modelo(),
      reservaServico: modelo(),
      pagamentoReserva: modelo(),
      sessaoPagamento: modelo(),
      contestacaoPagamento: modelo(),
      $transaction: vi.fn()
    }
  };
});

// core/0025 (D6): o prazo do enfileiramento pós-commit, curto aqui — a fila pendurada é simulada com uma promessa que
// nunca resolve, e o teste prova que a resposta não a espera.
vi.mock("./services/notificacoes/FilaNotificacoes", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./services/notificacoes/FilaNotificacoes")>()),
  PRAZO_ENFILEIRAR_POS_COMMIT_MS: 50
}));
vi.mock("../../shared/infra/prisma/client", () => ({ prisma: prismaMock }));
vi.mock("../../shared/infra/stripe/StripeClient", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../shared/infra/stripe/StripeClient")>()),
  obterStripe: obterStripeMock
}));

import { container } from "../../container";
import { HoldStoreMemoria } from "../../shared/infra/contadores/HoldStoreMemoria";
import { FilaNotificacoesMemoria } from "./services/notificacoes/FilaNotificacoesMemoria";
container.registerInstance("FilaNotificacoes", new FilaNotificacoesMemoria());
container.registerInstance("HoldStore", new HoldStoreMemoria());
container.registerInstance("PrismaClient", prismaMock);

import { AgendamentoConfigInput } from "@aurea/contracts";
import { createApp } from "../../app";
import { linhaPadrao } from "../../shared/testing/contaRecebimentoFalsa";
import { tokenDeSessao, usuarioDaSessao } from "../../shared/testing/sessao";
import { AgendarNotificacaoService } from "./services/notificacoes/AgendarNotificacaoService";

const app = createApp();
const BASE = "/modules/agendamento";
const TOKEN = tokenDeSessao();
const R_ID = "33333333-3333-4333-8333-333333333333";
const S_ID = "77777777-7777-4777-8777-777777777777";
const DIA_MS = 24 * 60 * 60 * 1000;

type Papel = "owner" | "admin" | "operador";

function comoPapel(role: Papel) {
  prismaMock.user.findUnique.mockResolvedValue(usuarioDaSessao({ role }));
}

const contaAtiva = () => ({
  ...linhaPadrao("t1", "acct_1"),
  cadastroEnviado: true,
  cobrancasHabilitadas: true,
  repassesHabilitados: true
});

function chamadasAoStripe(): number {
  const espioes = Object.values(stripeFake).flatMap((g) =>
    Object.values(g).flatMap((m) => (typeof m === "function" ? [m] : Object.values(m)))
  ) as Array<ReturnType<typeof vi.fn>>;
  return obterStripeMock.mock.calls.length + espioes.reduce((s, f) => s + f.mock.calls.length, 0);
}

function padroes() {
  for (const [nome, m] of Object.entries(prismaMock)) {
    if (nome === "$transaction") continue;
    const mod = m as Record<string, ReturnType<typeof vi.fn>>;
    mod.findFirst!.mockResolvedValue(null);
    mod.findUnique!.mockResolvedValue(null);
    mod.findMany!.mockResolvedValue([]);
    mod.count!.mockResolvedValue(0);
    mod.updateMany!.mockResolvedValue({ count: 0 });
  }
  prismaMock.$transaction.mockImplementation(async (corpo: (t: typeof tx) => Promise<unknown>) => corpo(tx));
  tx.reserva.updateMany.mockResolvedValue({ count: 1 });
  tx.sessaoPagamento.updateMany.mockResolvedValue({ count: 1 });
  tx.pagamentoReserva.updateMany.mockResolvedValue({ count: 1 });
  prismaMock.tenant.findUnique.mockResolvedValue({ id: "t1", slug: "demo", status: "ativo" });
  prismaMock.subscription.findUnique.mockResolvedValue({ status: "ativa" });
  prismaMock.contaRecebimento.findUnique.mockResolvedValue(contaAtiva());
  prismaMock.agendamentoConfig.upsert.mockImplementation(async (args: { create: Record<string, unknown>; select?: Record<string, boolean> }) =>
    // O `PUT` do card (0029/0030) seleciona só os campos dele; o `PUT /config` geral, o `configSelect` inteiro.
    args.select && Object.keys(args.select).length <= 2 && args.select.pagamentoOnline
      ? { pagamentoOnline: args.create.pagamentoOnline, prazoReembolsoHoras: args.create.prazoReembolsoHoras }
      : { ...args.create, pagamentoOnline: "desligado" }
  );
  comoPapel("owner");
}

function assinaturaVencida() {
  prismaMock.subscription.findUnique.mockResolvedValue({
    status: "trial",
    trialEndsAt: new Date(Date.now() - 200 * DIA_MS)
  });
}

const auth = <T extends { set: (k: string, v: string) => T }>(r: T) => r.set("Authorization", `Bearer ${TOKEN}`);
const putModo = (modo: string) => auth(request(app).put(`${BASE}/config/pagamento-online`)).send({ modo });
const reembolsoManual = (sessaoId = S_ID, corpo: object = {}) =>
  auth(request(app).post(`${BASE}/pagamentos/sessoes/${sessaoId}/reembolso-manual`)).send(corpo);

beforeEach(() => {
  vi.resetAllMocks();
  vi.restoreAllMocks();
  obterStripeMock.mockImplementation(() => stripeFake);
  padroes();
});

describe("PUT /config/pagamento-online — o modo de cobrança (A18, T14)", () => {
  it("dono com conta ativa liga ⇒ 200 { pagamentoOnline }, upsert por tenantId com update SÓ do campo", async () => {
    const res = await putModo("opcional");

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ pagamentoOnline: "opcional", prazoReembolsoHoras: 24 });
    const args = prismaMock.agendamentoConfig.upsert.mock.calls[0]![0];
    expect(args.where).toEqual({ tenantId: "t1" });
    // Sem o prazo no corpo, o update não o toca (0030: ausente = mantém).
    expect(args.update).toEqual({ pagamentoOnline: "opcional" });
    expect(prismaMock.contaRecebimento.findUnique).toHaveBeenCalledWith({ where: { tenantId: "t1" } });
    expect(chamadasAoStripe()).toBe(0);
  });

  it("tenant SEM linha de config ⇒ o create é COMPLETO (lembretesMinutosAntes e demais padrões) + o modo", async () => {
    const res = await putModo("obrigatorio");

    expect(res.status).toBe(200);
    const { create } = prismaMock.agendamentoConfig.upsert.mock.calls[0]![0];
    expect(create).toEqual({
      tenantId: "t1",
      ...AgendamentoConfigInput.parse({}),
      pagamentoOnline: "obrigatorio",
      prazoReembolsoHoras: 24
    });
    expect(Array.isArray(create.lembretesMinutosAntes)).toBe(true);
    expect(create.timezone).toBe("America/Sao_Paulo");
  });

  it.each<[Papel]>([["admin"], ["operador"]])("%s ⇒ 403 PAPEL_INSUFICIENTE, nada lido nem escrito", async (papel) => {
    comoPapel(papel);

    const res = await putModo("opcional");

    expect(res.status).toBe(403);
    expect(res.body.code).toBe("PAPEL_INSUFICIENTE");
    expect(prismaMock.agendamentoConfig.upsert).not.toHaveBeenCalled();
    expect(prismaMock.contaRecebimento.findUnique).not.toHaveBeenCalled();
  });

  it.each([
    ["sem conta de recebimento", null],
    ["conta em análise", { ...linhaPadrao("t1", "acct_1"), cadastroEnviado: true }],
    ["conta desconectada", { ...contaAtiva(), desconectadaEm: new Date() }]
  ])("%s ⇒ ligar dá 409 CONTA_RECEBIMENTO_INDISPONIVEL, sem escrita", async (_caso, linha) => {
    prismaMock.contaRecebimento.findUnique.mockResolvedValue(linha);

    for (const modo of ["opcional", "obrigatorio"]) {
      const res = await putModo(modo);
      expect(res.status, modo).toBe(409);
      expect(res.body.code, modo).toBe("CONTA_RECEBIMENTO_INDISPONIVEL");
    }
    expect(prismaMock.agendamentoConfig.upsert).not.toHaveBeenCalled();
  });

  it("desligar é SEMPRE permitido — sem conta, sem nem ler a conta", async () => {
    prismaMock.contaRecebimento.findUnique.mockResolvedValue(null);

    const res = await putModo("desligado");

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ pagamentoOnline: "desligado", prazoReembolsoHoras: 24 });
    expect(prismaMock.contaRecebimento.findUnique).not.toHaveBeenCalled();
  });

  it("0030: o prazo de devolução vai no mesmo PUT (só o dono), validado de 0 a 720", async () => {
    const res = await auth(request(app).put(`${BASE}/config/pagamento-online`)).send({
      modo: "desligado",
      prazoReembolsoHoras: 48
    });
    expect(res.status).toBe(200);
    expect(prismaMock.agendamentoConfig.upsert.mock.calls[0]![0].update).toEqual({
      pagamentoOnline: "desligado",
      prazoReembolsoHoras: 48
    });

    for (const ruim of [-1, 721, 1.5, "24"]) {
      const r = await auth(request(app).put(`${BASE}/config/pagamento-online`)).send({
        modo: "desligado",
        prazoReembolsoHoras: ruim
      });
      expect(r.status).toBe(400);
    }
  });

  it("0030: modo ligado JÁ gravado + conta sem poder cobrar (E4) ⇒ mudar só o prazo passa (podeCobrar só na transição)", async () => {
    prismaMock.agendamentoConfig.findUnique.mockResolvedValue({ pagamentoOnline: "opcional" });
    prismaMock.contaRecebimento.findUnique.mockResolvedValue(null);

    const res = await auth(request(app).put(`${BASE}/config/pagamento-online`)).send({
      modo: "opcional",
      prazoReembolsoHoras: 12
    });

    expect(res.status).toBe(200);
    expect(prismaMock.contaRecebimento.findUnique).not.toHaveBeenCalled();
  });

  it("0030: ligar a partir de desligado com a conta sem poder cobrar ⇒ 409 (a regra da 0029 continua)", async () => {
    prismaMock.agendamentoConfig.findUnique.mockResolvedValue({ pagamentoOnline: "desligado" });
    prismaMock.contaRecebimento.findUnique.mockResolvedValue(null);

    const res = await putModo("opcional");

    expect(res.status).toBe(409);
    expect(res.body.code).toBe("CONTA_RECEBIMENTO_INDISPONIVEL");
    expect(prismaMock.agendamentoConfig.upsert).not.toHaveBeenCalled();
  });

  it.each<[Papel]>([["admin"], ["operador"]])("0030: %s não muda o prazo ⇒ 403", async (papel) => {
    comoPapel(papel);
    const res = await auth(request(app).put(`${BASE}/config/pagamento-online`)).send({
      modo: "desligado",
      prazoReembolsoHoras: 0
    });
    expect(res.status).toBe(403);
    expect(prismaMock.agendamentoConfig.upsert).not.toHaveBeenCalled();
  });

  it("corpo estrito: campo a mais ou modo inventado ⇒ 400", async () => {
    const extra = await auth(request(app).put(`${BASE}/config/pagamento-online`)).send({ modo: "opcional", tenantId: "t2" });
    const inventado = await putModo("sempre");
    expect(extra.status).toBe(400);
    expect(inventado.status).toBe(400);
    expect(prismaMock.agendamentoConfig.upsert).not.toHaveBeenCalled();
  });
});

describe("PUT /config geral e GET /config (A18)", () => {
  it("PUT /config com `pagamentoOnline` no corpo NÃO muda o campo (o upsert nem o recebe)", async () => {
    comoPapel("admin"); // qualquer papel salva a config geral — e mesmo assim não mexe no modo
    const corpo = { ...AgendamentoConfigInput.parse({}), pagamentoOnline: "obrigatorio" };

    const res = await auth(request(app).put(`${BASE}/config`)).send(corpo);

    expect(res.status).toBe(200);
    const args = prismaMock.agendamentoConfig.upsert.mock.calls[0]![0];
    expect(args.create).not.toHaveProperty("pagamentoOnline");
    expect(args.update).not.toHaveProperty("pagamentoOnline");
    expect(prismaMock.contaRecebimento.findUnique).not.toHaveBeenCalled();
  });

  it("GET /config devolve o `pagamentoOnline` da linha (e o select o pede)", async () => {
    prismaMock.agendamentoConfig.findUnique.mockResolvedValue({
      ...AgendamentoConfigInput.parse({}),
      pagamentoOnline: "opcional"
    });

    const res = await auth(request(app).get(`${BASE}/config`));

    expect(res.status).toBe(200);
    expect(res.body.pagamentoOnline).toBe("opcional");
    expect(prismaMock.agendamentoConfig.findUnique.mock.calls[0]![0].select.pagamentoOnline).toBe(true);
  });

  it("GET /config sem linha ⇒ `desligado` (padrão)", async () => {
    const res = await auth(request(app).get(`${BASE}/config`));
    expect(res.status).toBe(200);
    expect(res.body.pagamentoOnline).toBe("desligado");
  });
});

describe("GET /pagamentos/pendencias (A18): contagem para todos, itens só para o dono", () => {
  function comUmaPendencia() {
    prismaMock.sessaoPagamento.count.mockResolvedValue(1);
    prismaMock.sessaoPagamento.findMany.mockResolvedValue([
      { id: S_ID, pagamentoId: "p1", meio: "cartao", totalCentavos: 5305, reembolsoFalha: "saldo" }
    ]);
    prismaMock.pagamentoReserva.findMany.mockResolvedValue([{ id: "p1", reservaId: R_ID, consumidorNome: "João" }]);
    prismaMock.reservaServico.findMany.mockResolvedValue([
      { reservaId: R_ID, inicio: new Date("2026-10-10T12:00:00.000Z") }
    ]);
  }

  it("dono ⇒ contagem + itens (sem id do Stripe), por tenant, take 50, no-store", async () => {
    comUmaPendencia();

    const res = await auth(request(app).get(`${BASE}/pagamentos/pendencias`));

    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.body.reembolsosComFalha).toBe(1);
    expect(res.body.itens).toHaveLength(1);
    expect(Object.keys(res.body.itens[0]).sort()).toEqual(
      ["consumidorNome", "inicio", "meio", "motivo", "sessaoId", "totalCentavos", "valorDevolverCentavos"].sort()
    );
    expect(res.body.itens[0]).toMatchObject({ sessaoId: S_ID, consumidorNome: "João", motivo: "saldo" });
    expect(JSON.stringify(res.body)).not.toMatch(/acct_|pi_|re_|cs_/);
    // 0030: a falha por contestação perdida sai das pendências (o banco já devolveu).
    const wherePendencias = {
      tenantId: "t1",
      status: "reembolso_falhou",
      NOT: { reembolsoFalha: "contestacao_perdida" }
    };
    expect(prismaMock.sessaoPagamento.count).toHaveBeenCalledWith({ where: wherePendencias });
    const busca = prismaMock.sessaoPagamento.findMany.mock.calls[0]![0];
    expect(busca.where).toEqual(wherePendencias);
    expect(busca.take).toBe(50);
    expect(prismaMock.pagamentoReserva.findMany.mock.calls[0]![0].where.tenantId).toBe("t1");
    expect(prismaMock.reservaServico.findMany.mock.calls[0]![0].where.tenantId).toBe("t1");
    expect(chamadasAoStripe()).toBe(0);
  });

  it.each<[Papel]>([["admin"], ["operador"]])("%s ⇒ a contagem, e `itens: []` (nenhum dado de cliente)", async (papel) => {
    comoPapel(papel);
    comUmaPendencia();

    const res = await auth(request(app).get(`${BASE}/pagamentos/pendencias`));

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ reembolsosComFalha: 1, itens: [] });
    expect(prismaMock.sessaoPagamento.findMany).not.toHaveBeenCalled();
    expect(prismaMock.pagamentoReserva.findMany).not.toHaveBeenCalled();
  });
});

describe("POST /pagamentos/sessoes/:sessaoId/reembolso-manual (A18)", () => {
  it.each<[Papel]>([["admin"], ["operador"]])("%s ⇒ 403, nada lido nem Stripe", async (papel) => {
    comoPapel(papel);

    const res = await reembolsoManual();

    expect(res.status).toBe(403);
    expect(res.body.code).toBe("PAPEL_INSUFICIENTE");
    expect(prismaMock.sessaoPagamento.findFirst).not.toHaveBeenCalled();
    expect(chamadasAoStripe()).toBe(0);
  });

  it("sessão de OUTRO tenant ⇒ 404 (busca por { id, tenantId }), sem Stripe nem escrita", async () => {
    prismaMock.sessaoPagamento.findFirst.mockResolvedValue(null); // a de outro tenant não casa

    const res = await reembolsoManual();

    expect(res.status).toBe(404);
    expect(prismaMock.sessaoPagamento.findFirst).toHaveBeenCalledWith({ where: { id: S_ID, tenantId: "t1" } });
    expect(prismaMock.sessaoPagamento.updateMany).not.toHaveBeenCalled();
    expect(chamadasAoStripe()).toBe(0);
  });

  it("id que não é uuid ou corpo com campo ⇒ 400, sem banco", async () => {
    expect((await reembolsoManual("nao-e-uuid")).status).toBe(400);
    expect((await reembolsoManual(S_ID, { valor: 1 })).status).toBe(400);
    expect(prismaMock.sessaoPagamento.findFirst).not.toHaveBeenCalled();
  });
});

describe("cancelar pelo painel uma reserva CONFIRMADA e PAGA (A15, T10.1)", () => {
  const ITEM = {
    id: "44444444-4444-4444-8444-444444444444",
    tenantId: "t1",
    reservaId: R_ID,
    profissionalId: "p1",
    servicoId: "s1",
    inicio: new Date(Date.now() + 2 * DIA_MS),
    fim: new Date(Date.now() + 2 * DIA_MS + 3600_000),
    duracaoMin: 60,
    valorCentavos: 5000,
    ordem: 0,
    escolhas: []
  };
  const reserva = (status: string) => ({
    id: R_ID,
    tenantId: "t1",
    status,
    token: "T".repeat(32),
    expiraEm: null,
    consumidorNome: "João",
    consumidorTelefone: "+5511999998888",
    consumidorEmail: "joao@exemplo.com",
    itens: [ITEM]
  });
  const sessaoPendente = {
    id: S_ID,
    tenantId: "t1",
    pagamentoId: "p1",
    status: "reembolso_pendente",
    stripeContaId: "acct_1",
    paymentIntentId: "pi_1",
    reembolsoId: null,
    reembolsoTentativas: 0,
    proximaTentativaEm: null,
    totalCentavos: 5305,
    pagaEm: new Date(),
    reembolsoSolicitadoEm: new Date(),
    criadoEm: new Date(),
    reembolsoValorCentavos: null,
    reembolsoDevolveTarifa: true
  };

  beforeEach(() => {
    prismaMock.reserva.findFirst.mockResolvedValueOnce(reserva("confirmada")).mockResolvedValue(reserva("cancelada"));
    prismaMock.pagamentoReserva.findFirst.mockImplementation(async (args: { select?: { sessoes?: unknown } }) =>
      args.select?.sessoes
        ? {
            valorServicosCentavos: 5000,
            sessaoPagaId: S_ID,
            sessoes: [
              {
                id: S_ID,
                status: "reembolsada",
                meio: "cartao",
                taxaCentavos: 305,
                totalCentavos: 5305,
                reembolsoValorCentavos: null
              }
            ]
          }
        : { id: "p1", status: "pago", sessaoPagaId: S_ID }
    );
    prismaMock.sessaoPagamento.findFirst.mockImplementation(async (args: { where: { status?: string } }) =>
      args.where.status === "reembolso_pendente" ? sessaoPendente : { status: "paga" }
    );
    prismaMock.sessaoPagamento.updateMany.mockResolvedValue({ count: 1 });
    stripeFake.refunds.list.mockResolvedValue({ data: [] });
    stripeFake.refunds.create.mockResolvedValue({ id: "re_1", status: "succeeded", amount: 5305 });
  });

  it("⇒ $transaction (cancela + pede reembolso) ANTES do refunds.create com refund_application_fee: true", async () => {
    const aoCancelar = vi.spyOn(AgendarNotificacaoService.prototype, "aoCancelar").mockResolvedValue(undefined);

    const res = await auth(request(app).post(`${BASE}/reservas/${R_ID}/cancelar`));

    expect(res.status).toBe(200);
    expect(res.body.status).toBe("cancelada");
    expect(res.body.pagamento).toMatchObject({ situacao: "reembolsado", totalCentavos: 5305 });

    // Uma transação: a reserva cancelada e a sessão paga ⇒ reembolso_pendente, com tenant nos dois where.
    expect(prismaMock.$transaction).toHaveBeenCalledTimes(1);
    expect(tx.reserva.updateMany).toHaveBeenCalledWith({
      where: { id: R_ID, tenantId: "t1", status: { not: "cancelada" } },
      data: { status: "cancelada", expiraEm: null }
    });
    const pedido = tx.sessaoPagamento.updateMany.mock.calls[0]![0];
    // 0030 (H7): a contestação aberta/perdida entra no `where` (defesa na corrida com o webhook).
    expect(pedido.where).toEqual({
      id: S_ID,
      tenantId: "t1",
      status: "paga",
      contestacoes: { none: { tenantId: "t1", situacao: { in: ["aberta", "perdida"] } } }
    });
    expect(pedido.data).toMatchObject({ status: "reembolso_pendente", motivoReembolso: "cancelada_pelo_estabelecimento" });
    // O cancelamento NÃO sai fora da transação.
    expect(prismaMock.reserva.updateMany).not.toHaveBeenCalled();

    // Depois, o reembolso integral na conta do lojista.
    expect(stripeFake.refunds.create).toHaveBeenCalledTimes(1);
    const [params, opcoes] = stripeFake.refunds.create.mock.calls[0]!;
    expect(params).toEqual({ payment_intent: "pi_1", refund_application_fee: true, reason: "requested_by_customer" });
    expect(params).not.toHaveProperty("amount");
    expect(opcoes).toMatchObject({ stripeAccount: "acct_1", idempotencyKey: `aurea-reembolso:${S_ID}:0`, timeout: 5000 });
    expect(prismaMock.$transaction.mock.invocationCallOrder[0]!).toBeLessThan(
      stripeFake.refunds.create.mock.invocationCallOrder[0]!
    );
    expect(aoCancelar).toHaveBeenCalledTimes(1);
  });

  it("[core/0025] fila pendurada ⇒ o cancelamento do painel responde no prazo (D6), com o aviso", async () => {
    vi.spyOn(AgendarNotificacaoService.prototype, "aoCancelar").mockReturnValue(new Promise(() => undefined));
    const aviso = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    const res = await auth(request(app).post(`${BASE}/reservas/${R_ID}/cancelar`));

    expect(res.status).toBe(200);
    expect(res.body.status).toBe("cancelada");
    const linha = aviso.mock.calls.map((c) => String(c[0])).find((l) => l.includes("ainda enfileirando"));
    expect(linha).toContain(`reserva ${R_ID}`);
    expect(linha).toContain("tenant t1");
  });

  it("Stripe fora ⇒ o cancelamento fica (fail-open) e o reembolso segue pendente para o job", async () => {
    vi.spyOn(AgendarNotificacaoService.prototype, "aoCancelar").mockResolvedValue(undefined);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    stripeFake.refunds.create.mockRejectedValue(Object.assign(new Error("timeout"), { type: "StripeConnectionError" }));

    const res = await auth(request(app).post(`${BASE}/reservas/${R_ID}/cancelar`));

    expect(res.status).toBe(200);
    expect(prismaMock.$transaction).toHaveBeenCalledTimes(1);
    const finais = prismaMock.sessaoPagamento.updateMany.mock.calls.map(([a]) => (a as { data: { status?: string } }).data.status);
    expect(finais).not.toContain("reembolsada");
  });

  it("0030 (H7): sessão com contestação aberta/perdida ⇒ cancela SEM reembolso e sem Stripe", async () => {
    const aoCancelar = vi.spyOn(AgendarNotificacaoService.prototype, "aoCancelar").mockResolvedValue(undefined);
    prismaMock.contestacaoPagamento.count.mockResolvedValue(1);
    prismaMock.reserva.updateMany.mockResolvedValue({ count: 1 });

    const res = await auth(request(app).post(`${BASE}/reservas/${R_ID}/cancelar`));

    expect(res.status).toBe(200);
    expect(prismaMock.contestacaoPagamento.count).toHaveBeenCalledWith({
      where: { tenantId: "t1", sessaoId: S_ID, situacao: { in: ["aberta", "perdida"] } }
    });
    expect(prismaMock.reserva.updateMany).toHaveBeenCalledWith({
      where: { id: R_ID, tenantId: "t1", status: { not: "cancelada" } },
      data: { status: "cancelada", expiraEm: null }
    });
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
    expect(chamadasAoStripe()).toBe(0);
    expect(aoCancelar).toHaveBeenCalledTimes(1);
  });

  it("0030 (I4 da api): contestação chega NA CORRIDA (a transação não casa) ⇒ relê e cancela sem reembolso", async () => {
    vi.spyOn(AgendarNotificacaoService.prototype, "aoCancelar").mockResolvedValue(undefined);
    prismaMock.contestacaoPagamento.count.mockResolvedValueOnce(0).mockResolvedValue(1);
    tx.sessaoPagamento.updateMany.mockResolvedValue({ count: 0 });
    prismaMock.reserva.updateMany.mockResolvedValue({ count: 1 });

    const res = await auth(request(app).post(`${BASE}/reservas/${R_ID}/cancelar`));

    expect(res.status).toBe(200);
    expect(prismaMock.reserva.updateMany).toHaveBeenCalledTimes(1);
    expect(stripeFake.refunds.create).not.toHaveBeenCalled();
  });
});

describe("0030 — GET /pagamentos (lista) e GET /reservas/:id/pagamento/historico (só o dono)", () => {
  const sessaoLista = (extra: Record<string, unknown> = {}) => ({
    id: S_ID,
    pagamentoId: "p1",
    status: "reembolsada",
    meio: "cartao",
    taxaCentavos: 561,
    totalCentavos: 10561,
    reembolsoValorCentavos: 10000,
    ...extra
  });

  beforeEach(() => {
    prismaMock.sessaoPagamento.findMany.mockResolvedValue([sessaoLista()]);
    prismaMock.pagamentoReserva.findMany.mockResolvedValue([
      { id: "p1", reservaId: R_ID, consumidorNome: "Ana", valorServicosCentavos: 10000 }
    ]);
    prismaMock.reserva.findMany.mockResolvedValue([{ id: R_ID, status: "cancelada", consumidorNome: "Ana" }]);
    prismaMock.reservaServico.findMany.mockResolvedValue([
      { reservaId: R_ID, inicio: new Date("2026-10-10T12:00:00Z") }
    ]);
  });

  it("dono ⇒ itens do resumo (parcial: devolvidos R$ 100 de R$ 105,61), sem id do Stripe, no-store, tudo por tenant", async () => {
    const res = await auth(request(app).get(`${BASE}/pagamentos?filtro=parcial&pagina=1`));

    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.body).toEqual({
      itens: [
        {
          reservaId: R_ID,
          consumidorNome: "Ana",
          inicio: "2026-10-10T09:00:00.000-03:00",
          meio: "cartao",
          totalCentavos: 10561,
          valorServicosCentavos: 10000,
          valorDevolvidoCentavos: 10000,
          situacao: "reembolsado_parcial",
          contestacao: null
        }
      ],
      temMais: false
    });
    expect(JSON.stringify(res.body)).not.toMatch(/acct_|pi_|re_|cs_|dp_/);
    const busca = prismaMock.sessaoPagamento.findMany.mock.calls[0]![0];
    expect(busca.where).toEqual({
      tenantId: "t1",
      // O filtro estreita o status (sempre dentro das sessões com dinheiro).
      status: "reembolsada",
      reembolsoValorCentavos: { not: null }
    });
    expect(busca.skip).toBe(0);
    expect(busca.take).toBe(21);
    expect(busca.orderBy).toEqual([{ pagaEm: { sort: "desc", nulls: "last" } }, { id: "desc" }]);
    for (const m of ["pagamentoReserva", "reserva", "reservaServico", "contestacaoPagamento"] as const) {
      expect(prismaMock[m].findMany.mock.calls[0]![0].where.tenantId, m).toBe("t1");
    }
  });

  it("21 linhas ⇒ 20 itens e temMais; página 2 pula 20", async () => {
    prismaMock.sessaoPagamento.findMany.mockResolvedValue(
      Array.from({ length: 21 }, (_, i) => sessaoLista({ id: `s-${i}` }))
    );
    const res = await auth(request(app).get(`${BASE}/pagamentos?pagina=2`));
    expect(res.status).toBe(200);
    expect(res.body.itens).toHaveLength(20);
    expect(res.body.temMais).toBe(true);
    expect(prismaMock.sessaoPagamento.findMany.mock.calls[0]![0].skip).toBe(20);
  });

  it("filtro 'contestado' amarra o tenant também na relação", async () => {
    await auth(request(app).get(`${BASE}/pagamentos?filtro=contestado`));
    expect(prismaMock.sessaoPagamento.findMany.mock.calls[0]![0].where.contestacoes).toEqual({
      some: { tenantId: "t1" }
    });
  });

  it.each([
    ["filtro inventado", "filtro=tudo"],
    ["página 0", "pagina=0"],
    ["página acima do teto", "pagina=501"],
    ["campo a mais", "tenantId=t2"]
  ])("%s ⇒ 400, sem banco", async (_c, qs) => {
    const res = await auth(request(app).get(`${BASE}/pagamentos?${qs}`));
    expect(res.status).toBe(400);
    expect(prismaMock.sessaoPagamento.findMany).not.toHaveBeenCalled();
  });

  it.each<[Papel]>([["admin"], ["operador"]])("%s ⇒ 403 na lista e no histórico, nada lido", async (papel) => {
    comoPapel(papel);
    const lista = await auth(request(app).get(`${BASE}/pagamentos`));
    const hist = await auth(request(app).get(`${BASE}/reservas/${R_ID}/pagamento/historico`));
    expect(lista.status).toBe(403);
    expect(hist.status).toBe(403);
    expect(prismaMock.sessaoPagamento.findMany).not.toHaveBeenCalled();
  });

  it("sem sessão ⇒ 401", async () => {
    const res = await request(app).get(`${BASE}/pagamentos`);
    expect(res.status).toBe(401);
  });

  it("histórico: reserva de OUTRO tenant ⇒ 404 (busca por { id, tenantId })", async () => {
    const res = await auth(request(app).get(`${BASE}/reservas/${R_ID}/pagamento/historico`));
    expect(res.status).toBe(404);
    expect(prismaMock.reserva.findFirst).toHaveBeenCalledWith({
      where: { id: R_ID, tenantId: "t1" },
      select: { id: true }
    });
  });

  it("histórico: eventos em ordem, motivos fechados, sem id do Stripe, no-store", async () => {
    prismaMock.reserva.findFirst.mockResolvedValue({ id: R_ID });
    prismaMock.pagamentoReserva.findFirst.mockResolvedValue({ id: "p1" });
    const t = (h: number) => new Date(Date.UTC(2026, 9, 5, h));
    prismaMock.sessaoPagamento.findMany.mockResolvedValue([
      {
        id: S_ID,
        meio: "cartao",
        status: "reembolsada",
        totalCentavos: 10561,
        criadoEm: t(10),
        pagaEm: t(11),
        encerradaEm: null,
        motivoReembolso: "cancelada_pelo_cliente",
        reembolsoValorCentavos: 10000,
        reembolsoSolicitadoEm: t(12),
        reembolsadaEm: t(13),
        reembolsoDeclaradoEm: null,
        reembolsoFalhouEm: null,
        reembolsoFalha: null
      }
    ]);
    prismaMock.contestacaoPagamento.findMany.mockResolvedValue([]);

    const res = await auth(request(app).get(`${BASE}/reservas/${R_ID}/pagamento/historico`));

    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.body.eventos.map((e: { tipo: string }) => e.tipo)).toEqual([
      "tentativa_criada",
      "pago",
      "devolucao_pedida",
      "devolvido"
    ]);
    expect(res.body.eventos[2]).toMatchObject({ valorCentavos: 10000, motivoReembolso: "cancelada_pelo_cliente" });
    expect(prismaMock.sessaoPagamento.findMany.mock.calls[0]![0].where).toEqual({ tenantId: "t1", pagamentoId: "p1" });
    expect(JSON.stringify(res.body)).not.toMatch(/acct_|pi_|re_|cs_|dp_/);
  });

  it("id que não é uuid ⇒ 400", async () => {
    const res = await auth(request(app).get(`${BASE}/reservas/nao-uuid/pagamento/historico`));
    expect(res.status).toBe(400);
  });
});

describe("INVARIANTE 2 — assinatura vencida ⇒ 402 nas rotas privadas de pagamento, sem Stripe (A20)", () => {
  it.each([
    ["PUT /config/pagamento-online", () => putModo("opcional")],
    ["GET /pagamentos/pendencias", () => auth(request(app).get(`${BASE}/pagamentos/pendencias`))],
    ["POST …/reembolso-manual", () => reembolsoManual()],
    ["POST /reservas/:id/cancelar", () => auth(request(app).post(`${BASE}/reservas/${R_ID}/cancelar`))],
    ["GET /pagamentos (0030)", () => auth(request(app).get(`${BASE}/pagamentos`))],
    [
      "GET /reservas/:id/pagamento/historico (0030)",
      () => auth(request(app).get(`${BASE}/reservas/${R_ID}/pagamento/historico`))
    ],
    [
      "POST /reservas/:id/pagamento/devolver (0050)",
      () => auth(request(app).post(`${BASE}/reservas/${R_ID}/pagamento/devolver`)).send({ valorCentavos: 5000 })
    ]
  ])("%s ⇒ 402 ENTITLEMENT_REQUIRED", async (_rota, chamar) => {
    assinaturaVencida();
    // Com a assinatura valendo, estes dados levariam ao Stripe.
    prismaMock.sessaoPagamento.findFirst.mockResolvedValue({ id: S_ID, tenantId: "t1", status: "reembolso_falhou", paymentIntentId: "pi_1", stripeContaId: "acct_1", totalCentavos: 5305 });

    const res = await chamar();

    expect(res.status).toBe(402);
    expect(res.body.code).toBe("ENTITLEMENT_REQUIRED");
    expect(chamadasAoStripe()).toBe(0);
    expect(prismaMock.agendamentoConfig.upsert).not.toHaveBeenCalled();
    expect(prismaMock.sessaoPagamento.findFirst).not.toHaveBeenCalled();
    expect(prismaMock.reserva.findFirst).not.toHaveBeenCalled();
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });
});

describe("0050 — POST /reservas/:reservaId/pagamento/devolver (devolução de cortesia, só o dono)", () => {
  const devolver = (corpo: object = { valorCentavos: 5000 }, reservaId = R_ID) =>
    auth(request(app).post(`${BASE}/reservas/${reservaId}/pagamento/devolver`)).send(corpo);

  const sessaoPaga = (extra: Record<string, unknown> = {}) => ({
    status: "paga",
    totalCentavos: 10561,
    paymentIntentId: "pi_1",
    stripeContaId: "acct_1",
    reembolsoId: null,
    ...extra
  });

  /** O estado da 0030 depois do cancelamento fora do prazo: reserva cancelada, pagamento pago, sessão paga. */
  function semDevolucao(sessao = sessaoPaga()) {
    prismaMock.reserva.findFirst.mockResolvedValue({ status: "cancelada" });
    prismaMock.pagamentoReserva.findFirst.mockImplementation(async (args: { select: Record<string, unknown> }) =>
      args.select.sessoes
        ? {
            // A releitura do resumo depois de gravar.
            valorServicosCentavos: 10000,
            sessaoPagaId: S_ID,
            sessoes: [
              {
                id: S_ID,
                status: "reembolso_pendente",
                meio: "cartao",
                taxaCentavos: 561,
                totalCentavos: 10561,
                reembolsoValorCentavos: 5000
              }
            ]
          }
        : { status: "pago", sessaoPagaId: S_ID, valorServicosCentavos: 10000 }
    );
    // A sessão paga para o serviço; o reembolso (que relê `reembolso_pendente`) não acha nada aqui: "nada".
    prismaMock.sessaoPagamento.findFirst.mockImplementation(async (args: { where: { status?: string } }) =>
      args.where.status === "reembolso_pendente" ? null : sessao
    );
    prismaMock.sessaoPagamento.updateMany.mockResolvedValue({ count: 1 });
    stripeFake.refunds.list.mockResolvedValue({ data: [] });
  }

  beforeEach(() => semDevolucao());

  it("dono ⇒ confere no Stripe (conta da sessão), grava pelo escritor e devolve o resumo em andamento", async () => {
    const res = await devolver();

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      situacao: "reembolso_em_andamento",
      valorDevolvidoCentavos: 5000,
      valorServicosCentavos: 10000
    });
    expect(JSON.stringify(res.body)).not.toMatch(/acct_|pi_|re_/);
    expect(prismaMock.reserva.findFirst.mock.calls[0]![0].where).toEqual({ id: R_ID, tenantId: "t1" });
    expect(prismaMock.pagamentoReserva.findFirst.mock.calls[0]![0].where).toEqual({ reservaId: R_ID, tenantId: "t1" });
    expect(prismaMock.sessaoPagamento.findFirst.mock.calls[0]![0].where).toEqual({ id: S_ID, tenantId: "t1" });
    expect(prismaMock.contestacaoPagamento.count).toHaveBeenCalledWith({ where: { tenantId: "t1", sessaoId: S_ID } });
    expect(stripeFake.refunds.list).toHaveBeenCalledWith(
      { payment_intent: "pi_1", limit: 10 },
      expect.objectContaining({ stripeAccount: "acct_1" })
    );
    const escrita = prismaMock.sessaoPagamento.updateMany.mock.calls[0]![0];
    expect(escrita.where).toMatchObject({
      id: S_ID,
      tenantId: "t1",
      status: "paga",
      pagamento: { tenantId: "t1", reservaId: R_ID, reserva: { tenantId: "t1", status: "cancelada" } }
    });
    expect(escrita.data).toMatchObject({
      status: "reembolso_pendente",
      motivoReembolso: "cortesia",
      reembolsoValorCentavos: 5000,
      reembolsoDevolveTarifa: false
    });
  });

  it("aceita exatamente o preço dos serviços (o teto)", async () => {
    expect((await devolver({ valorCentavos: 10000 })).status).toBe(200);
  });

  it("acima do preço ⇒ 400 DEVOLUCAO_ACIMA_DO_PRECO, sem Stripe nem escrita", async () => {
    const res = await devolver({ valorCentavos: 10001 });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe("DEVOLUCAO_ACIMA_DO_PRECO");
    expect(chamadasAoStripe()).toBe(0);
    expect(prismaMock.sessaoPagamento.updateMany).not.toHaveBeenCalled();
  });

  it("o teto é o menor entre o preço e o total pago", async () => {
    semDevolucao(sessaoPaga({ totalCentavos: 8000 }));
    expect((await devolver({ valorCentavos: 8001 })).body.code).toBe("DEVOLUCAO_ACIMA_DO_PRECO");
  });

  it.each<[Papel]>([["admin"], ["operador"]])("%s ⇒ 403, nada lido nem Stripe", async (papel) => {
    comoPapel(papel);

    const res = await devolver();

    expect(res.status).toBe(403);
    expect(res.body.code).toBe("PAPEL_INSUFICIENTE");
    expect(prismaMock.reserva.findFirst).not.toHaveBeenCalled();
    expect(chamadasAoStripe()).toBe(0);
  });

  it("INVARIANTE 1: reserva de OUTRO tenant ⇒ 404, a sessão dela intacta e o Stripe não chamado", async () => {
    prismaMock.reserva.findFirst.mockResolvedValue(null); // a de B não casa com { id, tenantId: A }

    const res = await devolver();

    expect(res.status).toBe(404);
    expect(res.body.code).toBe("RESERVA_NOT_FOUND");
    expect(prismaMock.reserva.findFirst).toHaveBeenCalledWith({
      where: { id: R_ID, tenantId: "t1" },
      select: { status: true }
    });
    expect(prismaMock.sessaoPagamento.updateMany).not.toHaveBeenCalled();
    expect(chamadasAoStripe()).toBe(0);
  });

  it.each([
    ["reserva confirmada", () => prismaMock.reserva.findFirst.mockResolvedValue({ status: "confirmada" })],
    ["sem pagamento online", () => prismaMock.pagamentoReserva.findFirst.mockResolvedValue(null)],
    [
      "sessão já devolvida",
      () => prismaMock.sessaoPagamento.findFirst.mockResolvedValue(sessaoPaga({ status: "reembolsada" }))
    ],
    [
      "sessão com reembolso em curso",
      () => prismaMock.sessaoPagamento.findFirst.mockResolvedValue(sessaoPaga({ reembolsoId: "re_1" }))
    ],
    [
      "sessão sem payment_intent",
      () => prismaMock.sessaoPagamento.findFirst.mockResolvedValue(sessaoPaga({ paymentIntentId: null }))
    ],
    [
      "conta desconectada",
      () => prismaMock.contaRecebimento.findUnique.mockResolvedValue({ ...contaAtiva(), desconectadaEm: new Date() })
    ],
    [
      "conta da sessão não é mais a do tenant",
      () => prismaMock.contaRecebimento.findUnique.mockResolvedValue(linhaPadrao("t1", "acct_outra"))
    ]
  ])("%s ⇒ 409 DEVOLUCAO_INDISPONIVEL, sem escrita", async (_caso, preparar) => {
    preparar();

    const res = await devolver();

    expect(res.status).toBe(409);
    expect(res.body.code).toBe("DEVOLUCAO_INDISPONIVEL");
    expect(prismaMock.sessaoPagamento.updateMany).not.toHaveBeenCalled();
    expect(stripeFake.refunds.create).not.toHaveBeenCalled();
  });

  it("qualquer contestação (consulta, ganha…) ⇒ 409 REEMBOLSO_EM_CONTESTACAO, sem Stripe nem escrita", async () => {
    prismaMock.contestacaoPagamento.count.mockResolvedValue(1);

    const res = await devolver();

    expect(res.status).toBe(409);
    expect(res.body.code).toBe("REEMBOLSO_EM_CONTESTACAO");
    expect(chamadasAoStripe()).toBe(0);
    expect(prismaMock.sessaoPagamento.updateMany).not.toHaveBeenCalled();
  });

  it("AJ-1: já houve devolução pelo painel do Stripe (mesmo parcial) ⇒ 409, sem escrita", async () => {
    stripeFake.refunds.list.mockResolvedValue({ data: [{ id: "re_x", status: "succeeded", amount: 2000 }] });

    const res = await devolver();

    expect(res.status).toBe(409);
    expect(res.body.code).toBe("DEVOLUCAO_JA_FEITA_NO_STRIPE");
    expect(prismaMock.sessaoPagamento.updateMany).not.toHaveBeenCalled();
  });

  it("AJ-1: devolução antiga que FALHOU no Stripe não conta", async () => {
    stripeFake.refunds.list.mockResolvedValue({ data: [{ id: "re_x", status: "failed", amount: 2000 }] });
    expect((await devolver()).status).toBe(200);
  });

  it("Stripe fora na conferência ⇒ 503 PAGAMENTO_INDISPONIVEL, sem escrita", async () => {
    stripeFake.refunds.list.mockRejectedValue(new Error("ECONNRESET"));

    const res = await devolver();

    expect(res.status).toBe(503);
    expect(res.body.code).toBe("PAGAMENTO_INDISPONIVEL");
    expect(prismaMock.sessaoPagamento.updateMany).not.toHaveBeenCalled();
  });

  it("corrida: o escritor não casa (segundo clique) ⇒ 409 DEVOLUCAO_INDISPONIVEL; com contestação nova ⇒ REEMBOLSO_EM_CONTESTACAO", async () => {
    prismaMock.sessaoPagamento.updateMany.mockResolvedValue({ count: 0 });
    expect((await devolver()).body.code).toBe("DEVOLUCAO_INDISPONIVEL");

    prismaMock.contestacaoPagamento.count.mockResolvedValueOnce(0).mockResolvedValueOnce(1);
    expect((await devolver()).body.code).toBe("REEMBOLSO_EM_CONTESTACAO");
  });

  it("corpo: sem valor, zero, fracionado, texto ou campo a mais ⇒ 400, sem banco; reservaId que não é uuid ⇒ 400", async () => {
    const ruins = [
      {},
      { valorCentavos: 0 },
      { valorCentavos: 1.5 },
      { valorCentavos: "100" },
      { valorCentavos: 100, sessaoId: S_ID }
    ];
    for (const corpo of ruins) {
      expect((await devolver(corpo)).status, JSON.stringify(corpo)).toBe(400);
    }
    expect((await devolver({ valorCentavos: 100 }, "nao-e-uuid")).status).toBe(400);
    expect(prismaMock.reserva.findFirst).not.toHaveBeenCalled();
  });

  it("sem sessão ⇒ 401", async () => {
    const res = await request(app).post(`${BASE}/reservas/${R_ID}/pagamento/devolver`).send({ valorCentavos: 100 });
    expect(res.status).toBe(401);
  });
});

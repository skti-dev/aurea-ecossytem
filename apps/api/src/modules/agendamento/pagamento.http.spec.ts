import "reflect-metadata";
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from "vitest";
import { createServer, type AddressInfo, type Server, type Socket } from "node:net";
import request from "supertest";

/**
 * Teste HTTP da SUPERFÍCIE PÚBLICA do pagamento online na reserva (agendamento/0029, tarefas A9, A12, A13,
 * A15 e A20), pela cadeia REAL `rateLimit → withTenant(slug) → ensureEntitlement → handler`.
 *
 * Prisma mockado (o container e o `withTenant` importam o MESMO módulo), HoldStore em memória e o Stripe
 * trocado por um falso cujos métodos são TODOS espiões: os testes de invariante afirmam ZERO chamadas.
 *
 * O que trava:
 * - o hold com o modo desligado só GANHA `pagamento: null` (o resto do `HoldCriado` é o de sempre);
 * - nenhum valor entra pelo corpo (400 antes do banco);
 * - INVARIANTE 2 com a conta de recebimento ATIVA: assinatura vencida ⇒ 402 nas quatro rotas, sem Stripe;
 * - situação: segredo errado e reserva inexistente dão o MESMO 404; o balde próprio não gasta o de criação;
 * - o modo obrigatório só é dispensado por estado do servidor: nenhuma rota confirma sem pagar, nem com o
 *   disjuntor ou o teto por IP estourados;
 * - cancelar por token uma reserva paga (0030): prévia do servidor, valor confirmado só comparado, devolução
 *   parcial gravada numa transação SEM Stripe, fora do prazo sem devolução, contestação, chave de operação.
 */
const { prismaMock, stripeFake, obterStripeMock } = vi.hoisted(() => {
  process.env.STRIPE_SECRET_KEY = "sk_test_0029_http_publico";
  // 0036: o IP vem do `X-Forwarded-For` (o caso do /64 na rota do hold); sem o cabeçalho, o do socket, como antes.
  process.env.TRUST_PROXY = "true";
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
      consumidor: modelo(),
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
container.registerInstance("PrismaClient", prismaMock);
let holds = new HoldStoreMemoria();
container.registerInstance("HoldStore", holds);

import { HoldCriado } from "@aurea/contracts";
import { createApp } from "../../app";
import { linhaPadrao } from "../../shared/testing/contaRecebimentoFalsa";
import { situacaoCobranca } from "../../core/recebimentos/services/situacaoCobranca";
import { CalcularSlotsService } from "./services/slots/CalcularSlotsService";
import { AgendarNotificacaoService } from "./services/notificacoes/AgendarNotificacaoService";
import { hashDoSegredo } from "./services/pagamentos/IniciarPagamentoService";
import { env } from "../../env";
import { reiniciarLimitadoresPublicosParaTestes } from "./http/rateLimitPublico";
import { hashIpAgrupado } from "../../shared/http/ipAnonimo";
import { RedisIndisponivel } from "../../shared/infra/redis/conexaoRedis";
import { RedisHoldStore } from "../../shared/infra/contadores/RedisHoldStore";
import { reiniciarAvisoRedisParaTestes } from "../../shared/http/errorHandler";

const app = createApp();
const BASE = "/modules/agendamento/public/demo";
const R_ID = "33333333-3333-4333-8333-333333333333";
const SEGREDO = "A".repeat(32);
const OUTRO_SEGREDO = "B".repeat(32);
const TOKEN = "T".repeat(32);
const DIA_MS = 24 * 60 * 60 * 1000;
const INICIO = new Date(Math.floor((Date.now() + 2 * DIA_MS) / 60000) * 60000);
const CHAVE_TRAVA = `hold:t1:p1:${INICIO.getTime()}`;

const DADOS = { nome: "João", telefone: "+5511999998888", email: "joao@exemplo.com" };
const CONFIRMAR = { ...DADOS, segredoHold: SEGREDO };

type Modo = "desligado" | "opcional" | "obrigatorio";

function config(modo: Modo) {
  return {
    timezone: "America/Sao_Paulo",
    antecedenciaMinHoras: 0,
    antecedenciaMaxDias: 60,
    bufferPadraoMin: 0,
    atendeFeriadosNacionais: false,
    permiteServicosRepetidos: false,
    lembretesMinutosAntes: [1440],
    pagamentoOnline: modo
  };
}

/** Conta de recebimento ATIVA (podeCobrar), no formato da linha do banco. */
const contaAtiva = () => ({
  ...linhaPadrao("t1", "acct_1"),
  cadastroEnviado: true,
  cobrancasHabilitadas: true,
  repassesHabilitados: true
});

function reservaHold(over: Record<string, unknown> = {}) {
  return {
    id: R_ID,
    tenantId: "t1",
    status: "hold",
    token: TOKEN,
    expiraEm: new Date(Date.now() + 5 * 60 * 1000),
    consumidorNome: null,
    consumidorTelefone: null,
    consumidorEmail: null,
    criadoEm: new Date(),
    itens: [
      {
        id: "44444444-4444-4444-8444-444444444444",
        tenantId: "t1",
        reservaId: R_ID,
        profissionalId: "p1",
        servicoId: "s1",
        inicio: INICIO,
        fim: new Date(INICIO.getTime() + 60 * 60 * 1000),
        duracaoMin: 60,
        valorCentavos: 5000,
        ordem: 0,
        escolhas: []
      }
    ],
    ...over
  };
}

function pagamentoEmAndamento(over: Record<string, unknown> = {}) {
  return {
    id: "55555555-5555-4555-8555-555555555555",
    tenantId: "t1",
    reservaId: R_ID,
    status: "em_andamento",
    valorServicosCentavos: 5000,
    segredoHash: hashDoSegredo(SEGREDO),
    consumidorNome: DADOS.nome,
    consumidorTelefone: DADOS.telefone,
    consumidorEmail: DADOS.email,
    consumidorId: null,
    sessaoPagaId: null,
    motivoEncerramento: null,
    sessoesCriadas: 0,
    prazoMaximo: new Date(Date.now() + 75 * 60 * 1000),
    verificadoEm: null,
    criadoEm: new Date(),
    atualizadoEm: new Date(),
    ...over
  };
}

/** Todos os espiões do Stripe falso (e o `obterStripe`). */
function chamadasAoStripe(): number {
  const grupos = Object.values(stripeFake).flatMap((g) =>
    Object.values(g).flatMap((m) => (typeof m === "function" ? [m] : Object.values(m)))
  ) as Array<ReturnType<typeof vi.fn>>;
  return obterStripeMock.mock.calls.length + grupos.reduce((s, f) => s + f.mock.calls.length, 0);
}

/** Estado padrão: tenant ativo, assinatura ativa, modo desligado, conta ativa, nada no banco. */
function padroes(modo: Modo = "desligado") {
  for (const [nome, m] of Object.entries(prismaMock)) {
    if (nome === "$transaction") continue;
    const mod = m as Record<string, ReturnType<typeof vi.fn>>;
    mod.findFirst!.mockResolvedValue(null);
    mod.findUnique!.mockResolvedValue(null);
    mod.findMany!.mockResolvedValue([]);
    mod.count!.mockResolvedValue(0);
    mod.updateMany!.mockResolvedValue({ count: 0 });
  }
  prismaMock.$transaction.mockImplementation(async () => {
    throw new Error("$transaction não deveria ser chamada neste teste");
  });
  prismaMock.tenant.findUnique.mockResolvedValue({ id: "t1", slug: "demo", status: "ativo" });
  prismaMock.subscription.findUnique.mockResolvedValue({ status: "ativa" });
  prismaMock.agendamentoConfig.findUnique.mockResolvedValue(config(modo));
  prismaMock.contaRecebimento.findUnique.mockResolvedValue(contaAtiva());
}

/** Assinatura `trial` vencida há 200 dias (fora até da carve-out). */
function assinaturaVencida() {
  prismaMock.subscription.findUnique.mockResolvedValue({
    status: "trial",
    trialEndsAt: new Date(Date.now() - 200 * DIA_MS)
  });
}

async function resetarLimites() {
  await reiniciarLimitadoresPublicosParaTestes();
}

const post = (caminho: string, corpo: object) => request(app).post(`${BASE}${caminho}`).send(corpo);

beforeEach(async () => {
  vi.resetAllMocks();
  vi.restoreAllMocks();
  obterStripeMock.mockImplementation(() => stripeFake);
  holds = new HoldStoreMemoria();
  container.registerInstance("HoldStore", holds);
  padroes();
  await resetarLimites();
});

describe("conta de teste — a conta semeada pode cobrar (sem isso os 402 não provariam nada)", () => {
  it("situacaoCobranca da conta ativa ⇒ podeCobrar", async () => {
    const s = await situacaoCobranca(prismaMock as never, "t1");
    expect(s).toEqual({ podeCobrar: true, pixAtivo: false, stripeContaId: "acct_1" });
  });
});

describe("hold com o modo DESLIGADO (A7, risco 1): o HoldCriado só ganha `pagamento: null`", () => {
  function prepararHold(modo: Modo) {
    padroes(modo);
    prismaMock.servico.findFirst.mockResolvedValue({ ativo: true, duracaoMin: 60, valorCentavos: 5000, tipos: [] });
    prismaMock.reserva.create.mockResolvedValue({ id: R_ID });
    // 0034: o hold grava numa transação, sob a trava da ocupação (concedida; nada sobreposto). O cliente de
    // transação não tem `$transaction`, como no Prisma.
    const tx = { ...prismaMock, $queryRaw: vi.fn().mockResolvedValue([{ ok: true }]) } as Record<string, unknown>;
    delete tx.$transaction;
    prismaMock.$transaction.mockImplementation(async (corpo: (t: unknown) => Promise<unknown>) => corpo(tx));
    vi.spyOn(CalcularSlotsService.prototype, "execute").mockImplementation(async (args) => ({
      dias: [{ dia: args.de, slots: [{ inicio: INICIO.toISOString() }] }]
    }) as never);
  }
  const corpoHold = {
    itens: [{ profissionalId: "11111111-1111-4111-8111-111111111111", servicoId: "22222222-2222-4222-8222-222222222222", inicio: INICIO.toISOString() }]
  };

  it("201 com exatamente { reservaId, expiraEm, segredoHold, pagamento: null, itens, valorTotalCentavos } (0044) — sem ler a conta nem o Stripe", async () => {
    prepararHold("desligado");

    const res = await post("/reservas/hold", corpoHold);

    expect(res.status).toBe(201);
    expect(Object.keys(res.body).sort()).toEqual(["expiraEm", "itens", "pagamento", "reservaId", "segredoHold", "valorTotalCentavos"]);
    expect(res.body.pagamento).toBeNull();
    expect(res.body.reservaId).toBe(R_ID);
    expect(HoldCriado.strict().safeParse(res.body).success).toBe(true);
    expect(prismaMock.contaRecebimento.findUnique).not.toHaveBeenCalled();
    expect(chamadasAoStripe()).toBe(0);
  });

  it("(contraprova) com o modo opcional e a conta ativa, o mesmo hold traz a oferta", async () => {
    prepararHold("opcional");

    const res = await post("/reservas/hold", corpoHold);

    expect(res.status).toBe(201);
    expect(res.body.pagamento).toMatchObject({ modo: "opcional", valorServicosCentavos: 5000 });
    expect(chamadasAoStripe()).toBe(0);
  });
});

describe("nenhum valor entra pelo corpo (INVARIANTE 3)", () => {
  it.each([
    ["valorCentavos na raiz", { segredoHold: SEGREDO, meio: "cartao", valorCentavos: 1 }],
    ["totalCentavos na raiz", { segredoHold: SEGREDO, meio: "cartao", totalCentavos: 1 }],
    ["taxa na raiz", { segredoHold: SEGREDO, meio: "cartao", taxaCentavos: 0 }],
    ["valor dentro de dados", { segredoHold: SEGREDO, meio: "cartao", dados: { ...DADOS, valor: 1 } }],
    ["meio inventado", { segredoHold: SEGREDO, meio: "boleto" }]
  ])("POST …/pagamento com %s ⇒ 400, sem banco nem Stripe", async (_caso, corpo) => {
    const res = await post(`/reservas/${R_ID}/pagamento`, corpo);

    expect(res.status).toBe(400);
    expect(res.body.code).toBe("VALIDATION_ERROR");
    expect(prismaMock.reserva.findFirst).not.toHaveBeenCalled();
    expect(prismaMock.pagamentoReserva.findFirst).not.toHaveBeenCalled();
    expect(chamadasAoStripe()).toBe(0);
  });

  it("situação e no-local também são estritos (só o segredo)", async () => {
    for (const rota of ["pagamento/situacao", "pagamento/no-local"]) {
      const res = await post(`/reservas/${R_ID}/${rota}`, { segredoHold: SEGREDO, totalCentavos: 1 });
      expect(res.status, rota).toBe(400);
    }
    expect(prismaMock.pagamentoReserva.findFirst).not.toHaveBeenCalled();
  });
});

describe("INVARIANTE 2 — conta ATIVA + assinatura vencida ⇒ 402, com ZERO chamadas ao Stripe (A20)", () => {
  it.each([
    ["/confirmar", `/reservas/${R_ID}/confirmar`, CONFIRMAR],
    ["/pagamento", `/reservas/${R_ID}/pagamento`, { segredoHold: SEGREDO, meio: "cartao", dados: DADOS }],
    ["/pagamento/situacao", `/reservas/${R_ID}/pagamento/situacao`, { segredoHold: SEGREDO }],
    ["/pagamento/no-local", `/reservas/${R_ID}/pagamento/no-local`, { segredoHold: SEGREDO }]
  ])("POST %s ⇒ 402 ENTITLEMENT_REQUIRED", async (_nome, caminho, corpo) => {
    padroes("obrigatorio");
    assinaturaVencida();
    // Estado que, com a assinatura valendo, levaria ao Stripe: reserva em hold, pagamento em andamento.
    prismaMock.reserva.findFirst.mockResolvedValue(reservaHold());
    prismaMock.pagamentoReserva.findFirst.mockResolvedValue(pagamentoEmAndamento());
    await holds.tentarSegurar(CHAVE_TRAVA, SEGREDO, 5 * 60 * 1000);

    const res = await post(caminho, corpo);

    expect(res.status).toBe(402);
    expect(res.body.code).toBe("ENTITLEMENT_REQUIRED");
    expect(chamadasAoStripe()).toBe(0);
    // O portão vem antes de qualquer leitura de negócio.
    expect(prismaMock.reserva.findFirst).not.toHaveBeenCalled();
    expect(prismaMock.pagamentoReserva.findFirst).not.toHaveBeenCalled();
    expect(prismaMock.contaRecebimento.findUnique).not.toHaveBeenCalled();
  });
});

describe("situação do pagamento (A12)", () => {
  it("segredo errado e reserva inexistente ⇒ o MESMO 404 (corpo idêntico)", async () => {
    prismaMock.pagamentoReserva.findFirst.mockResolvedValue(pagamentoEmAndamento());
    const errado = await post(`/reservas/${R_ID}/pagamento/situacao`, { segredoHold: OUTRO_SEGREDO });

    prismaMock.pagamentoReserva.findFirst.mockResolvedValue(null);
    const inexistente = await post(`/reservas/${R_ID}/pagamento/situacao`, { segredoHold: SEGREDO });

    expect(errado.status).toBe(404);
    expect(inexistente.status).toBe(404);
    expect(errado.body).toEqual(inexistente.body);
    expect(errado.body.code).toBe("RESERVA_NOT_FOUND");
    // Nenhum dos dois reivindica a verificação nem vai ao Stripe.
    expect(prismaMock.pagamentoReserva.updateMany).not.toHaveBeenCalled();
    expect(chamadasAoStripe()).toBe(0);
  });

  it("a consulta usa { reservaId, tenantId } (isolamento)", async () => {
    await post(`/reservas/${R_ID}/pagamento/situacao`, { segredoHold: SEGREDO });
    expect(prismaMock.pagamentoReserva.findFirst).toHaveBeenCalledWith({ where: { reservaId: R_ID, tenantId: "t1" } });
  });

  it("20 consultas em 1 min não dão 429 e não gastam o balde de criação (os 10 POSTs seguintes passam)", async () => {
    const reserva = "66666666-6666-4666-8666-666666666666"; // chave nova no balde da situação
    for (let i = 0; i < 20; i++) {
      const res = await post(`/reservas/${reserva}/pagamento/situacao`, { segredoHold: SEGREDO });
      expect(res.status, `consulta ${i + 1}`).not.toBe(429);
    }

    const corpo = { segredoHold: SEGREDO, meio: "cartao", dados: DADOS };
    for (let i = 0; i < 10; i++) {
      const res = await post(`/reservas/${reserva}/pagamento`, corpo);
      expect(res.status, `criação ${i + 1}`).not.toBe(429);
    }
    // (contraprova) o balde de criação existe e tem 10: a 11ª é barrada.
    expect((await post(`/reservas/${reserva}/pagamento`, corpo)).status).toBe(429);
  });
});

describe("/confirmar com pagamento (A9): recusa ANTES de qualquer escrita ou liberação de trava", () => {
  beforeEach(async () => {
    padroes("obrigatorio");
    prismaMock.reserva.findFirst.mockResolvedValue(reservaHold());
    await holds.tentarSegurar(CHAVE_TRAVA, SEGREDO, 5 * 60 * 1000);
  });

  function semEscrita() {
    expect(prismaMock.reserva.updateMany).not.toHaveBeenCalled();
    expect(prismaMock.reserva.update).not.toHaveBeenCalled();
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
    expect(prismaMock.pagamentoReserva.create).not.toHaveBeenCalled();
    expect(prismaMock.pagamentoReserva.updateMany).not.toHaveBeenCalled();
    expect(prismaMock.sessaoPagamento.updateMany).not.toHaveBeenCalled();
    expect(chamadasAoStripe()).toBe(0);
  }

  it("modo obrigatório com oferta ⇒ 409 PAGAMENTO_OBRIGATORIO, nada escrito e a trava intacta", async () => {
    const aoConfirmar = vi.spyOn(AgendarNotificacaoService.prototype, "aoConfirmar");

    const res = await post(`/reservas/${R_ID}/confirmar`, CONFIRMAR);

    expect(res.status).toBe(409);
    expect(res.body.code).toBe("PAGAMENTO_OBRIGATORIO");
    // A recusa veio da oferta (estado do servidor: conta lida no banco), não de outro portão.
    expect(prismaMock.contaRecebimento.findUnique).toHaveBeenCalledWith({ where: { tenantId: "t1" } });
    semEscrita();
    expect(aoConfirmar).not.toHaveBeenCalled();
    expect(await holds.dono(CHAVE_TRAVA)).toBe(SEGREDO);
  });

  it("pagamento em andamento ⇒ 409 PAGAMENTO_EM_ANDAMENTO (o caminho é o no-local), nada escrito", async () => {
    padroes("opcional");
    prismaMock.reserva.findFirst.mockResolvedValue(reservaHold());
    prismaMock.pagamentoReserva.findFirst.mockResolvedValue(pagamentoEmAndamento());

    const res = await post(`/reservas/${R_ID}/confirmar`, CONFIRMAR);

    expect(res.status).toBe(409);
    expect(res.body.code).toBe("PAGAMENTO_EM_ANDAMENTO");
    semEscrita();
    expect(await holds.dono(CHAVE_TRAVA)).toBe(SEGREDO);
  });
});

describe("cancelar por token: reserva PAGA (0030 — destrava a A15 da 0029)", () => {
  const S_PAGA = "66666666-6666-4666-8666-666666666666";
  let sessaoPaga: Record<string, unknown>;

  function reservaConfirmada() {
    prismaMock.reserva.findFirst.mockResolvedValue(reservaHold({ status: "confirmada", expiraEm: null }));
  }

  /** Reserva confirmada, paga com cartão (R$ 50 + taxa = R$ 53,05), atendimento daqui a 2 dias. */
  function reservaPaga(over: Record<string, unknown> = {}) {
    reservaConfirmada();
    sessaoPaga = { id: S_PAGA, status: "paga", totalCentavos: 5305, prazoReembolsoHoras: null, ...over };
    prismaMock.pagamentoReserva.findFirst.mockImplementation(async (args: { select?: { sessoes?: unknown } }) =>
      args.select?.sessoes
        ? { valorServicosCentavos: 5000, sessaoPagaId: S_PAGA, sessoes: [] }
        : pagamentoEmAndamento({ status: "pago", sessaoPagaId: S_PAGA })
    );
    prismaMock.sessaoPagamento.findFirst.mockImplementation(async () => ({ ...sessaoPaga }));
    prismaMock.reservaServico.findFirst.mockResolvedValue({ inicio: INICIO });
    prismaMock.contestacaoPagamento.count.mockResolvedValue(0);
    prismaMock.$transaction.mockImplementation(async (corpo: (tx: typeof prismaMock) => Promise<unknown>) =>
      corpo(prismaMock)
    );
  }

  const cancelar = (corpo: object = {}) => post(`/reservas/token/${TOKEN}/cancelar`, corpo);
  const transicoesDaSessao = () =>
    prismaMock.sessaoPagamento.updateMany.mock.calls.map(([a]) => a as { where: Record<string, unknown>; data: Record<string, unknown> });

  let chaveAntes: boolean;
  beforeEach(() => {
    chaveAntes = env.CANCELAMENTO_PAGO_CLIENTE;
    env.CANCELAMENTO_PAGO_CLIENTE = true;
  });
  afterEach(() => {
    env.CANCELAMENTO_PAGO_CLIENTE = chaveAntes;
  });

  it("GET por token mostra a PRÉVIA do servidor: volta o preço (R$ 50), a taxa fica, prazo 24 h antes", async () => {
    reservaPaga();
    const res = await request(app).get(`${BASE}/reservas/token/${TOKEN}`);
    expect(res.status).toBe(200);
    expect(res.body.cancelamento).toMatchObject({
      tipo: "com_devolucao",
      reembolsoCentavos: 5000,
      taxaRetidaCentavos: 305
    });
    expect(new Date(res.body.cancelamento.prazoAte).getTime()).toBe(INICIO.getTime() - DIA_MS);
    expect(JSON.stringify(res.body)).not.toMatch(/acct_|pi_|re_|cs_/);
    expect(chamadasAoStripe()).toBe(0);
  });

  it("sem o valor confirmado ⇒ 409 REEMBOLSO_NAO_CONFIRMADO, nada gravado, nenhum aviso", async () => {
    reservaPaga();
    const aoCancelar = vi.spyOn(AgendarNotificacaoService.prototype, "aoCancelar");

    const res = await cancelar({});

    expect(res.status).toBe(409);
    expect(res.body.code).toBe("REEMBOLSO_NAO_CONFIRMADO");
    expect(prismaMock.reserva.updateMany).not.toHaveBeenCalled();
    expect(prismaMock.sessaoPagamento.updateMany).not.toHaveBeenCalled();
    expect(aoCancelar).not.toHaveBeenCalled();
  });

  it("valor confirmado diferente da prévia ⇒ 409 CONDICAO_DE_REEMBOLSO_MUDOU, nada gravado", async () => {
    reservaPaga();
    const res = await cancelar({ reembolsoEsperadoCentavos: 5305 });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("CONDICAO_DE_REEMBOLSO_MUDOU");
    expect(prismaMock.reserva.updateMany).not.toHaveBeenCalled();
    expect(prismaMock.sessaoPagamento.updateMany).not.toHaveBeenCalled();
  });

  it("dentro do prazo ⇒ uma transação: reserva cancelada + devolução PARCIAL sem o 1% (Q1), ZERO Stripe, um aviso", async () => {
    reservaPaga();
    prismaMock.reserva.updateMany.mockResolvedValue({ count: 1 });
    prismaMock.sessaoPagamento.updateMany.mockResolvedValue({ count: 1 });
    const aoCancelar = vi.spyOn(AgendarNotificacaoService.prototype, "aoCancelar").mockResolvedValue(undefined);

    const res = await cancelar({ reembolsoEsperadoCentavos: 5000 });

    expect(res.status).toBe(200);
    expect(prismaMock.$transaction).toHaveBeenCalledTimes(1);
    expect(prismaMock.reserva.updateMany).toHaveBeenCalledWith({
      where: { id: R_ID, tenantId: "t1", status: "confirmada" },
      data: { status: "cancelada", expiraEm: null }
    });
    const [pedido] = transicoesDaSessao();
    expect(pedido!.where).toEqual({
      id: S_PAGA,
      tenantId: "t1",
      status: "paga",
      contestacoes: { none: { tenantId: "t1", situacao: { in: ["consulta", "aberta", "perdida"] } } }
    });
    expect(pedido!.data).toMatchObject({
      status: "reembolso_pendente",
      motivoReembolso: "cancelada_pelo_cliente",
      reembolsoValorCentavos: 5000,
      reembolsoDevolveTarifa: false
    });
    // H6: quem devolve é o job — a rota (carve-out) não toca o Stripe.
    expect(chamadasAoStripe()).toBe(0);
    expect(aoCancelar).toHaveBeenCalledTimes(1);
  });

  it("[core/0025] fila pendurada ⇒ o cancelamento responde no prazo (D6); o aviso não carrega o token (G4)", async () => {
    reservaPaga();
    prismaMock.reserva.updateMany.mockResolvedValue({ count: 1 });
    prismaMock.sessaoPagamento.updateMany.mockResolvedValue({ count: 1 });
    vi.spyOn(AgendarNotificacaoService.prototype, "aoCancelar").mockReturnValue(new Promise(() => undefined));
    const aviso = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    const res = await cancelar({ reembolsoEsperadoCentavos: 5000 });

    expect(res.status).toBe(200);
    expect(prismaMock.$transaction).toHaveBeenCalledTimes(1);
    const linha = aviso.mock.calls.map((c) => String(c[0])).find((l) => l.includes("ainda enfileirando"));
    expect(linha).toContain(`reserva ${R_ID}`);
    expect(linha).toContain("tenant t1");
    expect(aviso.mock.calls.flat().join(" ")).not.toContain(TOKEN);
  });

  it("o valor GRAVADO vem da prévia do servidor (o corpo só é comparado)", async () => {
    reservaPaga();
    prismaMock.reserva.updateMany.mockResolvedValue({ count: 1 });
    prismaMock.sessaoPagamento.updateMany.mockResolvedValue({ count: 1 });
    vi.spyOn(AgendarNotificacaoService.prototype, "aoCancelar").mockResolvedValue(undefined);

    await cancelar({ reembolsoEsperadoCentavos: 5000 });

    // Mesmo número, mas a origem é a sessão gravada: preço 5000 de um total de 5305.
    expect(transicoesDaSessao()[0]!.data.reembolsoValorCentavos).toBe(5000);
  });

  it("fora do prazo (prazo carimbado de 72 h, atendimento em 48 h) ⇒ cancela SEM devolução, sessão intacta", async () => {
    reservaPaga({ prazoReembolsoHoras: 72 });
    prismaMock.reserva.updateMany.mockResolvedValue({ count: 1 });
    vi.spyOn(AgendarNotificacaoService.prototype, "aoCancelar").mockResolvedValue(undefined);

    const previa = await request(app).get(`${BASE}/reservas/token/${TOKEN}`);
    expect(previa.body.cancelamento).toMatchObject({ tipo: "fora_do_prazo", reembolsoCentavos: 0 });

    const res = await cancelar({ reembolsoEsperadoCentavos: 0 });

    expect(res.status).toBe(200);
    expect(prismaMock.reserva.updateMany).toHaveBeenCalledWith({
      where: { id: R_ID, tenantId: "t1", status: { not: "cancelada" } },
      data: { status: "cancelada", expiraEm: null }
    });
    expect(prismaMock.sessaoPagamento.updateMany).not.toHaveBeenCalled();
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });

  it("contestação (aberta/perdida/consulta) ⇒ prévia 'contestado' e cancela SEM devolução", async () => {
    reservaPaga();
    prismaMock.contestacaoPagamento.count.mockResolvedValue(1);
    prismaMock.reserva.updateMany.mockResolvedValue({ count: 1 });
    vi.spyOn(AgendarNotificacaoService.prototype, "aoCancelar").mockResolvedValue(undefined);

    const res = await cancelar({ reembolsoEsperadoCentavos: 0 });

    expect(res.status).toBe(200);
    expect(prismaMock.contestacaoPagamento.count).toHaveBeenCalledWith({
      where: { tenantId: "t1", sessaoId: S_PAGA, situacao: { in: ["consulta", "aberta", "perdida"] } }
    });
    expect(prismaMock.sessaoPagamento.updateMany).not.toHaveBeenCalled();
  });

  it("corrida: outro clique cancelou antes (transação não casa) ⇒ 200 com o estado, sem segundo aviso", async () => {
    reservaPaga();
    prismaMock.reserva.updateMany.mockResolvedValue({ count: 0 });
    prismaMock.reserva.findFirst
      .mockResolvedValueOnce(reservaHold({ status: "confirmada", expiraEm: null }))
      .mockResolvedValue(reservaHold({ status: "cancelada", expiraEm: null }));
    const aoCancelar = vi.spyOn(AgendarNotificacaoService.prototype, "aoCancelar").mockResolvedValue(undefined);

    const res = await cancelar({ reembolsoEsperadoCentavos: 5000 });

    expect(res.status).toBe(200);
    expect(aoCancelar).not.toHaveBeenCalled();
  });

  it("chave CANCELAMENTO_PAGO_CLIENTE desligada ⇒ 409 RESERVA_PAGA (comportamento da 0029), sem escrita", async () => {
    env.CANCELAMENTO_PAGO_CLIENTE = false;
    reservaPaga();
    const res = await cancelar({ reembolsoEsperadoCentavos: 5000 });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("RESERVA_PAGA");
    expect(prismaMock.reserva.updateMany).not.toHaveBeenCalled();
  });

  it("sessão já devolvida pelo lojista no Stripe (reserva ativa) ⇒ cancela como hoje, corpo ignorado (I1 da api)", async () => {
    reservaPaga({ status: "reembolsada" });
    prismaMock.reserva.updateMany.mockResolvedValue({ count: 1 });
    vi.spyOn(AgendarNotificacaoService.prototype, "aoCancelar").mockResolvedValue(undefined);

    const res = await cancelar({});

    expect(res.status).toBe(200);
    expect(prismaMock.sessaoPagamento.updateMany).not.toHaveBeenCalled();
  });

  it.each([
    ["valor negativo", { reembolsoEsperadoCentavos: -1 }],
    ["valor fracionado", { reembolsoEsperadoCentavos: 1.5 }],
    ["valor como texto", { reembolsoEsperadoCentavos: "5000" }],
    ["campo a mais", { reembolsoEsperadoCentavos: 5000, valor: 1 }],
    ["acima do teto", { reembolsoEsperadoCentavos: 10_000_001 }]
  ])("corpo inválido (%s) ⇒ 400 antes do banco", async (_c, corpo) => {
    reservaPaga();
    const res = await cancelar(corpo);
    expect(res.status).toBe(400);
    expect(prismaMock.reserva.findFirst).not.toHaveBeenCalled();
  });

  it("token de outro estabelecimento (não acha por { tenantId, token }) ⇒ 404, sem revelar pagamento", async () => {
    const res = await cancelar({ reembolsoEsperadoCentavos: 5000 });
    expect(res.status).toBe(404);
    expect(res.body.code).toBe("RESERVA_NOT_FOUND");
    expect(prismaMock.reserva.findFirst.mock.calls[0]![0].where).toEqual({ tenantId: "t1", token: TOKEN });
    expect(prismaMock.pagamentoReserva.findFirst).not.toHaveBeenCalled();
  });

  it("assinatura vencida DENTRO da carve-out ⇒ cancela e grava o pedido (o job devolve — exceção declarada)", async () => {
    prismaMock.subscription.findUnique.mockResolvedValue({
      status: "trial",
      trialEndsAt: new Date(Date.now() - 10 * DIA_MS)
    });
    reservaPaga();
    prismaMock.reserva.updateMany.mockResolvedValue({ count: 1 });
    prismaMock.sessaoPagamento.updateMany.mockResolvedValue({ count: 1 });
    vi.spyOn(AgendarNotificacaoService.prototype, "aoCancelar").mockResolvedValue(undefined);

    const res = await cancelar({ reembolsoEsperadoCentavos: 5000 });

    expect(res.status).toBe(200);
    expect(transicoesDaSessao()[0]!.data.status).toBe("reembolso_pendente");
    expect(chamadasAoStripe()).toBe(0);
  });

  it("assinatura vencida FORA da carve-out ⇒ 402, nenhuma escrita", async () => {
    assinaturaVencida();
    reservaPaga();
    const res = await cancelar({ reembolsoEsperadoCentavos: 5000 });
    expect(res.status).toBe(402);
    expect(prismaMock.reserva.updateMany).not.toHaveBeenCalled();
    expect(prismaMock.sessaoPagamento.updateMany).not.toHaveBeenCalled();
  });

  it("pagamento em andamento ⇒ 409 RESERVA_PAGA, sem escrita", async () => {
    reservaConfirmada();
    prismaMock.pagamentoReserva.findFirst.mockResolvedValue(pagamentoEmAndamento());

    const res = await post(`/reservas/token/${TOKEN}/cancelar`, {});

    expect(res.status).toBe(409);
    expect(res.body.code).toBe("RESERVA_PAGA");
    expect(prismaMock.reserva.updateMany).not.toHaveBeenCalled();
  });

  it("(contraprova) sem pagamento, cancela como hoje (transição condicional)", async () => {
    reservaConfirmada();
    prismaMock.reserva.updateMany.mockResolvedValue({ count: 1 });

    const res = await post(`/reservas/token/${TOKEN}/cancelar`, {});

    expect(res.status).toBe(200);
    expect(prismaMock.reserva.updateMany).toHaveBeenCalledWith({
      where: { id: R_ID, tenantId: "t1", status: { not: "cancelada" } },
      data: { status: "cancelada", expiraEm: null }
    });
  });
});

describe("disjuntor/teto + obrigatório ⇒ NENHUMA rota confirma sem pagar (A13, guard R2-1, G2)", () => {
  beforeEach(async () => {
    padroes("obrigatorio");
    prismaMock.reserva.findFirst.mockResolvedValue(reservaHold());
    await holds.tentarSegurar(CHAVE_TRAVA, SEGREDO, 5 * 60 * 1000);
  });

  function nadaConfirmado() {
    const confirmou = prismaMock.reserva.updateMany.mock.calls.some(
      ([args]) => (args as { data?: { status?: string } }).data?.status === "confirmada"
    );
    expect(confirmou).toBe(false);
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
    expect(prismaMock.sessaoPagamento.create).not.toHaveBeenCalled();
    expect(stripeFake.checkout.sessions.create).not.toHaveBeenCalled();
  }

  async function percorrer() {
    return {
      pagar: await post(`/reservas/${R_ID}/pagamento`, { segredoHold: SEGREDO, meio: "cartao" }),
      noLocal: await post(`/reservas/${R_ID}/pagamento/no-local`, { segredoHold: SEGREDO }),
      confirmar: await post(`/reservas/${R_ID}/confirmar`, CONFIRMAR)
    };
  }

  it("disjuntor do estabelecimento estourado, com pagamento em andamento", async () => {
    prismaMock.pagamentoReserva.findFirst.mockResolvedValue(pagamentoEmAndamento());
    await holds.incrementarPorIp("pagamentotenant:t1", 60 * 60 * 1000, 200);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);

    const { pagar, noLocal, confirmar } = await percorrer();

    expect(pagar.status).toBe(429);
    expect(pagar.body.code).toBe("MUITOS_PAGAMENTOS");
    expect(noLocal.status).toBe(409);
    expect(noLocal.body.code).toBe("PAGAMENTO_OBRIGATORIO");
    expect(confirmar.status).toBe(409);
    expect(confirmar.body.code).toBe("PAGAMENTO_EM_ANDAMENTO");
    nadaConfirmado();
    // O 429 não prolongou a reserva (o disjuntor vem antes).
    expect(prismaMock.reserva.updateMany).not.toHaveBeenCalled();
  });

  it("teto de horários por IP estourado, com pagamento em andamento", async () => {
    prismaMock.pagamentoReserva.findFirst.mockResolvedValue(pagamentoEmAndamento());
    const original = holds.incrementarNaJanela.bind(holds);
    vi.spyOn(holds, "incrementarNaJanela").mockImplementation(async (chave, ttl, inc) =>
      chave.startsWith("pagamentoip:") ? { n: 999, janela: Date.now() + ttl } : original(chave, ttl, inc)
    );

    const { pagar, noLocal, confirmar } = await percorrer();

    expect(pagar.status).toBe(429);
    expect(pagar.body.code).toBe("MUITOS_PAGAMENTOS");
    expect(noLocal.body.code).toBe("PAGAMENTO_OBRIGATORIO");
    expect(confirmar.body.code).toBe("PAGAMENTO_EM_ANDAMENTO");
    nadaConfirmado();
    // Nada foi criado: o disjuntor do estabelecimento foi devolvido.
    expect(await holds.incrementarPorIp("pagamentotenant:t1", 60 * 60 * 1000, 0)).toBe(0);
  });

  it("sem pagamento criado (a 1ª ida parou antes): /confirmar ⇒ PAGAMENTO_OBRIGATORIO, no-local ⇒ PAGAMENTO_INEXISTENTE", async () => {
    await holds.incrementarPorIp("pagamentotenant:t1", 60 * 60 * 1000, 200);

    const noLocal = await post(`/reservas/${R_ID}/pagamento/no-local`, { segredoHold: SEGREDO });
    const confirmar = await post(`/reservas/${R_ID}/confirmar`, CONFIRMAR);

    expect(noLocal.status).toBe(409);
    expect(noLocal.body.code).toBe("PAGAMENTO_INEXISTENTE");
    expect(confirmar.status).toBe(409);
    expect(confirmar.body.code).toBe("PAGAMENTO_OBRIGATORIO");
    nadaConfirmado();
  });
});

/**
 * 0036 (#173, D3): o Redis fora, pela cadeia REAL. Toda chamada ao `HoldStore` rejeita como o `RedisHoldStore` rejeita
 * com o Redis fora (`RedisIndisponivel`): `503` — `PAGAMENTO_INDISPONIVEL` no Iniciar, `SERVICO_INDISPONIVEL` no
 * resto —, sem escrita no banco e sem Stripe. O portão de assinatura vem antes (402), e o corpo não fala em Redis.
 */
describe("Redis fora ⇒ 503 nas rotas que dependem dele (0036, #173)", () => {
  class HoldStoreFora {
    private fora(): Promise<never> {
      return Promise.reject(new RedisIndisponivel(new Error("Reached the max retries per request limit")));
    }
    tentarSegurar = () => this.fora();
    dono = () => this.fora();
    liberar = () => this.fora();
    prolongar = () => this.fora();
    incrementarPorIp = () => this.fora();
    devolver = () => this.fora();
    incrementarNaJanela = () => this.fora();
    devolverNaJanela = () => this.fora();
  }

  beforeEach(() => {
    container.registerInstance("HoldStore", new HoldStoreFora() as never);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    reiniciarAvisoRedisParaTestes();
  });

  function semEscrita() {
    expect(prismaMock.reserva.create).not.toHaveBeenCalled();
    expect(prismaMock.reserva.updateMany).not.toHaveBeenCalled();
    expect(prismaMock.pagamentoReserva.create).not.toHaveBeenCalled();
    expect(prismaMock.sessaoPagamento.create).not.toHaveBeenCalled();
    expect(chamadasAoStripe()).toBe(0);
  }

  function esperar503(res: request.Response, code: string) {
    expect(res.status).toBe(503);
    expect(res.body.code).toBe(code);
    expect(JSON.stringify(res.body)).not.toMatch(/redis/i);
  }

  it("hold ⇒ 503 SERVICO_INDISPONIVEL, nada criado", async () => {
    prismaMock.servico.findFirst.mockResolvedValue({ ativo: true, duracaoMin: 60, valorCentavos: 5000, tipos: [] });
    vi.spyOn(CalcularSlotsService.prototype, "execute").mockImplementation(async (args) => ({
      dias: [{ dia: args.de, slots: [{ inicio: INICIO.toISOString() }] }]
    }) as never);
    const res = await post("/reservas/hold", {
      itens: [{ profissionalId: "11111111-1111-4111-8111-111111111111", servicoId: "22222222-2222-4222-8222-222222222222", inicio: INICIO.toISOString() }]
    });
    esperar503(res, "SERVICO_INDISPONIVEL");
    semEscrita();
  });

  it("confirmar ⇒ 503 SERVICO_INDISPONIVEL, sem confirmar", async () => {
    prismaMock.reserva.findFirst.mockResolvedValue(reservaHold());
    esperar503(await post(`/reservas/${R_ID}/confirmar`, CONFIRMAR), "SERVICO_INDISPONIVEL");
    semEscrita();
  });

  it("pagamento ⇒ 503 PAGAMENTO_INDISPONIVEL (o 'tente de novo' do agendar), nada criado e zero Stripe", async () => {
    padroes("opcional");
    prismaMock.reserva.findFirst.mockResolvedValue(reservaHold());
    esperar503(
      await post(`/reservas/${R_ID}/pagamento`, { segredoHold: SEGREDO, meio: "cartao", dados: DADOS }),
      "PAGAMENTO_INDISPONIVEL"
    );
    semEscrita();
  });

  it("pagar no local sem a prova pelo hash ⇒ 503 SERVICO_INDISPONIVEL", async () => {
    prismaMock.reserva.findFirst.mockResolvedValue(reservaHold());
    esperar503(await post(`/reservas/${R_ID}/pagamento/no-local`, { segredoHold: SEGREDO }), "SERVICO_INDISPONIVEL");
    semEscrita();
  });

  it("entrar com código ⇒ o MESMO 503 para qualquer e-mail (não vira oráculo)", async () => {
    const a = await post("/consumidor/entrar", { email: "existe@exemplo.com", codigo: "123456" });
    const b = await post("/consumidor/entrar", { email: "nunca-visto@exemplo.com", codigo: "654321" });
    esperar503(a, "SERVICO_INDISPONIVEL");
    expect(b.status).toBe(a.status);
    expect(b.body).toEqual(a.body);
  });

  it("pedir código segue 202 (disparado sem esperar: a resposta não depende do Redis)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const res = await post("/consumidor/codigo", { email: "pessoa@exemplo.com" });
    expect(res.status).toBe(202);
  });

  it("assinatura vencida + Redis fora ⇒ 402 (o portão vem antes do 503)", async () => {
    assinaturaVencida();
    prismaMock.reserva.findFirst.mockResolvedValue(reservaHold());
    const res = await post(`/reservas/${R_ID}/confirmar`, CONFIRMAR);
    expect(res.status).toBe(402);
  });
});

/**
 * 0036 (#170, D1): o teto de slots do hold conta pela rede /64 — dois endereços da mesma rede dividem o `holdsip`.
 * `TRUST_PROXY` ligado neste arquivo: o IP vem do `X-Forwarded-For`.
 */
describe("hold: o teto por IP conta a rede /64 (0036, #170)", () => {
  function prepararHold() {
    prismaMock.servico.findFirst.mockResolvedValue({ ativo: true, duracaoMin: 60, valorCentavos: 5000, tipos: [] });
    prismaMock.reserva.create.mockResolvedValue({ id: R_ID });
    const tx = { ...prismaMock, $queryRaw: vi.fn().mockResolvedValue([{ ok: true }]) } as Record<string, unknown>;
    delete tx.$transaction;
    prismaMock.$transaction.mockImplementation(async (corpo: (t: unknown) => Promise<unknown>) => corpo(tx));
    vi.spyOn(CalcularSlotsService.prototype, "execute").mockImplementation(async (args) => ({
      dias: [{ dia: args.de, slots: [{ inicio: INICIO.toISOString() }] }]
    }) as never);
  }
  const corpo = {
    itens: [{ profissionalId: "11111111-1111-4111-8111-111111111111", servicoId: "22222222-2222-4222-8222-222222222222", inicio: INICIO.toISOString() }]
  };
  const TRAVA_HOLD = `hold:t1:11111111-1111-4111-8111-111111111111:${INICIO.getTime()}`;
  const holdDe = (ip: string) =>
    request(app).post(`${BASE}/reservas/hold`).set("X-Forwarded-For", ip).send(corpo);

  it("dois endereços da mesma /64 somam no mesmo `holdsip:<tenant>:…`; outra /64, não", async () => {
    prepararHold();
    const a = await holdDe("2001:db8:77:1::1");
    expect(a.status).toBe(201);
    // Libera a trava NX do instante para o próximo hold (só a contagem por IP interessa aqui).
    await holds.liberar(TRAVA_HOLD, a.body.segredoHold);
    const b = await holdDe("2001:db8:77:1:ffff::9");
    expect(b.status).toBe(201);
    await holds.liberar(TRAVA_HOLD, b.body.segredoHold);
    expect(await holds.incrementarPorIp(`holdsip:t1:${hashIpAgrupado("2001:db8:77:1::1")}`, 60_000, 0)).toBe(2);
    expect(await holds.incrementarPorIp(`holdsip56:t1:${hashIpAgrupado("2001:db8:77:1::1", 56)}`, 60_000, 0)).toBe(2);

    const c = await holdDe("2001:db8:77:2::1");
    expect(c.status).toBe(201);
    expect(await holds.incrementarPorIp(`holdsip:t1:${hashIpAgrupado("2001:db8:77:2::1")}`, 60_000, 0)).toBe(1);
    // A mesma delegação /56: o agregado somou as duas redes.
    expect(await holds.incrementarPorIp(`holdsip56:t1:${hashIpAgrupado("2001:db8:77:2::1", 56)}`, 60_000, 0)).toBe(3);
  });
});

describe("[0037] prazo do hold depois de uma falha do create (#172)", () => {
  const MIN = 60 * 1000;

  beforeEach(async () => {
    padroes("opcional");
    prismaMock.reserva.findFirst.mockResolvedValue(reservaHold());
    prismaMock.pagamentoReserva.findFirst.mockResolvedValue(pagamentoEmAndamento());
    prismaMock.servico.findMany.mockResolvedValue([{ id: "s1", nome: "Corte" }]);
    prismaMock.reserva.updateMany.mockResolvedValue({ count: 1 });
    prismaMock.pagamentoReserva.updateMany.mockResolvedValue({ count: 1 });
    prismaMock.sessaoPagamento.updateMany.mockResolvedValue({ count: 1 });
    prismaMock.sessaoPagamento.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({
      id: "66666666-6666-4666-8666-666666666666",
      status: "criando",
      criadoEm: new Date(),
      ...data
    }));
    // O 9b (trava da ocupação), o `novaSessao`, o `encerrarSessao` e o desfazer são transações; o cliente de
    // transação não tem `$transaction`, como no Prisma.
    const tx = { ...prismaMock, $queryRaw: vi.fn().mockResolvedValue([{ ok: true }]) } as Record<string, unknown>;
    delete tx.$transaction;
    prismaMock.$transaction.mockImplementation(async (corpo: (t: unknown) => Promise<unknown>) => corpo(tx));
    await holds.tentarSegurar(CHAVE_TRAVA, SEGREDO, 5 * MIN);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });

  const pagar = () => post(`/reservas/${R_ID}/pagamento`, { segredoHold: SEGREDO, meio: "cartao" });

  type Escrita = { where: Record<string, unknown>; data: Record<string, unknown> };
  const escritasNaReserva = () => prismaMock.reserva.updateMany.mock.calls.map(([a]) => a as Escrita);
  /** O 9b grava o prazo estendido, condicional em `expiraEm > agora`; o desfazer, condicional no valor EXATO. */
  const prolongamento = () => escritasNaReserva().find((e) => e.where.expiraEm && !(e.where.expiraEm instanceof Date));
  const desfazer = () => escritasNaReserva().filter((e) => e.where.expiraEm instanceof Date);

  function recusaDoStripe(erro: Record<string, unknown>) {
    stripeFake.checkout.sessions.create.mockRejectedValue(Object.assign(new Error("stripe"), erro));
  }

  it("H1 invalid_request ⇒ o mesmo 503 e o prazo volta pela escrita condicional, com tenantId e o valor gravado", async () => {
    recusaDoStripe({ rawType: "invalid_request_error", param: "payment_method_types" });
    const antes = Date.now();
    const res = await pagar();
    expect(res.status).toBe(503);
    expect(res.body.code).toBe("PAGAMENTO_INDISPONIVEL");

    const gravado = prolongamento()!.data.expiraEm as Date;
    expect(gravado.getTime()).toBeGreaterThan(antes + 40 * MIN);
    const d = desfazer();
    expect(d).toHaveLength(1);
    expect(d[0]!.where).toEqual({ id: R_ID, tenantId: "t1", status: "hold", expiraEm: gravado });
    const para = d[0]!.data.expiraEm as Date;
    expect(Object.keys(d[0]!.data)).toEqual(["expiraEm"]);
    expect(para.getTime()).toBeLessThan(gravado.getTime());
    expect(para.getTime()).toBeGreaterThanOrEqual(antes + 5 * MIN);
    // Sem sessão viva no pagamento (a recusada já foi encerrada) — a conferência da rodada 2 (A1).
    expect(prismaMock.sessaoPagamento.count).toHaveBeenCalledWith({
      where: { tenantId: "t1", pagamentoId: pagamentoEmAndamento().id, status: { in: ["criando", "aberta", "processando"] } }
    });
  });

  it("H2 dados recusados ⇒ o mesmo 422 e a mesma escrita", async () => {
    recusaDoStripe({ rawType: "invalid_request_error", param: "customer_email" });
    const res = await pagar();
    expect(res.status).toBe(422);
    expect(res.body.code).toBe("DADOS_RECUSADOS_PELO_PAGAMENTO");
    expect(desfazer()).toHaveLength(1);
  });

  it("H3 timeout ⇒ o mesmo 503 e NENHUM desfazer (o Checkout pode ter nascido)", async () => {
    recusaDoStripe({ type: "StripeConnectionError" });
    const res = await pagar();
    expect(res.status).toBe(503);
    expect(res.body.code).toBe("PAGAMENTO_INDISPONIVEL");
    expect(prolongamento()).toBeDefined();
    expect(desfazer()).toHaveLength(0);
  });

  it("H4 outra sessão viva no pagamento (colisão de valor, A1) ⇒ o mesmo 503 e o prazo NÃO volta", async () => {
    recusaDoStripe({ rawType: "invalid_request_error", param: "payment_method_types" });
    prismaMock.sessaoPagamento.count.mockResolvedValue(1);
    const res = await pagar();
    expect(res.status).toBe(503);
    expect(desfazer()).toHaveLength(0);
  });
});

/**
 * core/0025 (#174, T7): o Redis PENDURADO, pela cadeia real — o `RedisHoldStore` e o ioredis de verdade contra um
 * servidor TCP que aceita a conexão e não responde. Dois modos:
 * - `mudo`: nada responde desde o accept (a checagem de prontidão estoura; os comandos esperam na offline queue);
 * - `depois`: responde o handshake (`CLIENT SETINFO`, `INFO`) e emudece no primeiro comando de verdade — a conexão está
 *   `ready`, o comando foi ESCRITO e fica na `commandQueue` (o caso F3 da spec).
 * Nos dois, a rota responde `503` em tempo limitado e nada é escrito no banco nem no Stripe.
 */
describe("[core/0025] Redis pendurado ⇒ 503 em tempo limitado, nada criado (#174)", () => {
  type Modo = "mudo" | "depois";
  let modo: Modo = "mudo";
  let servidor: Server;
  const sockets = new Set<Socket>();
  const stores: RedisHoldStore[] = [];
  let urlOriginal: string;

  /** Separa os comandos RESP (`*N\r\n$len\r\nARG\r\n…`) que chegaram; devolve o nome de cada um e o resto do buffer. */
  function comandos(buffer: string): { nomes: string[]; resto: string } {
    const nomes: string[] = [];
    let i = 0;
    for (;;) {
      const m = /^\*(\d+)\r\n/.exec(buffer.slice(i));
      if (!m) break;
      let j = i + m[0].length;
      const args: string[] = [];
      let completo = true;
      for (let k = 0; k < Number(m[1]); k++) {
        const t = /^\$(\d+)\r\n/.exec(buffer.slice(j));
        if (!t || buffer.length < j + t[0].length + Number(t[1]) + 2) {
          completo = false;
          break;
        }
        j += t[0].length;
        args.push(buffer.slice(j, j + Number(t[1])));
        j += Number(t[1]) + 2;
      }
      if (!completo) break;
      nomes.push(args[0]!.toUpperCase());
      i = j;
    }
    return { nomes, resto: buffer.slice(i) };
  }

  beforeAll(async () => {
    servidor = createServer((socket) => {
      sockets.add(socket);
      socket.on("close", () => sockets.delete(socket));
      socket.on("error", () => undefined);
      let buffer = "";
      let emudeceu = modo === "mudo";
      socket.on("data", (dados) => {
        if (emudeceu) return;
        const lido = comandos(buffer + dados.toString("latin1"));
        buffer = lido.resto;
        for (const nome of lido.nomes) {
          if (nome === "INFO") {
            const corpo = "# Server\r\nredis_version:7.4.9\r\nloading:0\r\n";
            socket.write(`$${corpo.length}\r\n${corpo}\r\n`);
          } else if (nome === "CLIENT" || nome === "SELECT") {
            socket.write("+OK\r\n");
          } else {
            emudeceu = true; // o primeiro comando de verdade: daqui em diante, silêncio
            return;
          }
        }
      });
    });
    await new Promise<void>((r) => servidor.listen(0, "127.0.0.1", r));
    urlOriginal = env.REDIS_URL;
  });

  afterAll(async () => {
    for (const s of stores) (s as unknown as { redis: { disconnect(): void } }).redis.disconnect();
    for (const s of sockets) s.destroy();
    await new Promise<void>((r) => servidor.close(() => r()));
    env.REDIS_URL = urlOriginal;
  });

  /** Um `RedisHoldStore` NOVO por teste, apontado para o servidor no modo pedido. */
  function pendurar(m: Modo) {
    modo = m;
    env.REDIS_URL = `redis://127.0.0.1:${(servidor.address() as AddressInfo).port}`;
    const store = new RedisHoldStore();
    stores.push(store);
    container.registerInstance("HoldStore", store);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    reiniciarAvisoRedisParaTestes();
    return store;
  }

  /** O modo valeu: no `depois` a conexão chegou a `ready` (o comando foi escrito); no `mudo`, nunca. */
  function conferirModo(store: RedisHoldStore, m: Modo) {
    const status = (store as unknown as { redis: { status: string } }).redis.status;
    if (m === "depois") expect(status).toBe("ready");
    else expect(status).not.toBe("ready");
  }

  function semEscrita() {
    expect(prismaMock.reserva.create).not.toHaveBeenCalled();
    expect(prismaMock.reserva.updateMany).not.toHaveBeenCalled();
    expect(prismaMock.pagamentoReserva.create).not.toHaveBeenCalled();
    expect(prismaMock.sessaoPagamento.create).not.toHaveBeenCalled();
    expect(chamadasAoStripe()).toBe(0);
  }

  /** Teto do teste: o pior caso nominal é ~3 s (hold) e ~4 s (pagamento) — critério 1 da spec. */
  const LIMITE_MS = 6_000;

  for (const m of ["mudo", "depois"] as const) {
    it(`hold (${m}) ⇒ 503 SERVICO_INDISPONIVEL em < 6 s, nada criado`, { timeout: 15_000 }, async () => {
      const store = pendurar(m);
      prismaMock.servico.findFirst.mockResolvedValue({ ativo: true, duracaoMin: 60, valorCentavos: 5000, tipos: [] });
      vi.spyOn(CalcularSlotsService.prototype, "execute").mockImplementation(async (args) => ({
        dias: [{ dia: args.de, slots: [{ inicio: INICIO.toISOString() }] }]
      }) as never);

      const inicio = Date.now();
      const res = await post("/reservas/hold", {
        itens: [
          {
            profissionalId: "11111111-1111-4111-8111-111111111111",
            servicoId: "22222222-2222-4222-8222-222222222222",
            inicio: INICIO.toISOString()
          }
        ]
      });

      expect(Date.now() - inicio).toBeLessThan(LIMITE_MS);
      expect(res.status).toBe(503);
      expect(res.body.code).toBe("SERVICO_INDISPONIVEL");
      semEscrita();
      conferirModo(store, m);
    });

    it(`pagamento (${m}) ⇒ 503 PAGAMENTO_INDISPONIVEL em < 6 s, nenhuma sessão`, { timeout: 15_000 }, async () => {
      const store = pendurar(m);
      padroes("opcional");
      prismaMock.reserva.findFirst.mockResolvedValue(reservaHold());

      const inicio = Date.now();
      const res = await post(`/reservas/${R_ID}/pagamento`, { segredoHold: SEGREDO, meio: "cartao", dados: DADOS });

      expect(Date.now() - inicio).toBeLessThan(LIMITE_MS);
      expect(res.status).toBe(503);
      expect(res.body.code).toBe("PAGAMENTO_INDISPONIVEL");
      semEscrita();
      conferirModo(store, m);
    });
  }
});

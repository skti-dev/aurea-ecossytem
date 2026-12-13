import "reflect-metadata";
import { describe, it, expect, beforeEach, vi } from "vitest";
import request from "supertest";

/**
 * Teste HTTP da ELIMINAÇÃO DOS DADOS DO CLIENTE (agendamento/0046) pela cadeia REAL `ensureAuthenticated → withTenant →
 * ensureEntitlement("agendamento") → ensurePapel("owner") → handler`: 401 sem sessão, 402 sem assinatura (INVARIANTE
 * 2), 403 para quem não é dono SEM ler o corpo nem o banco (P3), CSRF da core/0034, validação estrita (confirmação
 * literal, nenhum `tenantId` pelo corpo), 404 com chave de outro tenant, 409 com os motivos e nada da pessoa, 204 sem
 * corpo, e o tenant do USUÁRIO em toda escrita. Prisma mockado; a trava num HoldStore em memória.
 */
const { prismaMock } = vi.hoisted(() => ({
  prismaMock: {
    tenant: { findUnique: vi.fn() },
    user: { findUnique: vi.fn() },
    subscription: { findUnique: vi.fn() },
    reserva: { findFirst: vi.fn(), findMany: vi.fn(), updateMany: vi.fn() },
    reservaServico: { findMany: vi.fn(), updateMany: vi.fn() },
    pagamentoReserva: { findMany: vi.fn(), updateMany: vi.fn() },
    sessaoPagamento: { count: vi.fn() },
    contestacaoPagamento: { count: vi.fn() },
    // 0048: sem vínculo (nenhum cliente juntado) — funções simples, imunes ao reset dos mocks.
    vinculoCliente: { findFirst: async () => null, findMany: async () => [], deleteMany: async () => ({ count: 0 }) },
    anotacaoCliente: { deleteMany: vi.fn() },
    codigoAcessoConsumidor: { deleteMany: vi.fn() },
    sessaoConsumidor: { deleteMany: vi.fn() },
    consumidor: { deleteMany: vi.fn() },
    eliminacaoCliente: { create: vi.fn() },
    $transaction: vi.fn()
  }
}));

vi.mock("../../shared/infra/prisma/client", () => ({ prisma: prismaMock }));

import { container } from "../../container";
import { FilaNotificacoesMemoria } from "./services/notificacoes/FilaNotificacoesMemoria";
import { HoldStoreMemoria } from "../../shared/infra/contadores/HoldStoreMemoria";
container.registerInstance("FilaNotificacoes", new FilaNotificacoesMemoria());
container.registerInstance("HoldStore", new HoldStoreMemoria());
container.registerInstance("PrismaClient", prismaMock);

import { createApp } from "../../app";
import { tokenDeSessao, usuarioDaSessao } from "../../shared/testing/sessao";
import { CABECALHO_PROPRIO } from "../../shared/testing/cabecalhoProprio";

const app = createApp();
const URL = "/modules/agendamento/clientes/eliminar";
const TOKEN = tokenDeSessao();
const CHAVE = { tipo: "email", email: "ana@exemplo.com" } as const;
const CORPO = { chave: CHAVE, confirmacao: "ELIMINAR" };
const PASSADO = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000);
const FUTURO = new Date(Date.now() + 10 * 24 * 60 * 60 * 1000);

const enviar = (corpo: unknown = CORPO) =>
  request(app).post(URL).set("Authorization", `Bearer ${TOKEN}`).send(corpo as object);

function comoPapel(role: "owner" | "admin" | "operador") {
  prismaMock.user.findUnique.mockResolvedValue(usuarioDaSessao({ role }));
}

function tenantLiberado() {
  prismaMock.tenant.findUnique.mockResolvedValue({ id: "t1", slug: "demo", status: "ativo" });
  prismaMock.subscription.findUnique.mockResolvedValue({ status: "ativa" });
}

function clienteSemPendencia() {
  prismaMock.reserva.findFirst.mockResolvedValue({ id: "r1" });
  prismaMock.reserva.findMany.mockResolvedValue([{ id: "r1", status: "confirmada", itens: [{ fim: PASSADO }] }]);
  prismaMock.reserva.updateMany.mockResolvedValue({ count: 1 });
  prismaMock.reservaServico.findMany.mockResolvedValue([]);
  prismaMock.pagamentoReserva.findMany.mockResolvedValue([]);
  prismaMock.anotacaoCliente.deleteMany.mockResolvedValue({ count: 0 });
  prismaMock.codigoAcessoConsumidor.deleteMany.mockResolvedValue({ count: 0 });
  prismaMock.sessaoConsumidor.deleteMany.mockResolvedValue({ count: 0 });
  prismaMock.consumidor.deleteMany.mockResolvedValue({ count: 1 });
  prismaMock.eliminacaoCliente.create.mockResolvedValue({});
}

const nadaLido = () => {
  expect(prismaMock.reserva.findFirst).not.toHaveBeenCalled();
  expect(prismaMock.$transaction).not.toHaveBeenCalled();
};
const nadaEscrito = () => {
  expect(prismaMock.reserva.updateMany).not.toHaveBeenCalled();
  expect(prismaMock.pagamentoReserva.updateMany).not.toHaveBeenCalled();
  expect(prismaMock.anotacaoCliente.deleteMany).not.toHaveBeenCalled();
  expect(prismaMock.consumidor.deleteMany).not.toHaveBeenCalled();
  expect(prismaMock.eliminacaoCliente.create).not.toHaveBeenCalled();
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "info").mockImplementation(() => undefined);
  comoPapel("owner");
  prismaMock.$transaction.mockImplementation((fn: (tx: unknown) => unknown) => fn(prismaMock));
});

describe("POST /clientes/eliminar (0046) — portões", () => {
  it("401 sem sessão", async () => {
    expect((await request(app).post(URL).send(CORPO)).status).toBe(401);
    nadaLido();
  });

  it("402 sem entitlement do módulo (INVARIANTE 2)", async () => {
    prismaMock.tenant.findUnique.mockResolvedValue({ id: "t1", slug: "demo", status: "ativo" });
    prismaMock.subscription.findUnique.mockResolvedValue(null);
    const res = await enviar();
    expect(res.status).toBe(402);
    nadaLido();
  });

  it.each([["admin"], ["operador"]] as const)("%s ⇒ 403 PAPEL_INSUFICIENTE, sem ler o corpo nem o banco (P3)", async (papel) => {
    tenantLiberado();
    comoPapel(papel);
    const res = await enviar({ lixo: true });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe("PAPEL_INSUFICIENTE");
    nadaLido();
  });

  it("CSRF (core/0034): com cookie e sem o header próprio ⇒ 403; com o header passa", async () => {
    tenantLiberado();
    clienteSemPendencia();
    const sem = await request(app).post(URL).set("Cookie", `aurea.token=${TOKEN}`).send(CORPO);
    expect(sem.status).toBe(403);
    nadaLido();
    const com = await request(app).post(URL).set("Cookie", `aurea.token=${TOKEN}`).set(CABECALHO_PROPRIO).send(CORPO);
    expect(com.status).toBe(204);
  });

  it("400 sem tocar o banco: confirmação errada, sem confirmação, tenantId no corpo, chave inválida", async () => {
    tenantLiberado();
    const casos = [
      { chave: CHAVE, confirmacao: "eliminar" },
      { chave: CHAVE },
      { ...CORPO, tenantId: "t2" },
      { chave: { ...CHAVE, tenantId: "t2" }, confirmacao: "ELIMINAR" },
      { chave: { tipo: "email", email: "" }, confirmacao: "ELIMINAR" },
      { confirmacao: "ELIMINAR" }
    ];
    for (const corpo of casos) expect((await enviar(corpo)).status, JSON.stringify(corpo)).toBe(400);
    nadaLido();
  });
});

describe("POST /clientes/eliminar (0046) — desfechos", () => {
  it("404 CLIENTE_NAO_ENCONTRADO com chave de outro tenant — a busca usa o tenant do USUÁRIO", async () => {
    tenantLiberado();
    clienteSemPendencia();
    prismaMock.reserva.findFirst.mockResolvedValue(null);
    const res = await enviar();
    expect(res.status).toBe(404);
    expect(res.body.code).toBe("CLIENTE_NAO_ENCONTRADO");
    expect(prismaMock.reserva.findFirst.mock.calls[0]![0].where.tenantId).toBe("t1");
    nadaEscrito();
  });

  it("409 ELIMINACAO_COM_PENDENCIAS com os motivos — e nada da pessoa no corpo", async () => {
    tenantLiberado();
    clienteSemPendencia();
    prismaMock.reserva.findMany.mockResolvedValue([{ id: "r1", status: "confirmada", itens: [{ fim: FUTURO }] }]);
    const res = await enviar();
    expect(res.status).toBe(409);
    expect(res.body).toEqual({
      status: "error",
      message: "Este cliente tem pendências. Resolva-as antes de eliminar os dados.",
      code: "ELIMINACAO_COM_PENDENCIAS",
      motivos: ["reserva_futura"]
    });
    expect(JSON.stringify(res.body)).not.toContain("ana@");
    nadaEscrito();
  });

  it("204 sem corpo; toda escrita com o tenant do usuário; o registro com o dono da sessão", async () => {
    tenantLiberado();
    clienteSemPendencia();
    const res = await enviar();
    expect(res.status).toBe(204);
    expect(res.text).toBe("");
    expect(prismaMock.reserva.updateMany.mock.calls[0]![0].where).toEqual({ tenantId: "t1", id: { in: ["r1"] } });
    expect(prismaMock.anotacaoCliente.deleteMany.mock.calls[0]![0].where.tenantId).toBe("t1");
    expect(prismaMock.consumidor.deleteMany.mock.calls[0]![0].where).toEqual({ tenantId: "t1", email: "ana@exemplo.com" });
    expect(prismaMock.eliminacaoCliente.create.mock.calls[0]![0].data).toMatchObject({ tenantId: "t1", autorId: "u1" });
  });
});

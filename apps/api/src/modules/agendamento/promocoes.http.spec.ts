import "reflect-metadata";
import { describe, it, expect, beforeEach, vi } from "vitest";
import request from "supertest";
import jwt from "jsonwebtoken";
import { DIAS_GRACA, LIMITE_PROMOCOES, Promocao } from "@aurea/contracts";

/**
 * Promoções no painel (agendamento/0044) pela cadeia REAL `ensureAuthenticated → withTenant → portaoEntitlement →
 * [portaoRecurso] → handler → serviço`, com o Prisma de mentira.
 *
 * - escrita (5 rotas) sem o Premium ⇒ `402 PLANO_INSUFICIENTE`, sem tocar as promoções;
 * - GET com o Básico ⇒ `200` (D5: guarda e pausa — o dono vê o que tem);
 * - módulo vencido ⇒ `402 ENTITLEMENT_REQUIRED`;
 * - isolamento: tudo por `{ id, tenantId }`; serviço ou promoção de outro tenant ⇒ `404`;
 * - teto de 50 ⇒ `409`; corpo inválido ⇒ `400`.
 */
const { prismaMock } = vi.hoisted(() => {
  const prismaMock = {
    tenant: { findUnique: vi.fn() },
    user: { findUnique: vi.fn() },
    subscription: { findUnique: vi.fn() },
    agendamentoConfig: { findUnique: vi.fn() },
    servico: { count: vi.fn() },
    promocao: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
      count: vi.fn(),
      create: vi.fn(),
      updateMany: vi.fn(),
      deleteMany: vi.fn()
    },
    promocaoServico: { deleteMany: vi.fn(), createMany: vi.fn() },
    $transaction: vi.fn()
  };
  return { prismaMock };
});

vi.mock("../../shared/infra/prisma/client", () => ({ prisma: prismaMock }));

import { createApp } from "../../app";
import { env } from "../../env";
import { usuarioDaSessao } from "../../shared/testing/sessao";

const app = createApp();
const token = jwt.sign({ tenantId: "t1", role: "owner" }, env.JWT_SECRET, { subject: "u1" });
const auth = (r: request.Test) => r.set("Authorization", `Bearer ${token}`);
const BASE = "/modules/agendamento/promocoes";
const ID = "11111111-1111-4111-8111-111111111111";
const SERVICO = "22222222-2222-4222-8222-222222222222";
const DIA_MS = 24 * 60 * 60 * 1000;

const VALIDA = {
  nome: "Tarde de terça",
  desconto: { tipo: "percentual", valor: 20 },
  servicos: { todos: false, ids: [SERVICO] },
  dataInicio: "2026-11-01",
  dataFim: "2026-11-30",
  diasSemana: ["terca"],
  faixa: { inicio: "14:00", fim: "16:00" }
};

const LINHA = {
  id: ID,
  nome: "Tarde de terça",
  tipoDesconto: "percentual",
  desconto: 20,
  todosServicos: false,
  dataInicio: "2026-11-01",
  dataFim: "2026-11-30",
  diasSemana: ["terca"],
  horaInicio: "14:00",
  horaFim: "16:00",
  ativa: true,
  createdAt: new Date("2026-10-01T12:00:00Z"),
  servicos: [{ servicoId: SERVICO }]
};

function assinatura(campos: Record<string, unknown>) {
  prismaMock.subscription.findUnique.mockResolvedValue({
    status: "ativa",
    trialEndsAt: null,
    fimDoPeriodo: null,
    cancelaNoFimDoPeriodo: false,
    pagamentoPendente: false,
    planoKey: "basico",
    ...campos
  });
}
const premium = () => assinatura({ planoKey: "premium" });

const escritas = [
  ["POST /promocoes", () => auth(request(app).post(BASE)).send(VALIDA)],
  ["PUT /promocoes/:id", () => auth(request(app).put(`${BASE}/${ID}`)).send(VALIDA)],
  ["POST /promocoes/:id/pausar", () => auth(request(app).post(`${BASE}/${ID}/pausar`))],
  ["POST /promocoes/:id/retomar", () => auth(request(app).post(`${BASE}/${ID}/retomar`))],
  ["DELETE /promocoes/:id", () => auth(request(app).delete(`${BASE}/${ID}`))]
] as const;

const tocouPromocoes = () =>
  [
    ...Object.values(prismaMock.promocao),
    ...Object.values(prismaMock.promocaoServico),
    prismaMock.servico.count
  ].some((f) => f.mock.calls.length > 0);

beforeEach(() => {
  vi.clearAllMocks();
  prismaMock.user.findUnique.mockResolvedValue(usuarioDaSessao());
  prismaMock.tenant.findUnique.mockResolvedValue({ id: "t1", slug: "demo", status: "ativo" });
  prismaMock.agendamentoConfig.findUnique.mockResolvedValue(null);
  prismaMock.$transaction.mockImplementation((fn: (tx: unknown) => unknown) => fn(prismaMock));
  prismaMock.promocao.findMany.mockResolvedValue([LINHA]);
  prismaMock.promocao.findFirst.mockResolvedValue(LINHA);
  prismaMock.promocao.count.mockResolvedValue(0);
  prismaMock.promocao.create.mockResolvedValue(LINHA);
  prismaMock.promocao.updateMany.mockResolvedValue({ count: 1 });
  prismaMock.promocao.deleteMany.mockResolvedValue({ count: 1 });
  prismaMock.promocaoServico.deleteMany.mockResolvedValue({ count: 1 });
  prismaMock.promocaoServico.createMany.mockResolvedValue({ count: 1 });
  prismaMock.servico.count.mockResolvedValue(1);
});

describe("promoções no painel — portão do recurso (0044)", () => {
  it.each(escritas)("%s sem o Premium (Básico) ⇒ 402 PLANO_INSUFICIENTE, sem tocar as promoções", async (_r, enviar) => {
    assinatura({ planoKey: "basico" });
    const res = await enviar();
    expect(res.status).toBe(402);
    expect(res.body.code).toBe("PLANO_INSUFICIENTE");
    expect(tocouPromocoes()).toBe(false);
  });

  it.each(escritas)("%s no teste grátis (Básico) ⇒ 402 PLANO_INSUFICIENTE", async (_r, enviar) => {
    assinatura({ status: "em_teste", planoKey: null, trialEndsAt: new Date(Date.now() + 5 * DIA_MS) });
    const res = await enviar();
    expect(res.status).toBe(402);
    expect(res.body.code).toBe("PLANO_INSUFICIENTE");
  });

  it.each(escritas)("%s com o módulo vencido ⇒ 402 ENTITLEMENT_REQUIRED", async (_r, enviar) => {
    assinatura({ planoKey: "premium", fimDoPeriodo: new Date(Date.now() - (DIAS_GRACA + 5) * DIA_MS) });
    const res = await enviar();
    expect(res.status).toBe(402);
    expect(res.body.code).toBe("ENTITLEMENT_REQUIRED");
  });

  it("GET /promocoes com o Básico ⇒ 200 com a lista (D5: guarda e pausa)", async () => {
    assinatura({ planoKey: "basico" });
    const res = await auth(request(app).get(BASE));
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(1);
    expect(Promocao.safeParse(res.body[0]).success).toBe(true);
    expect(prismaMock.promocao.findMany.mock.calls[0]![0].where).toEqual({ tenantId: "t1" });
    // Sem o plano, nunca "Valendo": está guardada e não vale no agendar.
    expect(res.body[0].situacao).toBe("fora_do_plano");
  });

  it("GET /promocoes com o Premium ⇒ a situação pelas datas (nunca fora_do_plano)", async () => {
    premium();
    const res = await auth(request(app).get(BASE));
    expect(res.status).toBe(200);
    expect(res.body[0].situacao).not.toBe("fora_do_plano");
  });

  it("GET /promocoes com o módulo vencido ⇒ 402 ENTITLEMENT_REQUIRED", async () => {
    prismaMock.subscription.findUnique.mockResolvedValue(null);
    const res = await auth(request(app).get(BASE));
    expect(res.status).toBe(402);
    expect(res.body.code).toBe("ENTITLEMENT_REQUIRED");
  });

  it("401 sem autenticação", async () => {
    const res = await request(app).post(BASE).send(VALIDA);
    expect(res.status).toBe(401);
  });
});

describe("promoções no painel — CRUD com o Premium (0044)", () => {
  beforeEach(premium);

  it("POST cria com o tenant da sessão e devolve a promoção com a situação", async () => {
    const res = await auth(request(app).post(BASE)).send(VALIDA);
    expect(res.status).toBe(201);
    expect(Promocao.safeParse(res.body).success).toBe(true);
    expect(res.body).toMatchObject({ id: ID, servicoIds: [SERVICO], faixa: { inicio: "14:00", fim: "16:00" } });
    const data = prismaMock.promocao.create.mock.calls[0]![0].data;
    expect(data).toMatchObject({ tenantId: "t1", tipoDesconto: "percentual", desconto: 20, horaInicio: "14:00" });
    expect(data.servicos.create).toEqual([{ tenantId: "t1", servicoId: SERVICO }]);
    expect(prismaMock.servico.count).toHaveBeenCalledWith({ where: { tenantId: "t1", id: { in: [SERVICO] } } });
    expect(prismaMock.promocao.count).toHaveBeenCalledWith({ where: { tenantId: "t1" } });
  });

  it("POST com 'todos' não confere serviço nem cria vínculo", async () => {
    const res = await auth(request(app).post(BASE)).send({ ...VALIDA, servicos: { todos: true } });
    expect(res.status).toBe(201);
    expect(prismaMock.servico.count).not.toHaveBeenCalled();
    expect(prismaMock.promocao.create.mock.calls[0]![0].data.servicos.create).toEqual([]);
  });

  it("POST com serviço de outro tenant ⇒ 404 SERVICO_NOT_FOUND, nada criado", async () => {
    prismaMock.servico.count.mockResolvedValue(0);
    const res = await auth(request(app).post(BASE)).send(VALIDA);
    expect(res.status).toBe(404);
    expect(res.body.code).toBe("SERVICO_NOT_FOUND");
    expect(prismaMock.promocao.create).not.toHaveBeenCalled();
  });

  it(`a ${LIMITE_PROMOCOES + 1}ª ⇒ 409 LIMITE_PROMOCOES`, async () => {
    prismaMock.promocao.count.mockResolvedValue(LIMITE_PROMOCOES);
    const res = await auth(request(app).post(BASE)).send(VALIDA);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("LIMITE_PROMOCOES");
    expect(prismaMock.promocao.create).not.toHaveBeenCalled();
  });

  it.each([
    ["campo a mais", { ...VALIDA, ativa: false }],
    ["percentual acima de 90", { ...VALIDA, desconto: { tipo: "percentual", valor: 95 } }],
    ["sem dia da semana", { ...VALIDA, diasSemana: [] }],
    ["faixa invertida", { ...VALIDA, faixa: { inicio: "16:00", fim: "14:00" } }],
    ["fim antes do início", { ...VALIDA, dataFim: "2026-10-01" }]
  ])("POST com %s ⇒ 400, sem tocar o banco", async (_c, corpo) => {
    const res = await auth(request(app).post(BASE)).send(corpo);
    expect(res.status).toBe(400);
    expect(tocouPromocoes()).toBe(false);
  });

  it("PUT confere a POSSE antes de trocar os vínculos (G1), tudo por tenant", async () => {
    const res = await auth(request(app).put(`${BASE}/${ID}`)).send(VALIDA);
    expect(res.status).toBe(200);
    expect(prismaMock.promocao.updateMany.mock.calls[0]![0].where).toEqual({ id: ID, tenantId: "t1" });
    expect(prismaMock.promocaoServico.deleteMany).toHaveBeenCalledWith({ where: { tenantId: "t1", promocaoId: ID } });
    expect(prismaMock.promocaoServico.createMany).toHaveBeenCalledWith({
      data: [{ tenantId: "t1", promocaoId: ID, servicoId: SERVICO }]
    });
    const ordem = (f: { mock: { invocationCallOrder: number[] } }) => f.mock.invocationCallOrder[0]!;
    expect(ordem(prismaMock.promocao.updateMany)).toBeLessThan(ordem(prismaMock.promocaoServico.deleteMany));
  });

  it.each([
    ["PUT", () => auth(request(app).put(`${BASE}/${ID}`)).send(VALIDA)],
    ["pausar", () => auth(request(app).post(`${BASE}/${ID}/pausar`))],
    ["retomar", () => auth(request(app).post(`${BASE}/${ID}/retomar`))]
  ])("%s de promoção de outro tenant ⇒ 404 PROMOCAO_NOT_FOUND, sem mexer nos vínculos", async (_c, enviar) => {
    prismaMock.promocao.updateMany.mockResolvedValue({ count: 0 });
    const res = await enviar();
    expect(res.status).toBe(404);
    expect(res.body.code).toBe("PROMOCAO_NOT_FOUND");
    expect(prismaMock.promocaoServico.deleteMany).not.toHaveBeenCalled();
    expect(prismaMock.promocaoServico.createMany).not.toHaveBeenCalled();
  });

  it("DELETE de promoção de outro tenant ⇒ 404 (deleteMany por id + tenantId)", async () => {
    prismaMock.promocao.deleteMany.mockResolvedValue({ count: 0 });
    const res = await auth(request(app).delete(`${BASE}/${ID}`));
    expect(res.status).toBe(404);
    expect(prismaMock.promocao.deleteMany).toHaveBeenCalledWith({ where: { id: ID, tenantId: "t1" } });
  });

  it("DELETE ⇒ 204", async () => {
    const res = await auth(request(app).delete(`${BASE}/${ID}`));
    expect(res.status).toBe(204);
  });

  it("pausar grava ativa: false por id + tenantId", async () => {
    const res = await auth(request(app).post(`${BASE}/${ID}/pausar`));
    expect(res.status).toBe(200);
    expect(prismaMock.promocao.updateMany).toHaveBeenCalledWith({
      where: { id: ID, tenantId: "t1" },
      data: { ativa: false }
    });
  });

  it(":id que não é uuid ⇒ 400, sem tocar o banco", async () => {
    const res = await auth(request(app).delete(`${BASE}/nao-e-uuid`));
    expect(res.status).toBe(400);
    expect(tocouPromocoes()).toBe(false);
  });
});

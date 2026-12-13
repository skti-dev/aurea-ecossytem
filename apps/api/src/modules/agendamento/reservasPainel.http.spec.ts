import "reflect-metadata";
import { describe, it, expect, beforeEach, vi } from "vitest";
import request from "supertest";
import jwt from "jsonwebtoken";

/**
 * Teste HTTP da SUPERFÍCIE PRIVADA de gestão da agenda (0004), exercendo a cadeia REAL
 * `ensureAuthenticated → withTenant → ensureEntitlement("agendamento")`. Trava as invariantes na
 * rota: sem auth → 401; sem assinatura → 402; ISOLAMENTO (reserva de outro tenant → 404, buscando
 * sempre por `{ id, tenantId }`); validação forte. Prisma mockado (mesmo módulo do container).
 */
const { prismaMock } = vi.hoisted(() => ({
  prismaMock: {
    tenant: { findUnique: vi.fn() },
    user: { findUnique: vi.fn() },
    subscription: { findUnique: vi.fn() },
    reserva: { findFirst: vi.fn(), findMany: vi.fn(), update: vi.fn() },
    agendamentoConfig: { findUnique: vi.fn() }
  }
}));

vi.mock("../../shared/infra/prisma/client", () => ({ prisma: prismaMock }));

import { container } from "../../container";
import { FilaNotificacoesMemoria } from "./services/notificacoes/FilaNotificacoesMemoria";
// Fila de notificações (0006) trocada pelo fake ANTES de montar o app: sem BullMQ/Redis.
container.registerInstance("FilaNotificacoes", new FilaNotificacoesMemoria());
// A trava da reserva no reagendar (0027, `comTrava`) é tomada ANTES da leitura e é fail-closed: com o
// `RedisHoldStore` real, o teste dependia do Redis local — fora do ar, a rota devolvia 503 em vez do 409.
import { HoldStoreMemoria } from "../../shared/infra/contadores/HoldStoreMemoria";
container.registerInstance("HoldStore", new HoldStoreMemoria());

import { createApp } from "../../app";
import { env } from "../../env";
import { usuarioDaSessao } from "../../shared/testing/sessao";

const app = createApp();
const BASE = "/modules/agendamento/reservas";
const R_ID = "33333333-3333-3333-3333-333333333333";
const I_ID = "44444444-4444-4444-4444-444444444444";
const JANELA = { de: "2026-07-10T00:00:00-03:00", ate: "2026-07-10T23:59:59-03:00" };
const token = jwt.sign({ tenantId: "t1", role: "owner" }, env.JWT_SECRET, { subject: "u1" });

function tenantLiberado() {
  prismaMock.tenant.findUnique.mockResolvedValue({ id: "t1", slug: "demo", status: "ativo" });
  prismaMock.subscription.findUnique.mockResolvedValue({ status: "ativa" });
  prismaMock.agendamentoConfig.findUnique.mockResolvedValue({
    timezone: "America/Sao_Paulo",
    antecedenciaMinHoras: 0,
    antecedenciaMaxDias: 60,
    bufferPadraoMin: 0,
    atendeFeriadosNacionais: false,
    permiteServicosRepetidos: false,
    lembretesMinutosAntes: [1440]
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  // 0007: o ensureAuthenticated passou a conferir `senhaAlteradaEm` contra o `iat` do token,
  // entao TODA rota privada precisa desta linha. Depois do clearAllMocks, senao ele a apaga.
  prismaMock.user.findUnique.mockResolvedValue(usuarioDaSessao());
});

describe("Gestão da agenda no painel (0004) — invariantes na rota", () => {
  it("401 sem autenticação em GET /reservas (rota privada)", async () => {
    const res = await request(app).get(BASE).query(JANELA);
    expect(res.status).toBe(401);
    expect(res.body.code).toBe("UNAUTHENTICATED");
  });

  it("402 sem entitlement do módulo (INVARIANTE 2)", async () => {
    prismaMock.tenant.findUnique.mockResolvedValue({ id: "t1", slug: "demo", status: "ativo" });
    prismaMock.subscription.findUnique.mockResolvedValue(null);

    const res = await request(app)
      .get(BASE)
      .query(JANELA)
      .set("Authorization", `Bearer ${token}`);

    expect(res.status).toBe(402);
    expect(res.body.code).toBe("ENTITLEMENT_REQUIRED");
  });

  it("200 lista as reservas do tenant na janela (filtro por itens do próprio tenant)", async () => {
    tenantLiberado();
    prismaMock.reserva.findMany.mockResolvedValue([]);

    const res = await request(app)
      .get(BASE)
      .query(JANELA)
      .set("Authorization", `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
    // ISOLAMENTO: o where filtra por tenantId e o `some` dos itens também.
    const arg = prismaMock.reserva.findMany.mock.calls[0]![0];
    expect(arg.where.tenantId).toBe("t1");
    expect(arg.where.itens.some.tenantId).toBe("t1");
    expect(arg.where.status).toBe("confirmada"); // default
  });

  it("400 com janela inválida (ate < de) mesmo autenticado", async () => {
    tenantLiberado();

    const res = await request(app)
      .get(BASE)
      .query({ de: "2026-07-11T00:00:00-03:00", ate: "2026-07-10T00:00:00-03:00" })
      .set("Authorization", `Bearer ${token}`);

    expect(res.status).toBe(400);
    expect(res.body.code).toBe("VALIDATION_ERROR");
  });

  it("400 se a query aceitar status=hold (só confirmada/cancelada na agenda)", async () => {
    tenantLiberado();

    const res = await request(app)
      .get(BASE)
      .query({ ...JANELA, status: "hold" })
      .set("Authorization", `Bearer ${token}`);

    expect(res.status).toBe(400);
    expect(res.body.code).toBe("VALIDATION_ERROR");
  });

  it("404 ao cancelar reserva que não é do tenant (ISOLAMENTO: findFirst por {id, tenantId})", async () => {
    tenantLiberado();
    prismaMock.reserva.findFirst.mockResolvedValue(null); // reserva de outro tenant não casa

    const res = await request(app)
      .post(`${BASE}/${R_ID}/cancelar`)
      .set("Authorization", `Bearer ${token}`);

    expect(res.status).toBe(404);
    expect(res.body.code).toBe("RESERVA_NOT_FOUND");
    expect(prismaMock.reserva.findFirst).toHaveBeenCalledWith({
      where: { id: R_ID, tenantId: "t1" },
      include: { itens: true }
    });
    expect(prismaMock.reserva.update).not.toHaveBeenCalled();
  });

  it("409 RESERVA_NAO_EDITAVEL ao reagendar item de reserva não confirmada", async () => {
    tenantLiberado();
    prismaMock.reserva.findFirst.mockResolvedValue({
      id: R_ID,
      tenantId: "t1",
      status: "cancelada",
      itens: [{ id: I_ID, tenantId: "t1", reservaId: R_ID, profissionalId: "p1", servicoId: "s1", duracaoMin: 60, valorCentavos: 5000, ordem: 0, inicio: new Date(), fim: new Date() }]
    });

    const res = await request(app)
      .post(`${BASE}/${R_ID}/itens/${I_ID}/reagendar`)
      .send({ novoInicio: "2026-07-10T09:00:00-03:00" })
      .set("Authorization", `Bearer ${token}`);

    expect(res.status).toBe(409);
    expect(res.body.code).toBe("RESERVA_NAO_EDITAVEL");
  });

  it("400 ao reagendar sem novoInicio válido (validação forte)", async () => {
    tenantLiberado();

    const res = await request(app)
      .post(`${BASE}/${R_ID}/itens/${I_ID}/reagendar`)
      .send({ novoInicio: "amanhã de manhã" })
      .set("Authorization", `Bearer ${token}`);

    expect(res.status).toBe(400);
    expect(res.body.code).toBe("VALIDATION_ERROR");
  });
});

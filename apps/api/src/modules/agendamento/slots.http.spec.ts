import "reflect-metadata";
import { describe, it, expect, beforeEach, vi } from "vitest";
import request from "supertest";
import jwt from "jsonwebtoken";

/**
 * Teste HTTP de ponta a ponta da rota do motor (0002), exercendo a cadeia REAL de
 * middlewares `ensureAuthenticated → withTenant → ensureEntitlement("agendamento")`.
 * Trava as INVARIANTES 1/2 no nível da rota (não só estrutural): sem auth → 401, sem
 * assinatura → 402. O Prisma client é mockado (o container e o `withTenant` importam o
 * MESMO módulo), então não precisa de banco.
 */
const { prismaMock } = vi.hoisted(() => ({
  prismaMock: {
    tenant: { findUnique: vi.fn() },
    user: { findUnique: vi.fn() },
    subscription: { findUnique: vi.fn() },
    profissional: { findFirst: vi.fn() },
    servico: { findFirst: vi.fn() },
    agendamentoConfig: { findUnique: vi.fn() },
    profissionalServico: { findFirst: vi.fn() },
    disponibilidadeSemanal: { findMany: vi.fn() },
    bloqueio: { findMany: vi.fn() }
  }
}));

vi.mock("../../shared/infra/prisma/client", () => ({ prisma: prismaMock }));

// Importado DEPOIS do mock (vi.mock é içado, então o app monta com o Prisma fake).
import { createApp } from "../../app";
import { env } from "../../env";
import { usuarioDaSessao } from "../../shared/testing/sessao";

const app = createApp();
const ROTA = "/modules/agendamento/slots";
const QUERY = {
  profissionalId: "11111111-1111-1111-1111-111111111111",
  servicoId: "22222222-2222-2222-2222-222222222222",
  de: "2024-01-01",
  ate: "2024-01-01"
};
const token = jwt.sign({ tenantId: "t1", role: "owner" }, env.JWT_SECRET, {
  subject: "u1"
});

/** Tenant ativo + assinatura ativa (passa auth e entitlement). */
function tenantLiberado() {
  prismaMock.tenant.findUnique.mockResolvedValue({
    id: "t1",
    slug: "demo",
    status: "ativo"
  });
  prismaMock.subscription.findUnique.mockResolvedValue({ status: "ativa" });
}

beforeEach(() => {
  vi.clearAllMocks();
  // 0007: o ensureAuthenticated passou a conferir `senhaAlteradaEm` contra o `iat` do token,
  // entao TODA rota privada precisa desta linha. Depois do clearAllMocks, senao ele a apaga.
  prismaMock.user.findUnique.mockResolvedValue(usuarioDaSessao());
});

describe("GET /modules/agendamento/slots — invariantes na rota (0002)", () => {
  it("401 sem autenticação (rota privada)", async () => {
    const res = await request(app).get(ROTA).query(QUERY);
    expect(res.status).toBe(401);
    expect(res.body.code).toBe("UNAUTHENTICATED");
  });

  it("402 sem entitlement do módulo (INVARIANTE 2)", async () => {
    prismaMock.tenant.findUnique.mockResolvedValue({
      id: "t1",
      slug: "demo",
      status: "ativo"
    });
    prismaMock.subscription.findUnique.mockResolvedValue(null); // sem assinatura

    const res = await request(app)
      .get(ROTA)
      .query(QUERY)
      .set("Authorization", `Bearer ${token}`);

    expect(res.status).toBe(402);
    expect(res.body.code).toBe("ENTITLEMENT_REQUIRED");
  });

  it("400 com query inválida (ate < de) mesmo autenticado e liberado", async () => {
    tenantLiberado();

    const res = await request(app)
      .get(ROTA)
      .query({ ...QUERY, de: "2024-02-01", ate: "2024-01-01" })
      .set("Authorization", `Bearer ${token}`);

    expect(res.status).toBe(400);
    expect(res.body.code).toBe("VALIDATION_ERROR");
  });

  it("200 com auth + entitlement: devolve { timezone, dias }", async () => {
    tenantLiberado();
    prismaMock.profissional.findFirst.mockResolvedValue({
      id: "p",
      ativo: true,
      segueExpedienteGeral: false
    });
    prismaMock.servico.findFirst.mockResolvedValue({
      id: "s",
      ativo: true,
      duracaoMin: 60,
      valorCentavos: 0,
      bufferMin: 0,
      tipos: []
    });
    prismaMock.agendamentoConfig.findUnique.mockResolvedValue({
      timezone: "America/Sao_Paulo",
      antecedenciaMinHoras: 0,
      antecedenciaMaxDias: 60,
      bufferPadraoMin: 0,
      atendeFeriadosNacionais: false
    });
    prismaMock.profissionalServico.findFirst.mockResolvedValue({ profissionalId: "p" });
    prismaMock.disponibilidadeSemanal.findMany.mockResolvedValue([]);
    prismaMock.bloqueio.findMany.mockResolvedValue([]);

    const res = await request(app)
      .get(ROTA)
      .query(QUERY)
      .set("Authorization", `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ timezone: "America/Sao_Paulo" });
    expect(Array.isArray(res.body.dias)).toBe(true);
  });
});

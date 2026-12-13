import "reflect-metadata";
import { describe, it, expect, beforeEach, vi } from "vitest";
import request from "supertest";
import jwt from "jsonwebtoken";

/**
 * Teste HTTP da FALTA (agendamento/0043) pela cadeia REAL `ensureAuthenticated → withTenant →
 * ensureEntitlement("agendamento")`: 401 sem sessão, 402 sem assinatura, 404 com o estabelecimento suspenso, corpo
 * estrito (nenhum `tenantId` pelo corpo), CSRF da core/0034 no `PUT`, qualquer papel (P2), e o `tenantId` que chega ao
 * banco é SEMPRE o do usuário. Prisma mockado.
 */
const { prismaMock } = vi.hoisted(() => ({
  prismaMock: {
    tenant: { findUnique: vi.fn() },
    user: { findUnique: vi.fn() },
    subscription: { findUnique: vi.fn() },
    reserva: { findFirst: vi.fn(), updateMany: vi.fn() },
    servico: { findFirst: vi.fn() },
    profissional: { findFirst: vi.fn() },
    pagamentoReserva: { findFirst: vi.fn() },
    agendamentoConfig: { findUnique: vi.fn() }
  }
}));

vi.mock("../../shared/infra/prisma/client", () => ({ prisma: prismaMock }));

const AGORA = new Date();

import { container } from "../../container";
import { FilaNotificacoesMemoria } from "./services/notificacoes/FilaNotificacoesMemoria";
const fila = new FilaNotificacoesMemoria();
container.registerInstance("FilaNotificacoes", fila);
container.registerInstance("Relogio", { agora: () => AGORA });

import { createApp } from "../../app";
import { env } from "../../env";
import { usuarioDaSessao } from "../../shared/testing/sessao";
import { CABECALHO_PROPRIO } from "../../shared/testing/cabecalhoProprio";

const app = createApp();
const R_ID = "44444444-4444-4444-8444-444444444444";
const ROTA = `/modules/agendamento/reservas/${R_ID}/falta`;
const operador = jwt.sign({ tenantId: "t1", role: "operador" }, env.JWT_SECRET, { subject: "u1" });
const MIN = 60_000;

function reserva(faltaEm: Date | null = null) {
  const inicio = new Date(AGORA.getTime() - 20 * MIN);
  return {
    id: R_ID,
    tenantId: "t1",
    status: "confirmada",
    consumidorNome: "Ana",
    consumidorTelefone: "+5521999990000",
    consumidorEmail: "ana@exemplo.com",
    token: "token-secreto",
    expiraEm: null,
    faltaEm,
    itens: [
      {
        id: "55555555-5555-4555-8555-555555555555",
        tenantId: "t1",
        reservaId: R_ID,
        servicoId: "22222222-2222-4222-8222-222222222222",
        profissionalId: "33333333-3333-4333-8333-333333333333",
        inicio,
        fim: new Date(inicio.getTime() + 30 * MIN),
        duracaoMin: 30,
        valorCentavos: 5000,
        ordem: 0,
        escolhas: null
      }
    ]
  };
}

function liberado() {
  prismaMock.tenant.findUnique.mockResolvedValue({ id: "t1", slug: "demo", status: "ativo", nome: "Salão X" });
  prismaMock.subscription.findUnique.mockResolvedValue({ status: "ativa" });
  prismaMock.agendamentoConfig.findUnique.mockResolvedValue(null);
  prismaMock.servico.findFirst.mockResolvedValue({ nome: "Corte" });
  prismaMock.profissional.findFirst.mockResolvedValue({ nome: "Bia" });
  prismaMock.pagamentoReserva.findFirst.mockResolvedValue(null);
  prismaMock.reserva.findFirst.mockResolvedValueOnce(reserva()).mockResolvedValue(reserva(AGORA));
  prismaMock.reserva.updateMany.mockResolvedValue({ count: 1 });
}

const marcar = (corpo: unknown = { falta: true }) =>
  request(app).put(ROTA).set("Authorization", `Bearer ${operador}`).send(corpo as object);

beforeEach(() => {
  vi.clearAllMocks();
  prismaMock.reserva.findFirst.mockReset();
  prismaMock.user.findUnique.mockResolvedValue(usuarioDaSessao());
});

describe("PUT /reservas/:id/falta (0043) — invariantes na rota", () => {
  it("401 sem sessão", async () => {
    expect((await request(app).put(ROTA).send({ falta: true })).status).toBe(401);
    expect(prismaMock.reserva.updateMany).not.toHaveBeenCalled();
  });

  it("402 sem entitlement do módulo (INVARIANTE 2)", async () => {
    prismaMock.tenant.findUnique.mockResolvedValue({ id: "t1", slug: "demo", status: "ativo" });
    prismaMock.subscription.findUnique.mockResolvedValue(null);
    const res = await marcar();
    expect(res.status).toBe(402);
    expect(prismaMock.reserva.findFirst).not.toHaveBeenCalled();
  });

  it("404 com o estabelecimento suspenso (withTenant)", async () => {
    prismaMock.tenant.findUnique.mockResolvedValue({ id: "t1", slug: "demo", status: "suspenso" });
    prismaMock.subscription.findUnique.mockResolvedValue({ status: "ativa" });
    expect((await marcar()).status).toBe(404);
    expect(prismaMock.reserva.updateMany).not.toHaveBeenCalled();
  });

  it("200 para qualquer papel (P2), com o tenant DO USUÁRIO na leitura e na escrita; sem aviso ao cliente (P4)", async () => {
    liberado();
    const res = await marcar();

    expect(res.status).toBe(200);
    expect(res.body.falta).toBe(true);
    expect(JSON.stringify(res.body)).not.toMatch(/token-secreto|tenantId|faltaEm/);
    expect(prismaMock.reserva.findFirst.mock.calls[0]![0].where).toEqual({ id: R_ID, tenantId: "t1" });
    expect(prismaMock.reserva.updateMany.mock.calls[0]![0].where).toMatchObject({ id: R_ID, tenantId: "t1" });
    expect(fila.enfileirados).toHaveLength(0);
    expect(fila.agendados.size).toBe(0);
  });

  it("400 com corpo inválido ou `tenantId` no corpo — nada lido nem gravado", async () => {
    liberado();
    for (const corpo of [{}, { falta: "sim" }, { falta: 1 }, { falta: true, tenantId: "t2" }]) {
      const res = await marcar(corpo);
      expect(res.status, JSON.stringify(corpo)).toBe(400);
    }
    expect(prismaMock.reserva.updateMany).not.toHaveBeenCalled();
  });

  it("CSRF (core/0034): PUT com cookie e sem o header próprio é 403; com o header, passa", async () => {
    liberado();
    const sem = await request(app).put(ROTA).set("Cookie", `aurea.token=${operador}`).send({ falta: true });
    expect(sem.status).toBe(403);
    expect(prismaMock.reserva.updateMany).not.toHaveBeenCalled();

    const com = await request(app)
      .put(ROTA)
      .set(CABECALHO_PROPRIO)
      .set("Cookie", `aurea.token=${operador}`)
      .send({ falta: true });
    expect(com.status).toBe(200);
  });
});

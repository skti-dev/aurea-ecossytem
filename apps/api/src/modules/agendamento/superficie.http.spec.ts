import "reflect-metadata";
import { describe, it, expect, beforeEach, vi } from "vitest";
import request from "supertest";
import jwt from "jsonwebtoken";
import { Prisma } from "@prisma/client";

/**
 * Endurecimento da SUPERFÍCIE PÚBLICA (0021), pela cadeia REAL de middlewares.
 *
 * #82 — `DataISO` aceitava data impossível. `2026-09-99` passava no regex, ficava entre hoje e o
 * horizonte no recorte por TEXTO do `CalcularSlotsService`, e chegava ao `ReservasOcupadasPrisma`
 * como `Invalid Date`. O Prisma 5 recusa isso NO CLIENTE, antes de ir ao banco, com
 * `PrismaClientValidationError`, e o `errorHandler` devolvia `500` numa rota ANÔNIMA.
 *
 * O mock do `reservaServico.findMany` reproduz exatamente essa recusa, com a classe real do
 * Prisma. O comportamento foi conferido contra o `@prisma/client` do repo, sem banco
 * (spec 0021, plano, "Verificação de premissas"). Antes do conserto esta suíte dava `500`.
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
    bloqueio: { findMany: vi.fn() },
    reservaServico: { findMany: vi.fn(), findFirst: vi.fn() },
    reserva: { findFirst: vi.fn() }
  }
}));

vi.mock("../../shared/infra/prisma/client", () => ({ prisma: prismaMock }));

import { container } from "../../container";
import { HoldStoreMemoria } from "../../shared/infra/contadores/HoldStoreMemoria";
import { FilaNotificacoesMemoria } from "./services/notificacoes/FilaNotificacoesMemoria";
container.registerInstance("HoldStore", new HoldStoreMemoria());
container.registerInstance("FilaNotificacoes", new FilaNotificacoesMemoria());
// Relógio fixo e feriados offline: o teste não depende da data de hoje nem da BrasilAPI.
container.registerInstance("Relogio", { agora: () => new Date("2026-09-24T12:00:00.000Z") });
container.registerInstance("FeriadosProvider", { doAno: async () => [] });

import { createApp } from "../../app";
import { env } from "../../env";
import { usuarioDaSessao } from "../../shared/testing/sessao";

const app = createApp();
const BASE = "/modules/agendamento/public/demo";
const PROF = "11111111-1111-1111-1111-111111111111";
const SERV = "22222222-2222-2222-2222-222222222222";
const tokenSessao = jwt.sign({ tenantId: "t1", role: "owner" }, env.JWT_SECRET, { subject: "u1" });

/** O que o Prisma 5 faz com `Invalid Date` num filtro: recusa no cliente. */
function comoOPrismaRecusaDataInvalida(args: { where?: Record<string, unknown> }) {
  const temInvalida = Object.values(args?.where ?? {}).some(
    (v) =>
      v !== null &&
      typeof v === "object" &&
      Object.values(v as Record<string, unknown>).some(
        (d) => d instanceof Date && Number.isNaN(d.getTime())
      )
  );
  if (temInvalida) {
    throw new Prisma.PrismaClientValidationError(
      "Invalid value for argument `lt`: Provided Date object is invalid. Expected Date.",
      { clientVersion: Prisma.prismaVersion.client }
    );
  }
  return Promise.resolve([]);
}

function motorLiberado(antecedenciaMaxDias = 60) {
  prismaMock.tenant.findUnique.mockResolvedValue({ id: "t1", slug: "demo", status: "ativo" });
  prismaMock.subscription.findUnique.mockResolvedValue({ status: "ativa" });
  prismaMock.profissional.findFirst.mockResolvedValue({
    id: PROF,
    ativo: true,
    segueExpedienteGeral: false
  });
  prismaMock.servico.findFirst.mockResolvedValue({
    id: SERV,
    ativo: true,
    duracaoMin: 60,
    valorCentavos: 0,
    bufferMin: 0,
    tipos: []
  });
  prismaMock.agendamentoConfig.findUnique.mockResolvedValue({
    timezone: "America/Sao_Paulo",
    antecedenciaMinHoras: 0,
    antecedenciaMaxDias,
    bufferPadraoMin: 0,
    atendeFeriadosNacionais: true
  });
  prismaMock.profissionalServico.findFirst.mockResolvedValue({ profissionalId: PROF });
  prismaMock.disponibilidadeSemanal.findMany.mockResolvedValue([]);
  prismaMock.bloqueio.findMany.mockResolvedValue([]);
  prismaMock.reservaServico.findMany.mockImplementation(comoOPrismaRecusaDataInvalida);
}

beforeEach(() => {
  vi.clearAllMocks();
  prismaMock.user.findUnique.mockResolvedValue(usuarioDaSessao());
});

describe("#82 — data impossível na consulta de horários (0021)", () => {
  it("sanidade: data válida chega ao motor e responde 200", async () => {
    motorLiberado();
    const res = await request(app)
      .get(`${BASE}/slots`)
      .query({ profissionalId: PROF, servicoId: SERV, de: "2026-09-28", ate: "2026-09-30" });
    expect(res.status).toBe(200);
    expect(prismaMock.reservaServico.findMany).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["dia 99", "2026-09-99", 60],
    ["31 de setembro", "2026-09-31", 60],
    ["29 de fevereiro em ano comum", "2027-02-29", 365],
    ["mês 13", "2026-13-01", 365],
    ["mês 00", "2026-00-10", 60]
  ])("pública: %s (%s) → 400, sem chegar ao Prisma", async (_rotulo, data, maxDias) => {
    motorLiberado(maxDias);
    const res = await request(app)
      .get(`${BASE}/slots`)
      .query({ profissionalId: PROF, servicoId: SERV, de: data, ate: data });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe("VALIDATION_ERROR");
    expect(prismaMock.reservaServico.findMany).not.toHaveBeenCalled();
  });

  it("privada: horários de reagendamento com data impossível → 400", async () => {
    motorLiberado();
    prismaMock.reservaServico.findFirst.mockResolvedValue({ profissionalId: PROF, servicoId: SERV });

    const res = await request(app)
      .get("/modules/agendamento/reservas/r1/itens/i1/horarios")
      .query({ de: "2026-09-99", ate: "2026-09-99" })
      .set("Authorization", `Bearer ${tokenSessao}`);

    expect(res.status).toBe(400);
    expect(res.body.code).toBe("VALIDATION_ERROR");
    expect(prismaMock.reservaServico.findMany).not.toHaveBeenCalled();
  });
});

describe("#82 — defesa em profundidade no motor (0021, D2)", () => {
  /**
   * O hold aceita instantes que o `datetime()` do contrato deixa passar, com offset extremo
   * (`+23:59`). No fuso do tenant, `0000-01-01T00:00:00+23:59` cai no dia `-0001-12-30`, que não é
   * `YYYY-MM-DD`. Antes: `409 SLOT_INDISPONIVEL`, depois de o motor rodar. Agora o motor recusa
   * com `400 DATA_INVALIDA` antes de qualquer consulta dele.
   */
  it("hold com instante extremo → 400 DATA_INVALIDA, sem o motor consultar nada", async () => {
    motorLiberado();

    const res = await request(app)
      .post(`${BASE}/reservas/hold`)
      .send({ itens: [{ profissionalId: PROF, servicoId: SERV, inicio: "0000-01-01T00:00:00+23:59" }] });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe("DATA_INVALIDA");
    expect(prismaMock.profissional.findFirst).not.toHaveBeenCalled();
    expect(prismaMock.reservaServico.findMany).not.toHaveBeenCalled();
  });
});

describe("#84 — token do self-service no formato exato (0021)", () => {
  const VALIDO = "AbCdEfGhIjKlMnOpQrStUvWxYz01_-89";

  function tenantLiberado() {
    prismaMock.tenant.findUnique.mockResolvedValue({ id: "t1", slug: "demo", status: "ativo" });
    prismaMock.subscription.findUnique.mockResolvedValue({ status: "ativa" });
  }

  it.each([
    ["31 caracteres", VALIDO.slice(1)],
    ["33 caracteres", `${VALIDO}A`],
    ["com ponto", `${VALIDO.slice(1)}.`],
    ["o formato antigo aceito (10 a 200)", "tok_qualquer_coisa"],
    ["travessia codificada", `${VALIDO.slice(9)}%2e%2e%2f`]
  ])("GET e POST …/cancelar: %s → 400, sem consultar a reserva", async (_rotulo, token) => {
    tenantLiberado();

    const consultar = await request(app).get(`${BASE}/reservas/token/${token}`);
    const cancelar = await request(app).post(`${BASE}/reservas/token/${token}/cancelar`);

    for (const res of [consultar, cancelar]) {
      expect(res.status).toBe(400);
      expect(res.body.code).toBe("VALIDATION_ERROR");
    }
    expect(prismaMock.reserva.findFirst).not.toHaveBeenCalled();
  });

  it("token no formato certo e inexistente → 404, com a consulta presa ao tenant", async () => {
    tenantLiberado();
    prismaMock.reserva.findFirst.mockResolvedValue(null);

    const res = await request(app).get(`${BASE}/reservas/token/${VALIDO}`);

    expect(res.status).toBe(404);
    expect(res.body.code).toBe("RESERVA_NOT_FOUND");
    expect(prismaMock.reserva.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { tenantId: "t1", token: VALIDO } })
    );
  });

  it("confirmar com segredoHold fora do formato → 400 no segredo, sem tocar o banco", async () => {
    tenantLiberado();

    const res = await request(app)
      .post(`${BASE}/reservas/33333333-3333-3333-3333-333333333333/confirmar`)
      .send({
        nome: "João",
        telefone: "+5511999998888",
        email: "joao@exemplo.com",
        segredoHold: "x".repeat(5000)
      });

    expect(res.status).toBe(400);
    expect(res.body.issues.map((i: { path: string[] }) => i.path[0])).toEqual(["segredoHold"]);
    expect(prismaMock.reserva.findFirst).not.toHaveBeenCalled();
  });
});

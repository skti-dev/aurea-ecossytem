import "reflect-metadata";
import { describe, it, expect, beforeEach, vi } from "vitest";
import request from "supertest";
import jwt from "jsonwebtoken";

/**
 * Rotas dos tipos que complementam o serviço (0025), pela cadeia REAL de middlewares.
 *
 * - Privadas (`/tipos`, `/servicos/:id/tipos`): `ensureAuthenticated → withTenant →
 *   ensureEntitlement` do router inteiro. O `tenantId` vem da SESSÃO, nunca do corpo.
 * - Públicas (`/slots`): `opcoes` validado pelo contrato, e a chamada ao motor montada campo a
 *   campo — uma chave interna (`duracaoMin`) na query não chega lá (guard A-S2).
 */
const { prismaMock } = vi.hoisted(() => ({
  prismaMock: {
    tenant: { findUnique: vi.fn() },
    user: { findUnique: vi.fn() },
    subscription: { findUnique: vi.fn() }
  }
}));

vi.mock("../../shared/infra/prisma/client", () => ({ prisma: prismaMock }));

import { createApp } from "../../app";
import { env } from "../../env";
import { usuarioDaSessao } from "../../shared/testing/sessao";
import { ListarTiposService } from "./services/tipos/ListarTiposService";
import { CriarTipoService } from "./services/tipos/CriarTipoService";
import { AtualizarTipoService } from "./services/tipos/AtualizarTipoService";
import { ExcluirTipoService } from "./services/tipos/ExcluirTipoService";
import { DefinirTiposDoServicoService } from "./services/tipos/DefinirTiposDoServicoService";
import { CalcularSlotsService } from "./services/slots/CalcularSlotsService";

const app = createApp();
const token = jwt.sign({ tenantId: "t1", role: "owner" }, env.JWT_SECRET, { subject: "u1" });
const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const TIPO = { nome: "Cor", multipla: false, opcoes: [{ nome: "Loiro", acrescimoMin: 30 }] };
const PRIV = "/modules/agendamento";
const PUB = "/modules/agendamento/public/demo";

const listar = vi.spyOn(ListarTiposService.prototype, "execute");
const criar = vi.spyOn(CriarTipoService.prototype, "execute");
const atualizar = vi.spyOn(AtualizarTipoService.prototype, "execute");
const excluir = vi.spyOn(ExcluirTipoService.prototype, "execute");
const vincular = vi.spyOn(DefinirTiposDoServicoService.prototype, "execute");
const motor = vi.spyOn(CalcularSlotsService.prototype, "execute");

function liberado() {
  prismaMock.tenant.findUnique.mockResolvedValue({ id: "t1", slug: "demo", status: "ativo" });
  prismaMock.subscription.findUnique.mockResolvedValue({ status: "ativa" });
}

beforeEach(() => {
  vi.clearAllMocks();
  prismaMock.user.findUnique.mockResolvedValue(usuarioDaSessao());
  listar.mockResolvedValue([]);
  criar.mockResolvedValue({ id: U(1) } as never);
  atualizar.mockResolvedValue({ id: U(1) } as never);
  excluir.mockResolvedValue(undefined);
  vincular.mockResolvedValue({ id: U(5) } as never);
  motor.mockResolvedValue({ timezone: "America/Sao_Paulo", dias: [] });
});

const privadas = [
  ["GET /tipos", () => request(app).get(`${PRIV}/tipos`)],
  ["POST /tipos", () => request(app).post(`${PRIV}/tipos`).send(TIPO)],
  ["PUT /tipos/:id", () => request(app).put(`${PRIV}/tipos/${U(1)}`).send(TIPO)],
  ["DELETE /tipos/:id", () => request(app).delete(`${PRIV}/tipos/${U(1)}`)],
  [
    "PUT /servicos/:id/tipos",
    () =>
      request(app)
        .put(`${PRIV}/servicos/${U(5)}/tipos`)
        .send({ tipos: [{ tipoId: U(1), obrigatorio: true }] })
  ]
] as const;

describe.each(privadas)("%s — invariantes na rota (0025)", (_rota, chamar) => {
  it("401 sem autenticação, sem chegar ao serviço", async () => {
    const res = await chamar();
    expect(res.status).toBe(401);
    for (const s of [listar, criar, atualizar, excluir, vincular]) expect(s).not.toHaveBeenCalled();
  });

  it("402 sem assinatura do módulo, sem chegar ao serviço", async () => {
    prismaMock.tenant.findUnique.mockResolvedValue({ id: "t1", slug: "demo", status: "ativo" });
    prismaMock.subscription.findUnique.mockResolvedValue(null);
    const res = await chamar().set("Authorization", `Bearer ${token}`);
    expect(res.status).toBe(402);
    for (const s of [listar, criar, atualizar, excluir, vincular]) expect(s).not.toHaveBeenCalled();
  });

  it("com sessão e assinatura, o serviço recebe o tenant DA SESSÃO", async () => {
    liberado();
    const res = await chamar().set("Authorization", `Bearer ${token}`);
    expect([200, 201, 204]).toContain(res.status);
    const chamado = [listar, criar, atualizar, excluir, vincular].find((s) => s.mock.calls.length);
    expect(chamado!.mock.calls[0]![0]).toMatchObject({ tenantId: "t1" });
  });
});

describe("corpo das rotas privadas (0025)", () => {
  it("tenantId no corpo é ignorado: vale o da sessão", async () => {
    liberado();
    await request(app)
      .post(`${PRIV}/tipos`)
      .set("Authorization", `Bearer ${token}`)
      .send({ ...TIPO, tenantId: "t2" });
    expect(criar.mock.calls[0]![0].tenantId).toBe("t1");
    expect(criar.mock.calls[0]![0].input).not.toHaveProperty("tenantId");
  });

  it.each([
    ["nome com quebra de linha", { ...TIPO, nome: "Cor\nx" }],
    ["sem opções", { ...TIPO, opcoes: [] }],
    ["acréscimo negativo", { ...TIPO, opcoes: [{ nome: "A", acrescimoCentavos: -1 }] }]
  ])("POST /tipos: 400 com %s, sem chegar ao serviço", async (_r, corpo) => {
    liberado();
    const res = await request(app)
      .post(`${PRIV}/tipos`)
      .set("Authorization", `Bearer ${token}`)
      .send(corpo);
    expect(res.status).toBe(400);
    expect(criar).not.toHaveBeenCalled();
  });

  it("PUT /servicos/:id/tipos: 6 tipos → 400, sem chegar ao serviço", async () => {
    liberado();
    const tipos = Array.from({ length: 6 }, (_, i) => ({ tipoId: U(i), obrigatorio: false }));
    const res = await request(app)
      .put(`${PRIV}/servicos/${U(5)}/tipos`)
      .set("Authorization", `Bearer ${token}`)
      .send({ tipos });
    expect(res.status).toBe(400);
    expect(vincular).not.toHaveBeenCalled();
  });
});

describe("GET /slots com opcoes (0025)", () => {
  const q = { profissionalId: U(1), servicoId: U(2), de: "2026-10-01", ate: "2026-10-02" };

  it("pública: opcoes chega ao motor como array, e uma chave interna na query NÃO chega", async () => {
    liberado();
    const res = await request(app)
      .get(`${PUB}/slots`)
      .query({ ...q, opcoes: `${U(3)},${U(4)}`, duracaoMin: "1", excluirReservaServicoId: "x" });
    expect(res.status).toBe(200);
    const chamada = motor.mock.calls[0]![0];
    expect(chamada).toEqual({ tenantId: "t1", ...q, opcoes: [U(3), U(4)] });
  });

  it.each([
    ["id que não é uuid", "abc"],
    ["string acima do teto", "a".repeat(801)]
  ])("pública: %s → 400, sem chegar ao motor", async (_r, opcoes) => {
    liberado();
    const res = await request(app).get(`${PUB}/slots`).query({ ...q, opcoes });
    expect(res.status).toBe(400);
    expect(motor).not.toHaveBeenCalled();
  });

  it("privada: também campo a campo, com o tenant da sessão", async () => {
    liberado();
    const res = await request(app)
      .get(`${PRIV}/slots`)
      .set("Authorization", `Bearer ${token}`)
      .query({ ...q, duracaoMin: "1" });
    expect(res.status).toBe(200);
    expect(motor.mock.calls[0]![0]).toEqual({ tenantId: "t1", ...q, opcoes: [] });
  });
});

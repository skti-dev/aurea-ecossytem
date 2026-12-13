import "reflect-metadata";
import { describe, it, expect, beforeEach, vi } from "vitest";
import request from "supertest";
import jwt from "jsonwebtoken";

/**
 * Teste HTTP dos avisos ao estabelecimento (agendamento/0032) na cadeia REAL das duas superfícies:
 * - pública: `POST /public/:slug/reservas/token/:token/cancelar` (rate-limit → withTenant → carve-out) — o
 *   CLIENTE cancela ⇒ aviso ao dono (ou nenhum, se o aviso de nova reserva ainda esperava o atraso);
 * - privada: `POST /reservas/:id/cancelar` (auth → withTenant → entitlement) — o LOJISTA cancela ⇒ nada ao dono.
 * Prisma mockado e a fila trocada pelo fake em memória.
 */
const { prismaMock } = vi.hoisted(() => ({
  prismaMock: {
    tenant: { findUnique: vi.fn() },
    user: { findUnique: vi.fn() },
    subscription: { findUnique: vi.fn() },
    reserva: { findFirst: vi.fn(), updateMany: vi.fn() },
    reservaServico: { findFirst: vi.fn() },
    pagamentoReserva: { findFirst: vi.fn() },
    sessaoPagamento: { findFirst: vi.fn(), findMany: vi.fn() },
    contestacaoPagamento: { count: vi.fn() },
    agendamentoConfig: { findUnique: vi.fn() },
    servico: { findFirst: vi.fn() },
    profissional: { findFirst: vi.fn() }
  }
}));

vi.mock("../../shared/infra/prisma/client", () => ({ prisma: prismaMock }));

import { container } from "../../container";
import { HoldStoreMemoria } from "../../shared/infra/contadores/HoldStoreMemoria";
import { FilaNotificacoesMemoria } from "./services/notificacoes/FilaNotificacoesMemoria";
const fila = new FilaNotificacoesMemoria();
container.registerInstance("HoldStore", new HoldStoreMemoria());
container.registerInstance("FilaNotificacoes", fila);

import { createApp } from "../../app";
import { env } from "../../env";
import { usuarioDaSessao } from "../../shared/testing/sessao";

const app = createApp();
const R_ID = "33333333-3333-3333-3333-333333333333";
const TOKEN = "T".repeat(32);
const jwtDono = jwt.sign({ tenantId: "t1", role: "owner" }, env.JWT_SECRET, { subject: "u1" });

function reserva(status: string) {
  return {
    id: R_ID,
    tenantId: "t1",
    status,
    token: TOKEN,
    consumidorNome: "João",
    consumidorTelefone: "+5511999998888",
    consumidorEmail: "joao@x.com",
    expiraEm: null,
    itens: [
      {
        id: "i1",
        tenantId: "t1",
        reservaId: R_ID,
        servicoId: "s1",
        profissionalId: "p1",
        inicio: new Date("2030-07-10T18:00:00.000Z"),
        fim: new Date("2030-07-10T19:00:00.000Z"),
        duracaoMin: 60,
        valorCentavos: 5000,
        ordem: 0,
        escolhas: null
      }
    ]
  };
}

function cenario() {
  prismaMock.tenant.findUnique.mockResolvedValue({ id: "t1", slug: "demo", status: "ativo", nome: "Salão X" });
  prismaMock.subscription.findUnique.mockResolvedValue({ status: "ativa" });
  prismaMock.agendamentoConfig.findUnique.mockResolvedValue(null);
  prismaMock.pagamentoReserva.findFirst.mockResolvedValue(null);
  prismaMock.sessaoPagamento.findMany.mockResolvedValue([]);
  prismaMock.servico.findFirst.mockResolvedValue({ nome: "Corte" });
  prismaMock.profissional.findFirst.mockResolvedValue({ nome: "Ana" });
  prismaMock.reservaServico.findFirst.mockResolvedValue({ inicio: new Date("2030-07-10T18:00:00.000Z") });
  // 1ª leitura: confirmada; depois do cancelamento: cancelada.
  prismaMock.reserva.findFirst
    .mockResolvedValueOnce(reserva("confirmada"))
    .mockResolvedValue(reserva("cancelada"));
  prismaMock.reserva.updateMany.mockResolvedValue({ count: 1 });
}

const tipos = () => fila.enfileirados.map((e) => e.job.tipo);

beforeEach(() => {
  vi.clearAllMocks();
  prismaMock.reserva.findFirst.mockReset();
  fila.enfileirados.length = 0;
  fila.agendados.clear();
  fila.concluidos.clear();
  fila.removidos.length = 0;
  prismaMock.user.findUnique.mockResolvedValue(usuarioDaSessao());
});

describe("avisos ao estabelecimento na rota (0032)", () => {
  it("CLIENTE cancela pelo token ⇒ cancelamento ao cliente + aviso ao dono (só chaves no job)", async () => {
    cenario();
    const res = await request(app).post(`/modules/agendamento/public/demo/reservas/token/${TOKEN}/cancelar`).send({});
    expect(res.status).toBe(200);
    expect(tipos()).toEqual(["cancelamento", "aviso_cancelamento_cliente"]);
    expect(fila.enfileirados[1]!.job).toEqual({ tenantId: "t1", reservaId: R_ID, tipo: "aviso_cancelamento_cliente" });
  });

  it("CLIENTE cancela enquanto o aviso de nova reserva ESPERA ⇒ ele é removido e nada vai ao dono (C3b)", async () => {
    cenario();
    await fila.agendar({ tenantId: "t1", reservaId: R_ID, tipo: "aviso_nova_reserva" }, 120_000, `aviso-nova-${R_ID}`);
    const res = await request(app).post(`/modules/agendamento/public/demo/reservas/token/${TOKEN}/cancelar`).send({});
    expect(res.status).toBe(200);
    expect(tipos()).toEqual(["cancelamento"]);
    expect(fila.agendados.has(`aviso-nova-${R_ID}`)).toBe(false);
  });

  it("CLIENTE cancela depois de o aviso de nova reserva ter SAÍDO (concluído) ⇒ avisa o cancelamento", async () => {
    cenario();
    await fila.agendar({ tenantId: "t1", reservaId: R_ID, tipo: "aviso_nova_reserva" }, 120_000, `aviso-nova-${R_ID}`);
    fila.concluir(`aviso-nova-${R_ID}`);
    await request(app).post(`/modules/agendamento/public/demo/reservas/token/${TOKEN}/cancelar`).send({});
    expect(tipos()).toEqual(["cancelamento", "aviso_cancelamento_cliente"]);
  });

  it("cancelar de novo (já cancelada) ⇒ nenhum aviso novo", async () => {
    cenario();
    prismaMock.reserva.findFirst.mockReset().mockResolvedValue(reserva("cancelada"));
    const res = await request(app).post(`/modules/agendamento/public/demo/reservas/token/${TOKEN}/cancelar`).send({});
    expect(res.status).toBe(200);
    expect(tipos()).toEqual([]);
  });

  it("LOJISTA cancela no painel ⇒ o cliente é avisado, o dono NÃO", async () => {
    cenario();
    const res = await request(app)
      .post(`/modules/agendamento/reservas/${R_ID}/cancelar`)
      .set("Authorization", `Bearer ${jwtDono}`);
    expect(res.status).toBe(200);
    expect(tipos()).toEqual(["cancelamento"]);
  });
});

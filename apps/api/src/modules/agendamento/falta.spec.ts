import "reflect-metadata";
import { describe, it, expect, beforeEach, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { MarcarFaltaService } from "./services/reservas/MarcarFaltaService";
import { ehFalta } from "./services/reservas/montarReservaPainel";
import { montarReservaPublica } from "./services/reservas/montarReservaPublica";
import type { ObterConfigService } from "./services/config/ObterConfigService";

/**
 * Falta (agendamento/0043) — o serviço com o Prisma mockado. Trava o que o código PEDE ao banco (o `tenantId` em toda
 * leitura e escrita, a escrita condicional) e as recusas (404 de outro tenant, 409 antes do início e na cancelada),
 * e a régua única da falta (`ehFalta`).
 */

const T1 = "11111111-1111-1111-1111-111111111111";
const R_ID = "44444444-4444-4444-8444-444444444444";
const AGORA = new Date("2026-11-10T15:00:00Z");
const MIN = 60_000;

const prismaMock = {
  reserva: { findFirst: vi.fn(), updateMany: vi.fn() },
  servico: { findFirst: vi.fn() },
  profissional: { findFirst: vi.fn() },
  pagamentoReserva: { findFirst: vi.fn() }
};
const prisma = prismaMock as unknown as PrismaClient;
const obterConfig = {
  execute: vi.fn(async () => ({ timezone: "America/Sao_Paulo" }))
} as unknown as ObterConfigService;
const servico = () => new MarcarFaltaService(prisma, { agora: () => AGORA }, obterConfig);

type Status = "hold" | "confirmada" | "cancelada";

function reserva(parcial: { status?: Status; inicioMs?: number; faltaEm?: Date | null } = {}) {
  const inicio = new Date(AGORA.getTime() + (parcial.inicioMs ?? -30 * MIN));
  return {
    id: R_ID,
    tenantId: T1,
    status: (parcial.status ?? "confirmada") as Status,
    consumidorNome: "Ana",
    consumidorTelefone: "+5521999990000",
    consumidorEmail: "ana@exemplo.com",
    token: "token-secreto",
    expiraEm: null,
    faltaEm: parcial.faltaEm ?? null,
    anonimizadaEm: null,
    createdAt: AGORA,
    updatedAt: AGORA,
    itens: [
      {
        id: "55555555-5555-4555-8555-555555555555",
        tenantId: T1,
        reservaId: R_ID,
        servicoId: "22222222-2222-4222-8222-222222222222",
        profissionalId: "33333333-3333-4333-8333-333333333333",
        inicio,
        fim: new Date(inicio.getTime() + 30 * MIN),
        duracaoMin: 30,
        valorCentavos: 5000,
        ordem: 0,
        escolhas: [],
        valorCheioCentavos: null,
        promocaoNome: null,
        createdAt: AGORA
      }
    ]
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  prismaMock.servico.findFirst.mockResolvedValue({ nome: "Corte" });
  prismaMock.profissional.findFirst.mockResolvedValue({ nome: "Bia" });
  prismaMock.pagamentoReserva.findFirst.mockResolvedValue(null);
  prismaMock.reserva.updateMany.mockResolvedValue({ count: 1 });
});

describe("MarcarFaltaService (agendamento/0043)", () => {
  it("marca: lê e grava presos ao tenant, com a escrita condicional (status, sem marca, item já começado)", async () => {
    prismaMock.reserva.findFirst
      .mockResolvedValueOnce(reserva())
      .mockResolvedValueOnce(reserva({ faltaEm: AGORA }));

    const out = await servico().execute({ tenantId: T1, reservaId: R_ID, falta: true });

    expect(prismaMock.reserva.findFirst).toHaveBeenCalledWith({
      where: { id: R_ID, tenantId: T1 },
      include: { itens: { where: { tenantId: T1 } } }
    });
    expect(prismaMock.reserva.updateMany).toHaveBeenCalledWith({
      where: {
        id: R_ID,
        tenantId: T1,
        status: "confirmada",
        faltaEm: null,
        itens: { some: { tenantId: T1, inicio: { lte: AGORA } } }
      },
      data: { faltaEm: AGORA }
    });
    expect(out.falta).toBe(true);
    expect(JSON.stringify(out)).not.toMatch(/token-secreto|tenantId|faltaEm/);
  });

  it("marcar de novo é idempotente: a escrita condicional não acha linha e a resposta segue com a falta", async () => {
    const marcada = reserva({ faltaEm: new Date(AGORA.getTime() - 5 * MIN) });
    prismaMock.reserva.findFirst.mockResolvedValue(marcada);
    prismaMock.reserva.updateMany.mockResolvedValue({ count: 0 });

    const out = await servico().execute({ tenantId: T1, reservaId: R_ID, falta: true });
    expect(out.falta).toBe(true);
  });

  it("desfaz: grava NULL preso ao tenant, sem condição de horário nem de status", async () => {
    prismaMock.reserva.findFirst
      .mockResolvedValueOnce(reserva({ faltaEm: AGORA }))
      .mockResolvedValueOnce(reserva());

    const out = await servico().execute({ tenantId: T1, reservaId: R_ID, falta: false });

    expect(prismaMock.reserva.updateMany).toHaveBeenCalledWith({
      where: { id: R_ID, tenantId: T1, faltaEm: { not: null } },
      data: { faltaEm: null }
    });
    expect(out.falta).toBe(false);
  });

  it.each([true, false])("reserva de outro tenant (ou inexistente) ⇒ 404 sem escrita (falta=%s)", async (falta) => {
    prismaMock.reserva.findFirst.mockResolvedValue(null);
    await expect(servico().execute({ tenantId: T1, reservaId: R_ID, falta })).rejects.toMatchObject({
      statusCode: 404,
      code: "RESERVA_NOT_FOUND"
    });
    expect(prismaMock.reserva.updateMany).not.toHaveBeenCalled();
  });

  it("não começou ⇒ 409 RESERVA_NAO_COMECOU sem escrita (o instante exato do início já vale)", async () => {
    prismaMock.reserva.findFirst.mockResolvedValue(reserva({ inicioMs: 1 }));
    await expect(servico().execute({ tenantId: T1, reservaId: R_ID, falta: true })).rejects.toMatchObject({
      statusCode: 409,
      code: "RESERVA_NAO_COMECOU"
    });
    expect(prismaMock.reserva.updateMany).not.toHaveBeenCalled();

    prismaMock.reserva.findFirst.mockResolvedValue(reserva({ inicioMs: 0 }));
    await servico().execute({ tenantId: T1, reservaId: R_ID, falta: true });
    expect(prismaMock.reserva.updateMany).toHaveBeenCalledTimes(1);
  });

  it("reserva sem item do tenant (as FKs não amarram o tenant) nunca 'começou' ⇒ 409 sem escrita", async () => {
    prismaMock.reserva.findFirst.mockResolvedValue({ ...reserva(), itens: [] });
    await expect(servico().execute({ tenantId: T1, reservaId: R_ID, falta: true })).rejects.toMatchObject({
      statusCode: 409
    });
    expect(prismaMock.reserva.updateMany).not.toHaveBeenCalled();
  });

  it.each(["cancelada", "hold"] as const)("%s ⇒ 409 RESERVA_NAO_CONFIRMADA sem escrita", async (status) => {
    prismaMock.reserva.findFirst.mockResolvedValue(reserva({ status }));
    await expect(servico().execute({ tenantId: T1, reservaId: R_ID, falta: true })).rejects.toMatchObject({
      statusCode: 409,
      code: "RESERVA_NAO_CONFIRMADA"
    });
    expect(prismaMock.reserva.updateMany).not.toHaveBeenCalled();
  });
});

describe("ehFalta — a régua única (D2, A1)", () => {
  const base = reserva();
  const inicio = base.itens[0]!.inicio;

  it("confirmada marcada no início ou depois ⇒ falta", () => {
    expect(ehFalta({ ...base, faltaEm: inicio })).toBe(true);
    expect(ehFalta({ ...base, faltaEm: new Date(inicio.getTime() + MIN) })).toBe(true);
  });

  it("marca anterior ao início ATUAL (sobrou de antes de um reagendar) ⇒ não é falta", () => {
    expect(ehFalta({ ...base, faltaEm: new Date(inicio.getTime() - 1) })).toBe(false);
  });

  it("cancelada com marca, sem marca, campo ausente e sem itens ⇒ não é falta", () => {
    expect(ehFalta({ ...base, status: "cancelada", faltaEm: AGORA })).toBe(false);
    expect(ehFalta({ ...base, faltaEm: null })).toBe(false);
    const { faltaEm: _f, ...semCampo } = base;
    expect(ehFalta(semCampo as typeof base)).toBe(false);
    expect(ehFalta({ ...base, faltaEm: AGORA, itens: [] })).toBe(false);
  });
});

describe("C12 — a falta nunca chega à superfície pública (G5 do guard)", () => {
  it("`montarReservaPublica` com `faltaEm` preenchido devolve exatamente as mesmas chaves, sem falta", async () => {
    const opcoes = { pagamento: false, agora: AGORA };
    const sem = await montarReservaPublica(prisma, T1, "America/Sao_Paulo", reserva(), opcoes);
    const com = await montarReservaPublica(prisma, T1, "America/Sao_Paulo", reserva({ faltaEm: AGORA }), opcoes);

    expect(Object.keys(com).sort()).toEqual(Object.keys(sem).sort());
    expect(com).toEqual(sem);
    expect(JSON.stringify(com)).not.toMatch(/falta/i);
  });
});

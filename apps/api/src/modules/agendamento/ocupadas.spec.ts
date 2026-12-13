import "reflect-metadata";
import { describe, it, expect, vi } from "vitest";
import { ReservasOcupadasPrisma } from "./services/slots/ReservasOcupadasProvider";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyPrisma = any;

const AGORA = new Date("2026-07-01T00:00:00Z");
const relogio = { agora: () => AGORA };

/**
 * Gancho #1 ligado (0003 → 0009): `ReservasOcupadasPrisma` desconta ITENS de reserva
 * (`ReservaServico`) cujo carrinho pai está confirmado ou é hold ativo. INVARIANTE 1: o `where`
 * SEMPRE carrega `tenantId` no item (+ `profissionalId`); o status vem pela relação `reserva`.
 */
describe("ReservasOcupadasPrisma (0009 — itens)", () => {
  it("filtra itens por tenantId + profissionalId; status confirmada/hold-ativo via relação", async () => {
    const findMany = vi.fn().mockResolvedValue([
      { inicio: new Date("2026-07-10T12:00:00Z"), fim: new Date("2026-07-10T13:00:00Z") }
    ]);
    const prisma = { reservaServico: { findMany } } as AnyPrisma;

    const de = new Date("2026-07-10T00:00:00Z");
    const ate = new Date("2026-07-10T23:59:59Z");
    const out = await new ReservasOcupadasPrisma(prisma, relogio as AnyPrisma).ocupados({
      tenantId: "t1",
      profissionalId: "p1",
      de,
      ate
    });

    // Isolamento (tenantId no item) + regra de atividade (via relação) travados na where-clause.
    expect(findMany).toHaveBeenCalledWith({
      where: {
        tenantId: "t1",
        profissionalId: "p1",
        inicio: { lt: ate },
        fim: { gt: de },
        reserva: {
          OR: [
            { status: "confirmada" },
            { status: "hold", expiraEm: { gt: AGORA } }
          ]
        }
      },
      select: { inicio: true, fim: true }
    });
    // Mapeia para IntervaloOcupado { inicio, fim }.
    expect(out).toEqual([
      { inicio: new Date("2026-07-10T12:00:00Z"), fim: new Date("2026-07-10T13:00:00Z") }
    ]);
  });

  it("nunca consulta itens sem tenantId no where", async () => {
    const findMany = vi.fn().mockResolvedValue([]);
    const prisma = { reservaServico: { findMany } } as AnyPrisma;

    await new ReservasOcupadasPrisma(prisma, relogio as AnyPrisma).ocupados({
      tenantId: "t1",
      profissionalId: "p1",
      de: new Date(),
      ate: new Date()
    });

    const where = findMany.mock.calls[0]![0].where;
    expect(where.tenantId).toBe("t1");
  });

  // (0004) exclusão do próprio item ao reagendar — aditiva, default no-op.
  it("SEM excluirReservaServicoId: o where NÃO carrega `id` (regressão 0002/0003/0009)", async () => {
    const findMany = vi.fn().mockResolvedValue([]);
    const prisma = { reservaServico: { findMany } } as AnyPrisma;

    await new ReservasOcupadasPrisma(prisma, relogio as AnyPrisma).ocupados({
      tenantId: "t1",
      profissionalId: "p1",
      de: new Date(),
      ate: new Date()
    });

    const where = findMany.mock.calls[0]![0].where;
    expect(where).not.toHaveProperty("id");
  });

  it("COM excluirReservaServicoId: o where exclui o próprio item (`id: { not }`)", async () => {
    const findMany = vi.fn().mockResolvedValue([]);
    const prisma = { reservaServico: { findMany } } as AnyPrisma;

    await new ReservasOcupadasPrisma(prisma, relogio as AnyPrisma).ocupados({
      tenantId: "t1",
      profissionalId: "p1",
      de: new Date(),
      ate: new Date(),
      excluirReservaServicoId: "item-atual"
    });

    const where = findMany.mock.calls[0]![0].where;
    // Escopo continua preso a { tenantId, profissionalId } — a exclusão é aditiva.
    expect(where.tenantId).toBe("t1");
    expect(where.profissionalId).toBe("p1");
    expect(where.id).toEqual({ not: "item-atual" });
  });
});

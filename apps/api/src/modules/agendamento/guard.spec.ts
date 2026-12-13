import "reflect-metadata";
import { describe, it, expect, vi } from "vitest";
import { VerificarAgendamentosAfetadosService } from "./services/guard/VerificarAgendamentosAfetadosService";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyPrisma = any;

const AGORA = new Date("2026-07-01T00:00:00Z");
const relogio = { agora: () => AGORA } as AnyPrisma;
const obterConfig = {
  execute: vi.fn().mockResolvedValue({ timezone: "America/Sao_Paulo" })
} as AnyPrisma;

// Item de reserva marcado futuro: 2026-07-10, 09:00–10:00 local (America/Sao_Paulo, -03:00).
const RESERVA = { inicio: new Date("2026-07-10T12:00:00Z"), fim: new Date("2026-07-10T13:00:00Z") };
const DIAS = ["domingo", "segunda", "terca", "quarta", "quinta", "sexta", "sabado"] as const;
const faixasTodoDia = (horaInicio: string, horaFim: string) =>
  DIAS.map((diaSemana) => ({ diaSemana, horaInicio, horaFim }));

function guard(itens: typeof RESERVA[], profissionalFindMany = vi.fn()) {
  const prisma = {
    // 0009: o guard materializa ITENS de reserva (ReservaServico), não a Reserva.
    reservaServico: { findMany: vi.fn().mockResolvedValue(itens) },
    profissional: { findMany: profissionalFindMany.mockResolvedValue([{ id: "p1" }]) }
  } as AnyPrisma;
  return {
    svc: new VerificarAgendamentosAfetadosService(prisma, obterConfig, relogio),
    prisma
  };
}

/**
 * Gancho #2 ligado (0003 → 0009): o guard AGENDAMENTO_AFETADO real, agora sobre ITENS. Reusa a
 * projeção de `motor/tempo.ts` para materializar cada item e compará-lo com o estado PROPOSTO.
 */
describe("VerificarAgendamentosAfetadosService (0009 — itens)", () => {
  it("bloqueio que se sobrepõe a reserva marcada → 409 AGENDAMENTO_AFETADO", async () => {
    const { svc } = guard([RESERVA]);
    await expect(
      svc.execute({
        tenantId: "t1",
        mudanca: {
          tipo: "bloqueio",
          profissionalId: "p1",
          inicio: new Date("2026-07-10T12:30:00Z"),
          fim: new Date("2026-07-10T13:30:00Z")
        }
      })
    ).rejects.toMatchObject({ statusCode: 409, code: "AGENDAMENTO_AFETADO" });
  });

  it("bloqueio que NÃO toca a reserva → passa", async () => {
    const { svc } = guard([RESERVA]);
    await expect(
      svc.execute({
        tenantId: "t1",
        mudanca: {
          tipo: "bloqueio",
          profissionalId: "p1",
          inicio: new Date("2026-07-10T15:00:00Z"),
          fim: new Date("2026-07-10T16:00:00Z")
        }
      })
    ).resolves.toBeUndefined();
  });

  it("expediente proposto que deixa de cobrir a reserva → 409", async () => {
    const { svc } = guard([RESERVA]);
    await expect(
      svc.execute({
        tenantId: "t1",
        mudanca: { tipo: "faixas", profissionalId: "p1", faixas: faixasTodoDia("14:00", "18:00") }
      })
    ).rejects.toMatchObject({ statusCode: 409, code: "AGENDAMENTO_AFETADO" });
  });

  it("expediente proposto que ainda cobre a reserva → passa", async () => {
    const { svc } = guard([RESERVA]);
    await expect(
      svc.execute({
        tenantId: "t1",
        mudanca: { tipo: "faixas", profissionalId: "p1", faixas: faixasTodoDia("08:00", "18:00") }
      })
    ).resolves.toBeUndefined();
  });

  it("caso geral: enumera seguidores E lê ITENS SEMPRE com tenantId; status via relação (invariante 1)", async () => {
    const { svc, prisma } = guard([]);
    await svc.execute({
      tenantId: "t1",
      mudanca: { tipo: "faixas", profissionalId: null, faixas: faixasTodoDia("08:00", "18:00") }
    });

    expect(prisma.profissional.findMany).toHaveBeenCalledWith({
      where: { tenantId: "t1", segueExpedienteGeral: true },
      select: { id: true }
    });
    const itemWhere = prisma.reservaServico.findMany.mock.calls[0][0].where;
    expect(itemWhere.tenantId).toBe("t1");
    expect(itemWhere.inicio).toEqual({ gte: AGORA });
    expect(itemWhere.reserva.OR).toEqual([
      { status: "confirmada" },
      { status: "hold", expiraEm: { gt: AGORA } }
    ]);
  });

  it("sem reservas marcadas → não bloqueia", async () => {
    const { svc } = guard([]);
    await expect(
      svc.execute({
        tenantId: "t1",
        mudanca: { tipo: "faixas", profissionalId: "p1", faixas: [] }
      })
    ).resolves.toBeUndefined();
  });
});

/**
 * Enumeração dos afetados (0017): a MESMA verificação, sem lançar no primeiro. É ela que
 * permite ao painel conduzir a resolução (cancelar/reagendar) antes de gravar o expediente.
 */
describe("VerificarAgendamentosAfetadosService.listar (0017)", () => {
  const item = (id: string, hUTC: string) => ({
    id,
    reservaId: `r-${id}`,
    inicio: new Date(`2026-07-10T${hUTC}:00:00Z`),
    fim: new Date(`2026-07-10T${Number(hUTC) + 1}:00:00Z`)
  });

  it("devolve TODOS os afetados, não só o primeiro", async () => {
    // 09:00, 11:00 e 15:00 locais (America/Sao_Paulo).
    const { svc } = guard([item("i1", "12"), item("i2", "14"), item("i3", "18")]);

    const afetados = await svc.listar({
      tenantId: "t1",
      // Expediente proposto só de manhã: 11:00 e 15:00 ficam de fora; 09:00 continua coberto.
      mudanca: { tipo: "faixas", profissionalId: "p1", faixas: faixasTodoDia("08:00", "10:00") }
    });

    expect(afetados).toEqual([
      { reservaId: "r-i2", itemId: "i2" },
      { reservaId: "r-i3", itemId: "i3" }
    ]);
  });

  it("expediente que continua cobrindo tudo → lista vazia (e execute não lança)", async () => {
    const { svc } = guard([item("i1", "12")]);
    const mudanca = {
      tipo: "faixas" as const,
      profissionalId: "p1",
      faixas: faixasTodoDia("08:00", "18:00")
    };

    await expect(svc.listar({ tenantId: "t1", mudanca })).resolves.toEqual([]);
    await expect(svc.execute({ tenantId: "t1", mudanca })).resolves.toBeUndefined();
  });

  it("bloqueio: lista os itens que ele atropela", async () => {
    const { svc } = guard([item("i1", "12"), item("i2", "18")]);

    const afetados = await svc.listar({
      tenantId: "t1",
      mudanca: {
        tipo: "bloqueio",
        profissionalId: "p1",
        inicio: new Date("2026-07-10T12:30:00Z"),
        fim: new Date("2026-07-10T13:30:00Z")
      }
    });

    expect(afetados).toEqual([{ reservaId: "r-i1", itemId: "i1" }]);
  });

  it("lê os itens SEMPRE com tenantId, em ordem cronológica (invariante 1)", async () => {
    const { svc, prisma } = guard([item("i1", "12")]);

    await svc.listar({
      tenantId: "t1",
      mudanca: { tipo: "faixas", profissionalId: null, faixas: faixasTodoDia("08:00", "18:00") }
    });

    expect(prisma.profissional.findMany).toHaveBeenCalledWith({
      where: { tenantId: "t1", segueExpedienteGeral: true },
      select: { id: true }
    });
    const arg = prisma.reservaServico.findMany.mock.calls[0][0];
    expect(arg.where.tenantId).toBe("t1");
    expect(arg.orderBy).toEqual({ inicio: "asc" });
    expect(arg.select).toEqual({ id: true, reservaId: true, inicio: true, fim: true });
  });

  it("escopo vazio (ninguém segue o geral) → lista vazia sem ler reserva nenhuma", async () => {
    const { svc, prisma } = guard([item("i1", "12")], vi.fn().mockResolvedValue([]));
    prisma.profissional.findMany.mockResolvedValue([]);

    await expect(
      svc.listar({
        tenantId: "t1",
        mudanca: { tipo: "faixas", profissionalId: null, faixas: faixasTodoDia("14:00", "18:00") }
      })
    ).resolves.toEqual([]);
    expect(prisma.reservaServico.findMany).not.toHaveBeenCalled();
  });
});

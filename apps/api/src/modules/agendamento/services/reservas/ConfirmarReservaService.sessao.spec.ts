import "reflect-metadata";
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { PrismaClient } from "@prisma/client";

vi.mock("./montarReservaPublica", () => ({
  montarReservaPublica: vi.fn(async () => ({ token: "T".repeat(32) }))
}));

import { HoldStoreMemoria } from "../../../../shared/infra/contadores/HoldStoreMemoria";
import { ConfirmarReservaService } from "./ConfirmarReservaService";
import { instalarOcupacaoFake } from "./transacaoOcupacaoFake";
import type { ObterConfigService } from "../config/ObterConfigService";
import type { AgendarNotificacaoService } from "../notificacoes/AgendarNotificacaoService";

/**
 * Confirmar COM sessão do consumidor (agendamento/0023, D8 + D12).
 *
 * - O e-mail gravado na reserva é o da sessão (provado), não o do corpo.
 * - Nome e telefone ficam lembrados no cadastro — filtrado por `id` E `tenantId`.
 * - Sem sessão, nada muda e nada é gravado no cadastro.
 */
const AGORA = new Date("2026-09-24T12:00:00Z");
const SEGREDO = "S".repeat(32);

function montar() {
  // 0034: a confirmação é numa transação, sob a trava da ocupação (concedida e livre por padrão).
  const prisma = instalarOcupacaoFake({
    $queryRaw: vi.fn(async () => [{ ok: true }]),
    reservaServico: { findFirst: vi.fn(async (_args: { where: Record<string, unknown> }) => null as unknown) },
    reserva: {
      findFirst: vi.fn(async () => ({
        id: "r1",
        tenantId: "t1",
        status: "hold",
        expiraEm: new Date(AGORA.getTime() + 60_000),
        itens: [
          {
            profissionalId: "p1",
            inicio: new Date("2026-10-01T13:00:00Z"),
            fim: new Date("2026-10-01T14:00:00Z")
          }
        ]
      })),
      // 0029: a transição é condicional (`updateMany` com status e prazo no `where`).
      updateMany: vi.fn(async (_args: { where: unknown; data: Record<string, unknown> }) => ({ count: 1 }))
    },
    // 0029: sem pagamento em andamento para a reserva.
    pagamentoReserva: { findFirst: vi.fn(async () => null) },
    consumidor: { updateMany: vi.fn(async () => ({ count: 1 })) }
  });
  const holds = new HoldStoreMemoria();
  const servico = new ConfirmarReservaService(
    prisma as unknown as PrismaClient,
    { execute: async () => ({ timezone: "America/Sao_Paulo" }) } as unknown as ObterConfigService,
    { agora: () => AGORA },
    holds,
    { aoConfirmar: vi.fn(async () => {}) } as unknown as AgendarNotificacaoService,
    // 0029: pagamento online desligado (fluxo de hoje).
    { execute: async () => ({ oferta: null, modoConfigurado: "desligado", stripeContaId: null }) } as never
  );
  return { prisma, holds, servico };
}

async function segurar(holds: HoldStoreMemoria) {
  await holds.tentarSegurar(`hold:t1:p1:${new Date("2026-10-01T13:00:00Z").getTime()}`, SEGREDO, 60_000);
}

const ENTRADA = {
  tenantId: "t1",
  reservaId: "r1",
  nome: "Ana",
  telefone: "+5511999998888",
  email: "outro@exemplo.com",
  segredoHold: SEGREDO
};

beforeEach(() => vi.clearAllMocks());

describe("ConfirmarReservaService com sessão (0023)", () => {
  it("grava o e-mail DA SESSÃO, mesmo com outro no corpo (D8)", async () => {
    const { prisma, holds, servico } = montar();
    await segurar(holds);

    await servico.execute({ ...ENTRADA, sessao: { consumidorId: "c1", email: "ana@exemplo.com" } });

    expect(prisma.reserva.updateMany.mock.calls[0]![0].data.consumidorEmail).toBe("ana@exemplo.com");
  });

  it("lembra nome e telefone no cadastro, filtrando por id E tenantId (D12)", async () => {
    const { prisma, holds, servico } = montar();
    await segurar(holds);

    await servico.execute({ ...ENTRADA, sessao: { consumidorId: "c1", email: "ana@exemplo.com" } });

    expect(prisma.consumidor.updateMany).toHaveBeenCalledWith({
      where: { id: "c1", tenantId: "t1" },
      data: { nome: "Ana", telefone: "+5511999998888" }
    });
  });

  it("falha ao lembrar os dados não derruba a confirmação", async () => {
    const { prisma, holds, servico } = montar();
    await segurar(holds);
    prisma.consumidor.updateMany.mockRejectedValueOnce(new Error("banco"));
    const erro = vi.spyOn(console, "error").mockImplementation(() => {});

    const out = await servico.execute({
      ...ENTRADA,
      sessao: { consumidorId: "c1", email: "ana@exemplo.com" }
    });

    expect(out.token).toBeDefined();
    erro.mockRestore();
  });

  it("sem sessão: e-mail do corpo, e nada gravado no cadastro (C17)", async () => {
    const { prisma, holds, servico } = montar();
    await segurar(holds);

    await servico.execute(ENTRADA);

    expect(prisma.reserva.updateMany.mock.calls[0]![0].data.consumidorEmail).toBe("outro@exemplo.com");
    expect(prisma.consumidor.updateMany).not.toHaveBeenCalled();
  });
});

/**
 * 0034 — confirmar OCUPA a agenda: a transição roda sob a trava da ocupação, relendo por intervalo (a própria reserva
 * fora). Um hold sobreposto gravado enquanto este parecia vencido barra a confirmação (crítica CR1).
 */
describe("ConfirmarReservaService — trava da ocupação (0034)", () => {
  it("relê a ocupação por intervalo, sem a própria reserva, ANTES de confirmar", async () => {
    const { prisma, holds, servico } = montar();
    await segurar(holds);
    await servico.execute(ENTRADA);
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
    expect(prisma.reservaServico.findFirst.mock.calls[0]![0].where).toMatchObject({
      tenantId: "t1",
      profissionalId: "p1",
      inicio: { lt: new Date("2026-10-01T14:00:00Z") },
      fim: { gt: new Date("2026-10-01T13:00:00Z") },
      reservaId: { not: "r1" }
    });
    expect(prisma.reservaServico.findFirst.mock.invocationCallOrder[0]!).toBeLessThan(
      prisma.reserva.updateMany.mock.invocationCallOrder[0]!
    );
  });

  it("sobreposição na releitura ⇒ 409 HOLD_EXPIRADO, nada confirmado", async () => {
    const { prisma, holds, servico } = montar();
    await segurar(holds);
    prisma.reservaServico.findFirst.mockResolvedValue({ id: "de-outro" });
    await expect(servico.execute(ENTRADA)).rejects.toMatchObject({ statusCode: 409, code: "HOLD_EXPIRADO" });
    expect(prisma.reserva.updateMany).not.toHaveBeenCalled();
    expect(prisma.consumidor.updateMany).not.toHaveBeenCalled();
  });

  it("disputa nas 3 tentativas ⇒ 409 RESERVA_EM_ALTERACAO (o horário segue dele), nada confirmado", async () => {
    const { prisma, holds, servico } = montar();
    await segurar(holds);
    prisma.$queryRaw.mockResolvedValue([{ ok: false }]);
    const aviso = vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(servico.execute(ENTRADA)).rejects.toMatchObject({
      statusCode: 409,
      code: "RESERVA_EM_ALTERACAO",
      message: "Seu horário continua reservado. Tente de novo em instantes."
    });
    expect(prisma.reserva.updateMany).not.toHaveBeenCalled();
    aviso.mockRestore();
  });
});

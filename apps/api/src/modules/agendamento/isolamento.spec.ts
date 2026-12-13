import "reflect-metadata";
import { describe, it, expect, vi } from "vitest";
import { CriarServicoService } from "./services/servicos/CriarServicoService";
import { AtualizarServicoService } from "./services/servicos/AtualizarServicoService";
import { DefinirServicosDoProfissionalService } from "./services/profissionais/DefinirServicosDoProfissionalService";
import { RemoverBloqueioService } from "./services/disponibilidade/RemoverBloqueioService";

const servicoInput = {
  nome: "Corte",
  valorCentavos: 5000,
  duracaoMin: 30,
  ativo: true
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyPrisma = any;

describe("isolamento por tenant (INVARIANTE 1) — módulo agendamento", () => {
  it("CriarServico grava o tenantId da sessão", async () => {
    const prisma = {
      servico: { create: vi.fn().mockResolvedValue({ id: "s1" }) }
    } as AnyPrisma;

    await new CriarServicoService(prisma).execute({
      tenantId: "t1",
      input: servicoInput
    });

    expect(prisma.servico.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ tenantId: "t1" })
      })
    );
  });

  it("AtualizarServico de outro tenant → 404 e não edita", async () => {
    const prisma = {
      servico: { findFirst: vi.fn().mockResolvedValue(null), update: vi.fn() }
    } as AnyPrisma;

    await expect(
      new AtualizarServicoService(prisma).execute({
        tenantId: "t1",
        id: "s1",
        input: servicoInput
      })
    ).rejects.toMatchObject({ statusCode: 404 });
    expect(prisma.servico.update).not.toHaveBeenCalled();
  });

  it("DefinirServicos rejeita serviço de outro tenant → 400 e não grava", async () => {
    const prisma = {
      profissional: {
        findFirst: vi.fn().mockResolvedValue({ id: "p1", nome: "X", ativo: true })
      },
      servico: { count: vi.fn().mockResolvedValue(1) }, // só 1 dos 2 pedidos é válido
      $transaction: vi.fn()
    } as AnyPrisma;

    await expect(
      new DefinirServicosDoProfissionalService(prisma).execute({
        tenantId: "t1",
        profissionalId: "p1",
        servicoIds: ["a", "b"]
      })
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it("RemoverBloqueio filtra por id + tenantId; 0 removidos → 404", async () => {
    const prisma = {
      bloqueio: { deleteMany: vi.fn().mockResolvedValue({ count: 0 }) }
    } as AnyPrisma;

    await expect(
      new RemoverBloqueioService(prisma).execute({ tenantId: "t1", id: "b1" })
    ).rejects.toMatchObject({ statusCode: 404 });
    expect(prisma.bloqueio.deleteMany).toHaveBeenCalledWith({
      where: { id: "b1", tenantId: "t1" }
    });
  });
});

import "reflect-metadata";
import { describe, expect, it, vi } from "vitest";
import { LimparExpiradosService, linhaDeLogLimpeza } from "./LimparExpiradosService";

describe("LimparExpiradosService (core/0037, #38, #44)", () => {
  it("apaga as duas tabelas por `expiraEm < agora`, e só por isso; devolve as contagens", async () => {
    const prisma = {
      cadastroPendente: { deleteMany: vi.fn().mockResolvedValue({ count: 3 }) },
      tokenRedefinicaoSenha: { deleteMany: vi.fn().mockResolvedValue({ count: 1 }) },
      estadoOAuthRecebimento: { deleteMany: vi.fn().mockResolvedValue({ count: 2 }) }
    };
    const agora = new Date("2026-11-10T12:00:00Z");

    const resumo = await new LimparExpiradosService(prisma as never).execute(agora);

    expect(prisma.cadastroPendente.deleteMany).toHaveBeenCalledWith({ where: { expiraEm: { lt: agora } } });
    expect(prisma.tokenRedefinicaoSenha.deleteMany).toHaveBeenCalledWith({ where: { expiraEm: { lt: agora } } });
    // core/0041: os pedidos de vínculo de conta Stripe vencidos, também só por `expiraEm`.
    expect(prisma.estadoOAuthRecebimento.deleteMany).toHaveBeenCalledWith({ where: { expiraEm: { lt: agora } } });
    expect(resumo).toEqual({ cadastrosPendentes: 3, tokensRedefinicao: 1, estadosOAuth: 2 });
  });

  it("erro do banco propaga (o BullMQ tenta a rodada de novo)", async () => {
    const prisma = {
      cadastroPendente: { deleteMany: vi.fn().mockRejectedValue(new Error("banco fora")) },
      tokenRedefinicaoSenha: { deleteMany: vi.fn() },
      estadoOAuthRecebimento: { deleteMany: vi.fn() }
    };
    await expect(new LimparExpiradosService(prisma as never).execute()).rejects.toThrow("banco fora");
  });

  it("a linha de log só tem contagens", () => {
    expect(linhaDeLogLimpeza({ cadastrosPendentes: 2, tokensRedefinicao: 0, estadosOAuth: 1 })).toBe(
      "[limpeza] vencidos apagados: 2 cadastro(s) pendente(s), 0 token(s) de redefinição, 1 pedido(s) de vínculo de conta Stripe"
    );
  });
});

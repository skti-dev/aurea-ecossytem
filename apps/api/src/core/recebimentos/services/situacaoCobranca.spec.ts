import { describe, it, expect, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { situacaoCobranca } from "./situacaoCobranca";

function linha(extra: Record<string, unknown> = {}) {
  return {
    tenantId: "t1",
    stripeContaId: "acct_1",
    cadastroEnviado: true,
    cobrancasHabilitadas: true,
    repassesHabilitados: true,
    pixAtivo: false,
    recusada: false,
    pendenciasAbertas: 0,
    prazoPendencias: null,
    desconectadaEm: null,
    semAcessoDesde: null,
    ...extra
  };
}

function prismaCom(l: unknown) {
  const findUnique = vi.fn().mockResolvedValue(l);
  return { prisma: { contaRecebimento: { findUnique } } as unknown as PrismaClient, findUnique };
}

describe("situacaoCobranca (0029)", () => {
  it("lê pela PK tenantId, sem Stripe", async () => {
    const { prisma, findUnique } = prismaCom(linha());
    await situacaoCobranca(prisma, "t1");
    expect(findUnique).toHaveBeenCalledWith({ where: { tenantId: "t1" } });
  });

  it("sem conta ⇒ não cobra", async () => {
    const { prisma } = prismaCom(null);
    await expect(situacaoCobranca(prisma, "t1")).resolves.toEqual({
      podeCobrar: false,
      pixAtivo: false,
      stripeContaId: null
    });
  });

  it("ativa sem Pix ⇒ cobra só cartão", async () => {
    const { prisma } = prismaCom(linha());
    await expect(situacaoCobranca(prisma, "t1")).resolves.toEqual({
      podeCobrar: true,
      pixAtivo: false,
      stripeContaId: "acct_1"
    });
  });

  it("ativa com Pix", async () => {
    const { prisma } = prismaCom(linha({ pixAtivo: true }));
    expect((await situacaoCobranca(prisma, "t1")).pixAtivo).toBe(true);
  });

  it.each([
    ["desconectada", { desconectadaEm: new Date() }],
    ["sem acesso", { semAcessoDesde: new Date() }],
    ["cobranças desabilitadas", { cobrancasHabilitadas: false }]
  ])("%s ⇒ não cobra, nem Pix", async (_n, extra) => {
    const { prisma } = prismaCom(linha({ pixAtivo: true, ...extra }));
    const s = await situacaoCobranca(prisma, "t1");
    expect(s.podeCobrar).toBe(false);
    expect(s.pixAtivo).toBe(false);
  });
});

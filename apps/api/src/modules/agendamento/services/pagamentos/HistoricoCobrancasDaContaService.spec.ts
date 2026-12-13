import "reflect-metadata";
import { describe, expect, it, vi } from "vitest";
import { HistoricoCobrancasDaContaService } from "./HistoricoCobrancasDaContaService";

/** core/0041 (E2) — a porta "esta conta já cobrou?" implementada pelo agendamento. */
describe("HistoricoCobrancasDaContaService", () => {
  it("consulta as sessões pelo tenant E pela conta, e devolve só o booleano", async () => {
    const prisma = { sessaoPagamento: { findFirst: vi.fn().mockResolvedValue({ id: "s1" }) } };
    const svc = new HistoricoCobrancasDaContaService(prisma as never);
    expect(await svc.houveCobranca("t1", "acct_1")).toBe(true);
    expect(prisma.sessaoPagamento.findFirst).toHaveBeenCalledWith({
      where: { tenantId: "t1", stripeContaId: "acct_1" },
      select: { id: true }
    });
    prisma.sessaoPagamento.findFirst.mockResolvedValue(null);
    expect(await svc.houveCobranca("t1", "acct_1")).toBe(false);
  });

  it.each([
    ["", "acct_1"],
    ["t1", ""]
  ])("vazio (%j, %j) ⇒ erro antes do Prisma", async (t, c) => {
    const prisma = { sessaoPagamento: { findFirst: vi.fn() } };
    await expect(new HistoricoCobrancasDaContaService(prisma as never).houveCobranca(t, c)).rejects.toThrow();
    expect(prisma.sessaoPagamento.findFirst).not.toHaveBeenCalled();
  });
});

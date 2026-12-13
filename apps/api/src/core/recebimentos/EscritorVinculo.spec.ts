import "reflect-metadata";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { EscritorContaRecebimento } from "./services/EscritorContaRecebimento";

/** core/0041 — os métodos novos do escritor único: forma do `where`, recusa de vazio, carimbo monotônico. */

const contaRecebimento = { updateMany: vi.fn(), create: vi.fn() };
const estadoOAuthRecebimento = { upsert: vi.fn(), deleteMany: vi.fn() };
const escritor = new EscritorContaRecebimento({ contaRecebimento, estadoOAuthRecebimento } as never);

beforeEach(() => {
  vi.clearAllMocks();
  contaRecebimento.updateMany.mockResolvedValue({ count: 1 });
  estadoOAuthRecebimento.deleteMany.mockResolvedValue({ count: 1 });
});

describe("state do OAuth", () => {
  it("guardar: upsert por tenant (um pendente por estabelecimento), só o hash", async () => {
    const expira = new Date("2026-11-13T12:10:00Z");
    await escritor.guardarEstadoOAuth("t1", "u1", "hash", expira);
    expect(estadoOAuthRecebimento.upsert).toHaveBeenCalledWith({
      where: { tenantId: "t1" },
      create: { tenantId: "t1", userId: "u1", stateHash: "hash", expiraEm: expira },
      update: { userId: "u1", stateHash: "hash", expiraEm: expira }
    });
  });

  it("consumir: deleteMany por hash + tenant + usuário + validade; devolve o count", async () => {
    const agora = new Date("2026-11-13T12:00:00Z");
    estadoOAuthRecebimento.deleteMany.mockResolvedValue({ count: 0 });
    expect(await escritor.consumirEstadoOAuth("t1", "u1", "hash", agora)).toBe(0);
    expect(estadoOAuthRecebimento.deleteMany).toHaveBeenCalledWith({
      where: { stateHash: "hash", tenantId: "t1", userId: "u1", expiraEm: { gt: agora } }
    });
  });

  it.each([
    ["", "u1", "h"],
    ["t1", "", "h"],
    ["t1", "u1", ""]
  ])("vazio (%j, %j, %j) ⇒ erro ANTES do Prisma (sem filtro alcançaria todos)", async (t, u, h) => {
    await expect(escritor.consumirEstadoOAuth(t, u, h, new Date())).rejects.toThrow();
    await expect(escritor.guardarEstadoOAuth(t, u, h, new Date())).rejects.toThrow();
    expect(estadoOAuthRecebimento.deleteMany).not.toHaveBeenCalled();
    expect(estadoOAuthRecebimento.upsert).not.toHaveBeenCalled();
  });
});

describe("trocarPorVinculada e revincularMesma", () => {
  it("troca: a regra no `where` (desconectada OU nunca cobrou) e zera o carimbo (é outra conta)", async () => {
    const quando = new Date();
    await escritor.trocarPorVinculada("t1", "acct_velha", "acct_nova", quando);
    const { where, data } = contaRecebimento.updateMany.mock.calls[0]![0];
    expect(where).toEqual({
      tenantId: "t1",
      stripeContaId: "acct_velha",
      OR: [{ desconectadaEm: { not: null } }, { cobrancasHabilitadasDesde: null, cobrancasHabilitadas: false }]
    });
    expect(where.OR).not.toContainEqual({ semAcessoDesde: { not: null } });
    expect(data).toMatchObject({
      stripeContaId: "acct_nova",
      origem: "vinculada",
      cobrancasHabilitadasDesde: null,
      vinculadaEm: quando,
      cobrancasHabilitadas: false,
      desconectadaEm: null,
      semAcessoDesde: null
    });
  });

  it("mesma conta: não mexe em origem nem no carimbo", async () => {
    const quando = new Date();
    await escritor.revincularMesma("t1", "acct_1", quando);
    const { where, data } = contaRecebimento.updateMany.mock.calls[0]![0];
    expect(where).toEqual({ tenantId: "t1", stripeContaId: "acct_1" });
    expect(data).toEqual({ desconectadaEm: null, semAcessoDesde: null, verificadoEm: null, vinculadaEm: quando });
  });

  it("vazios ⇒ erro antes do Prisma", async () => {
    await expect(escritor.trocarPorVinculada("", "a", "b", new Date())).rejects.toThrow();
    await expect(escritor.revincularMesma("t1", "", new Date())).rejects.toThrow();
    expect(contaRecebimento.updateMany).not.toHaveBeenCalled();
  });
});

describe("carimbo de cobrança no `aplicar` (C12, E3)", () => {
  const conta = (charges: boolean) =>
    ({
      id: "acct_1",
      details_submitted: true,
      charges_enabled: charges,
      payouts_enabled: false,
      capabilities: {},
      requirements: { currently_due: [], past_due: [], current_deadline: null, disabled_reason: null }
    }) as never;

  it("com charges_enabled: carimba ANTES da escrita da leitura, só onde está vazio", async () => {
    await escritor.aplicar("t1", "acct_1", conta(true), new Date());
    expect(contaRecebimento.updateMany).toHaveBeenCalledTimes(2);
    expect(contaRecebimento.updateMany.mock.calls[0]![0]).toEqual({
      where: { tenantId: "t1", stripeContaId: "acct_1", cobrancasHabilitadasDesde: null },
      data: { cobrancasHabilitadasDesde: expect.any(Date) }
    });
  });

  it("sem charges_enabled: nenhum carimbo (e nunca apaga um existente)", async () => {
    await escritor.aplicar("t1", "acct_1", conta(false), new Date());
    expect(contaRecebimento.updateMany).toHaveBeenCalledTimes(1);
    expect(contaRecebimento.updateMany.mock.calls[0]![0].data).not.toHaveProperty("cobrancasHabilitadasDesde");
  });
});

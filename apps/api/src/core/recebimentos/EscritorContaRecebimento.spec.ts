import "reflect-metadata";
import { describe, it, expect, beforeEach, vi } from "vitest";
import type Stripe from "stripe";
import type { PrismaClient } from "@prisma/client";
import { ContaDivergenteError, EscritorContaRecebimento } from "./services/EscritorContaRecebimento";

/**
 * O escritor único da conta de recebimento (core/0020, plan T2).
 *
 * ⚠️ A suíte NÃO toca banco real. Ela afirma o FORMATO de cada `where` — que é o que decide o
 * isolamento e as corridas — e o tratamento de `count`. Que só uma requisição ganha a
 * reivindicação é garantia do Postgres (reavaliação do `WHERE` no `UPDATE` sob READ COMMITTED).
 */
const contaRecebimento = {
  create: vi.fn(),
  updateMany: vi.fn()
};
const escritor = new EscritorContaRecebimento({ contaRecebimento } as unknown as PrismaClient);

const contaStripe = (id = "acct_1") =>
  ({
    id,
    details_submitted: true,
    charges_enabled: true,
    payouts_enabled: false,
    capabilities: {},
    requirements: { currently_due: [], past_due: [], current_deadline: null, disabled_reason: null }
  }) as unknown as Stripe.Account;

beforeEach(() => {
  vi.clearAllMocks();
  contaRecebimento.updateMany.mockResolvedValue({ count: 1 });
  contaRecebimento.create.mockResolvedValue({});
});

const whereDa = () => contaRecebimento.updateMany.mock.calls[0]![0].where;
const dataDa = () => contaRecebimento.updateMany.mock.calls[0]![0].data;

describe("vincular", () => {
  it("cria a linha com o tenant e a conta", async () => {
    await escritor.vincular("t1", "acct_1");
    expect(contaRecebimento.create).toHaveBeenCalledWith({
      data: { tenantId: "t1", stripeContaId: "acct_1", origem: "criada", vinculadaEm: null }
    });
  });

  it("P2002 SOBE para o chamador (é ele quem decide o clique duplo)", async () => {
    contaRecebimento.create.mockRejectedValue({ code: "P2002" });
    await expect(escritor.vincular("t1", "acct_1")).rejects.toEqual({ code: "P2002" });
  });
});

describe("aplicar", () => {
  const carimbo = new Date("2026-09-25T12:00:00.000Z");

  it("conta relida com id DIFERENTE do pedido ⇒ ContaDivergenteError e NADA escrito", async () => {
    await expect(escritor.aplicar("t1", "acct_1", contaStripe("acct_outra"), carimbo)).rejects.toBeInstanceOf(
      ContaDivergenteError
    );
    expect(contaRecebimento.updateMany).not.toHaveBeenCalled();
  });

  it("where: tenant + conta PASSADA + não desconectada + carimbo nulo ou mais velho", async () => {
    await escritor.aplicar("t1", "acct_1", contaStripe(), carimbo);
    // A 1ª escrita é o carimbo de cobrança (core/0041); a da leitura é a 2ª.
    expect(contaRecebimento.updateMany.mock.calls[1]![0].where).toEqual({
      tenantId: "t1",
      stripeContaId: "acct_1",
      desconectadaEm: null,
      OR: [{ carimboStripeEm: null }, { carimboStripeEm: { lte: carimbo } }]
    });
  });

  it("grava a tradução, o carimbo, o sincronizadoEm e LIMPA a marca de sem acesso (reversível)", async () => {
    await escritor.aplicar("t1", "acct_1", contaStripe(), carimbo);
    const dados = contaRecebimento.updateMany.mock.calls[1]![0].data;
    expect(dados).toMatchObject({
      cadastroEnviado: true,
      cobrancasHabilitadas: true,
      repassesHabilitados: false,
      carimboStripeEm: carimbo,
      semAcessoDesde: null
    });
    expect(dados.sincronizadoEm).toBeInstanceOf(Date);
  });

  it("count 0 (linha mudou) volta ao chamador sem lançar", async () => {
    contaRecebimento.updateMany.mockResolvedValue({ count: 0 });
    await expect(escritor.aplicar("t1", "acct_1", contaStripe(), carimbo)).resolves.toBe(0);
  });
});

describe("desconectar × marcarSemAcesso", () => {
  it("desconectar é o ÚNICO que grava desconectadaEm (terminal)", async () => {
    const evento = new Date("2026-11-13T10:00:00.000Z");
    await escritor.desconectar("t1", "acct_1", evento);
    expect(whereDa()).toEqual({
      tenantId: "t1",
      stripeContaId: "acct_1",
      desconectadaEm: null,
      // core/0041 (C12c): o evento de uma conexão ANTERIOR ao vínculo atual não derruba a atual.
      OR: [{ vinculadaEm: null }, { vinculadaEm: { lte: evento } }]
    });
    expect(dataDa()).toEqual({ desconectadaEm: expect.any(Date), cobrancasHabilitadas: false });
  });

  it("marcarSemAcesso só grava semAcessoDesde — nada mais muda (reversível)", async () => {
    await escritor.marcarSemAcesso("t1", "acct_1");
    expect(whereDa()).toEqual({
      tenantId: "t1",
      stripeContaId: "acct_1",
      desconectadaEm: null,
      semAcessoDesde: null
    });
    expect(dataDa()).toEqual({ semAcessoDesde: expect.any(Date) });
  });
});

describe("reconectar", () => {
  it("só casa a linha da conta ANTIGA que perdeu o acesso (terminal ou inferido)", async () => {
    await escritor.reconectar("t1", "acct_velha", "acct_nova");
    expect(whereDa()).toEqual({
      tenantId: "t1",
      stripeContaId: "acct_velha",
      OR: [{ desconectadaEm: { not: null } }, { semAcessoDesde: { not: null } }]
    });
  });

  it("troca a conta e zera tudo o que era da antiga", async () => {
    await escritor.reconectar("t1", "acct_velha", "acct_nova");
    expect(dataDa()).toEqual({
      stripeContaId: "acct_nova",
      // core/0041: a conta nova é criada, e o carimbo e o vínculo eram da antiga.
      origem: "criada",
      cobrancasHabilitadasDesde: null,
      vinculadaEm: null,
      cadastroEnviado: false,
      cobrancasHabilitadas: false,
      repassesHabilitados: false,
      pixAtivo: false,
      recusada: false,
      pendenciasAbertas: 0,
      prazoPendencias: null,
      desconectadaEm: null,
      semAcessoDesde: null,
      carimboStripeEm: null,
      sincronizadoEm: null,
      verificadoEm: null
    });
  });

  it("devolve o count (0 = outra requisição já trocou)", async () => {
    contaRecebimento.updateMany.mockResolvedValue({ count: 0 });
    await expect(escritor.reconectar("t1", "a", "b")).resolves.toBe(0);
  });
});

describe("cooldown", () => {
  it("reivindicarVerificacao: where com tenant, viva e carimbo nulo ou vencido", async () => {
    const limite = new Date("2026-09-25T11:59:00.000Z");
    await escritor.reivindicarVerificacao("t1", limite);
    expect(whereDa()).toEqual({
      tenantId: "t1",
      desconectadaEm: null,
      OR: [{ verificadoEm: null }, { verificadoEm: { lt: limite } }]
    });
  });

  it("reivindicarVerificacao: count 1 ⇒ ganhou; count 0 ⇒ perdeu", async () => {
    await expect(escritor.reivindicarVerificacao("t1", new Date())).resolves.toBe(true);
    contaRecebimento.updateMany.mockResolvedValue({ count: 0 });
    await expect(escritor.reivindicarVerificacao("t1", new Date())).resolves.toBe(false);
  });

  it("liberarVerificacao zera o carimbo SÓ do tenant", async () => {
    await escritor.liberarVerificacao("t1");
    expect(contaRecebimento.updateMany).toHaveBeenCalledWith({
      where: { tenantId: "t1" },
      data: { verificadoEm: null }
    });
  });
});

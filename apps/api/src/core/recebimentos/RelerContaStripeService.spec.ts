import "reflect-metadata";
import { describe, it, expect, beforeEach, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";

/**
 * A releitura da conta (core/0020, plan T4) — os dois modos:
 *
 * - DIRETO (`RelerContaStripeService`): sem cooldown, erro de rede PROPAGA, e o ramo da perda de
 *   acesso com as três defesas da revisão 3;
 * - OPORTUNISTA (`ObterContaRecebimentoService`, o GET): guardas, cooldown, reivindicação e
 *   fail-open total.
 */
const { stripeMock } = vi.hoisted(() => {
  process.env.STRIPE_SECRET_KEY = "sk_test_0020_reler";
  return {
    stripeMock: {
      accounts: { retrieve: vi.fn(), list: vi.fn() }
    }
  };
});

vi.mock("../../shared/infra/stripe/StripeClient", async (original) => {
  const real = await original<typeof import("../../shared/infra/stripe/StripeClient")>();
  return { ...real, obterStripe: () => stripeMock };
});

import { env } from "../../env";
import { EscritorContaRecebimento } from "./services/EscritorContaRecebimento";
import { RelerContaStripeService } from "./services/RelerContaStripeService";
import {
  COOLDOWN_ATIVA_OU_SEM_ACESSO_MS,
  COOLDOWN_FORA_DE_ATIVA_MS,
  ObterContaRecebimentoService
} from "./services/ObterContaRecebimentoService";

const escritor = {
  aplicar: vi.fn(),
  marcarSemAcesso: vi.fn(),
  reivindicarVerificacao: vi.fn()
};
const reler = new RelerContaStripeService(escritor as unknown as EscritorContaRecebimento);

const prisma = { contaRecebimento: { findUnique: vi.fn() } };

/** `lastResponse.headers.date` é o carimbo de ordem (0013). */
const DATA_STRIPE = "Fri, 25 Sep 2026 12:00:00 GMT";
function contaLida(id = "acct_1") {
  return { id, charges_enabled: true, lastResponse: { headers: { date: DATA_STRIPE } } };
}

const acessoRevogado = () => Object.assign(new Error("revogado"), { code: "account_invalid" });

beforeEach(() => {
  vi.clearAllMocks();
  env.STRIPE_SECRET_KEY = "sk_test_0020_reler";
  stripeMock.accounts.retrieve.mockResolvedValue(contaLida());
  stripeMock.accounts.list.mockResolvedValue({ data: [] });
  escritor.aplicar.mockResolvedValue(1);
  escritor.marcarSemAcesso.mockResolvedValue(1);
  escritor.reivindicarVerificacao.mockResolvedValue(true);
});

describe("modo DIRETO — RelerContaStripeService", () => {
  it("relê a conta PASSADA, com o teto recebido e SEM retentativa", async () => {
    await reler.execute({ tenantId: "t1", stripeContaId: "acct_1", timeoutMs: 4000 });
    expect(stripeMock.accounts.retrieve).toHaveBeenCalledWith("acct_1", {}, { timeout: 4000, maxNetworkRetries: 0 });
  });

  it("aplica com o acct passado e o carimbo do header `date` do Stripe", async () => {
    const d = await reler.execute({ tenantId: "t1", stripeContaId: "acct_1", timeoutMs: 3000 });
    expect(d).toBe("aplicado");
    expect(escritor.aplicar).toHaveBeenCalledWith("t1", "acct_1", expect.objectContaining({ id: "acct_1" }), new Date(DATA_STRIPE));
  });

  it("erro de rede PROPAGA (o webhook precisa dele para devolver a reivindicação)", async () => {
    stripeMock.accounts.retrieve.mockRejectedValue(Object.assign(new Error("timeout"), { type: "StripeConnectionError" }));
    await expect(reler.execute({ tenantId: "t1", stripeContaId: "acct_1", timeoutMs: 3000 })).rejects.toThrow("timeout");
    expect(escritor.marcarSemAcesso).not.toHaveBeenCalled();
  });

  describe("ramo da perda de acesso (B1, revisão 3)", () => {
    it("`account_invalid` + accounts.list responde ⇒ marcarSemAcesso (NUNCA desconectar)", async () => {
      stripeMock.accounts.retrieve.mockRejectedValue(acessoRevogado());
      const d = await reler.execute({ tenantId: "t1", stripeContaId: "acct_1", timeoutMs: 3000 });

      expect(d).toBe("sem_acesso_confirmado");
      expect(stripeMock.accounts.list).toHaveBeenCalledWith({ limit: 1 }, { timeout: 3000, maxNetworkRetries: 0 });
      expect(escritor.marcarSemAcesso).toHaveBeenCalledWith("t1", "acct_1");
      expect(escritor.aplicar).not.toHaveBeenCalled();
    });

    it("`account_invalid` + accounts.list FALHA (chave restrita sem Connect) ⇒ NADA marcado", async () => {
      stripeMock.accounts.retrieve.mockRejectedValue(acessoRevogado());
      stripeMock.accounts.list.mockRejectedValue(Object.assign(new Error("sem permissão"), { type: "StripePermissionError" }));

      const d = await reler.execute({ tenantId: "t1", stripeContaId: "acct_1", timeoutMs: 3000 });

      expect(d).toBe("sem_acesso_nao_confirmado");
      expect(escritor.marcarSemAcesso).not.toHaveBeenCalled();
    });

    it("erro de permissão SEM `account_invalid` ⇒ sobe como erro comum, sem confirmar nem marcar", async () => {
      stripeMock.accounts.retrieve.mockRejectedValue(
        Object.assign(new Error("chave restrita"), { type: "StripePermissionError", code: "secret_key_required" })
      );
      await expect(reler.execute({ tenantId: "t1", stripeContaId: "acct_1", timeoutMs: 3000 })).rejects.toThrow();
      expect(stripeMock.accounts.list).not.toHaveBeenCalled();
      expect(escritor.marcarSemAcesso).not.toHaveBeenCalled();
    });
  });
});

describe("modo OPORTUNISTA — ObterContaRecebimentoService (GET)", () => {
  const relerSpy = { execute: vi.fn() };
  const obter = new ObterContaRecebimentoService(
    prisma as unknown as PrismaClient,
    escritor as unknown as EscritorContaRecebimento,
    relerSpy as unknown as RelerContaStripeService,
    { houveCobranca: vi.fn().mockResolvedValue(false) }
  );

  function linha(over: Record<string, unknown> = {}) {
    return {
      tenantId: "t1",
      stripeContaId: "acct_1",
      cadastroEnviado: true,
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
      verificadoEm: null,
      criadoEm: new Date(),
      atualizadoEm: new Date(),
      ...over
    };
  }

  beforeEach(() => {
    relerSpy.execute.mockResolvedValue("aplicado");
    prisma.contaRecebimento.findUnique.mockResolvedValue(linha());
  });

  it("lê pela PK do tenant da sessão", async () => {
    await obter.execute({ tenantId: "t1", dono: true });
    expect(prisma.contaRecebimento.findUnique).toHaveBeenCalledWith({ where: { tenantId: "t1" } });
  });

  it("sem cobrança configurada ⇒ nenhuma chamada, responde o banco", async () => {
    env.STRIPE_SECRET_KEY = undefined;
    const res = await obter.execute({ tenantId: "t1", dono: true });
    expect(relerSpy.execute).not.toHaveBeenCalled();
    expect(res.estado).toBe("em_analise");
  });

  it("sem linha ⇒ nenhuma chamada, `nao_conectada`", async () => {
    prisma.contaRecebimento.findUnique.mockResolvedValue(null);
    const res = await obter.execute({ tenantId: "t1", dono: true });
    expect(relerSpy.execute).not.toHaveBeenCalled();
    expect(res).toEqual({
      estado: "nao_conectada",
      podeCobrar: false,
      detalhes: null,
      origem: null,
      podeVincular: false
    });
  });

  it("desconectada (terminal) ⇒ nenhuma chamada", async () => {
    prisma.contaRecebimento.findUnique.mockResolvedValue(linha({ desconectadaEm: new Date() }));
    const res = await obter.execute({ tenantId: "t1", dono: true });
    expect(relerSpy.execute).not.toHaveBeenCalled();
    expect(res.estado).toBe("desconectada");
  });

  it("sem acesso INFERIDO continua sendo relida (é assim que a marca se desfaz)", async () => {
    prisma.contaRecebimento.findUnique.mockResolvedValue(linha({ semAcessoDesde: new Date(Date.now() - 3600_000) }));
    await obter.execute({ tenantId: "t1", dono: true });
    expect(relerSpy.execute).toHaveBeenCalledWith({ tenantId: "t1", stripeContaId: "acct_1", timeoutMs: 3000 });
  });

  it("dentro do cooldown de 60 s (fora de ativa) ⇒ nenhuma chamada", async () => {
    prisma.contaRecebimento.findUnique.mockResolvedValue(linha({ verificadoEm: new Date(Date.now() - 30_000) }));
    await obter.execute({ tenantId: "t1", dono: true });
    expect(relerSpy.execute).not.toHaveBeenCalled();
  });

  it("fora de ativa, verificada há 2 min ⇒ relê; o limite passado é de 60 s", async () => {
    prisma.contaRecebimento.findUnique.mockResolvedValue(linha({ verificadoEm: new Date(Date.now() - 120_000) }));
    const antes = Date.now();
    await obter.execute({ tenantId: "t1", dono: true });

    expect(relerSpy.execute).toHaveBeenCalled();
    const limite: Date = escritor.reivindicarVerificacao.mock.calls[0]![1];
    expect(antes - limite.getTime()).toBeGreaterThanOrEqual(COOLDOWN_FORA_DE_ATIVA_MS - 50);
    expect(antes - limite.getTime()).toBeLessThan(COOLDOWN_FORA_DE_ATIVA_MS + 1000);
  });

  it("ativa, verificada há 2 min ⇒ NÃO relê (cooldown de 15 min)", async () => {
    prisma.contaRecebimento.findUnique.mockResolvedValue(
      linha({ cobrancasHabilitadas: true, verificadoEm: new Date(Date.now() - 120_000) })
    );
    await obter.execute({ tenantId: "t1", dono: true });
    expect(relerSpy.execute).not.toHaveBeenCalled();
  });

  it("ativa, verificada há 16 min ⇒ relê, com limite de 15 min", async () => {
    prisma.contaRecebimento.findUnique.mockResolvedValue(
      linha({ cobrancasHabilitadas: true, verificadoEm: new Date(Date.now() - 16 * 60_000) })
    );
    const antes = Date.now();
    await obter.execute({ tenantId: "t1", dono: true });
    const limite: Date = escritor.reivindicarVerificacao.mock.calls[0]![1];
    expect(antes - limite.getTime()).toBeGreaterThanOrEqual(COOLDOWN_ATIVA_OU_SEM_ACESSO_MS - 50);
    expect(relerSpy.execute).toHaveBeenCalled();
  });

  it("perdeu a reivindicação (outra aba ganhou) ⇒ nenhuma chamada", async () => {
    escritor.reivindicarVerificacao.mockResolvedValue(false);
    await obter.execute({ tenantId: "t1", dono: true });
    expect(relerSpy.execute).not.toHaveBeenCalled();
  });

  it.each([
    ["rede", Object.assign(new Error("x"), { type: "StripeConnectionError" })],
    ["conta divergente", Object.assign(new Error("x"), { name: "ContaDivergenteError" })],
    ["503", Object.assign(new Error("x"), { statusCode: 503, code: "COBRANCA_INDISPONIVEL" })]
  ])("fail-open: erro de %s ⇒ responde o último estado, sem lançar", async (_n, erro) => {
    relerSpy.execute.mockRejectedValue(erro);
    const aviso = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    const res = await obter.execute({ tenantId: "t1", dono: true });

    expect(res.estado).toBe("em_analise");
    // Log sem payload: nunca o objeto do Stripe.
    expect(String(aviso.mock.calls[0]![0])).toContain("tenant t1");
    aviso.mockRestore();
  });

  it("fail-open cobre também a leitura da linha (o `try` envolve tudo)", async () => {
    prisma.contaRecebimento.findUnique
      .mockRejectedValueOnce(new Error("banco piscou"))
      .mockResolvedValueOnce(linha());
    const aviso = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    await expect(obter.execute({ tenantId: "t1", dono: true })).resolves.toMatchObject({ estado: "em_analise" });
    aviso.mockRestore();
  });

  it("projeção: `detalhes` só para o dono; nenhum acct_ na resposta", async () => {
    const dono = await obter.execute({ tenantId: "t1", dono: true });
    const operador = await obter.execute({ tenantId: "t1", dono: false });

    expect(dono.detalhes).not.toBeNull();
    expect(operador.detalhes).toBeNull();
    expect(JSON.stringify(dono)).not.toContain("acct_");
  });
});

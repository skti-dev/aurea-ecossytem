import "reflect-metadata";
import { describe, it, expect, beforeEach, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";

const { stripeMock } = vi.hoisted(() => {
  process.env.STRIPE_SECRET_KEY = "sk_test_x";
  return {
    stripeMock: {
      refunds: { retrieve: vi.fn(), list: vi.fn(), create: vi.fn() }
    }
  };
});

vi.mock("../../../../shared/infra/stripe/StripeClient", async (orig) => ({
  ...(await orig<typeof import("../../../../shared/infra/stripe/StripeClient")>()),
  obterStripe: () => stripeMock
}));

import type { EscritorPagamentoReserva } from "./EscritorPagamentoReserva";
import { ReembolsarSessaoService } from "./ReembolsarSessaoService";

/** O reembolso integral de uma sessão (agendamento/0029, plan T12; tasks A14). */

const T = "tenant-1";
const AGORA = new Date("2026-09-25T12:00:00Z");
const HORA = 60 * 60 * 1000;
const DIA = 24 * HORA;

let sessao: Record<string, unknown> | null;
const prisma = { sessaoPagamento: { findFirst: vi.fn() }, contestacaoPagamento: { count: vi.fn() } };
const escritor = {
  falharReembolso: vi.fn(),
  concluirReembolso: vi.fn(),
  pedirDevolucaoTarifa: vi.fn(),
  registrarReembolso: vi.fn(),
  adiarReembolso: vi.fn(),
  reembolsoExterno: vi.fn()
};
const relerConta = { execute: vi.fn() };
const servico = new ReembolsarSessaoService(
  prisma as unknown as PrismaClient,
  escritor as unknown as EscritorPagamentoReserva,
  { agora: () => AGORA },
  relerConta as never
);

const exec = () => servico.execute({ tenantId: T, sessaoId: "s1", timeoutMs: 5000 });
const opcoes = { stripeAccount: "acct_snapshot", timeout: 5000, maxNetworkRetries: 0 };
const refund = (extra: Record<string, unknown> = {}) => ({ id: "re_1", status: "succeeded", amount: 10561, ...extra });
const erroStripe = (extra: Record<string, unknown>) => Object.assign(new Error("stripe"), extra);

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  sessao = {
    id: "s1",
    tenantId: T,
    status: "reembolso_pendente",
    paymentIntentId: "pi_1",
    reembolsoId: null,
    reembolsoTentativas: 0,
    stripeContaId: "acct_snapshot",
    totalCentavos: 10561,
    pagaEm: new Date(AGORA.getTime() - DIA),
    reembolsoSolicitadoEm: AGORA,
    criadoEm: new Date(AGORA.getTime() - 2 * DIA),
    proximaTentativaEm: null,
    // 0030: integral (motivos da 0029) e com o 1% (G1).
    reembolsoValorCentavos: null,
    reembolsoDevolveTarifa: true
  };
  prisma.sessaoPagamento.findFirst.mockImplementation(async () => (sessao ? { ...sessao } : null));
  prisma.contestacaoPagamento.count.mockResolvedValue(0);
  for (const fn of Object.values(escritor)) fn.mockResolvedValue(1);
  stripeMock.refunds.list.mockResolvedValue({ data: [] });
  stripeMock.refunds.create.mockResolvedValue(refund());
  stripeMock.refunds.retrieve.mockResolvedValue(refund());
});

describe("leitura e guardas", () => {
  it("lê a sessão por { id, tenantId, reembolso_pendente }", async () => {
    await exec();
    expect(prisma.sessaoPagamento.findFirst).toHaveBeenCalledWith({
      where: { id: "s1", tenantId: T, status: "reembolso_pendente" }
    });
  });

  it("sem sessão ⇒ nada", async () => {
    sessao = null;
    expect(await exec()).toBe("nada");
    expect(stripeMock.refunds.create).not.toHaveBeenCalled();
  });

  it("próxima tentativa no futuro ⇒ nada", async () => {
    sessao!.proximaTentativaEm = new Date(AGORA.getTime() + 1000);
    expect(await exec()).toBe("nada");
    expect(stripeMock.refunds.list).not.toHaveBeenCalled();
  });

  it("sem PaymentIntent ⇒ falha recusado_pelo_stripe, sem Stripe", async () => {
    sessao!.paymentIntentId = null;
    expect(await exec()).toBe("falhou");
    expect(escritor.falharReembolso).toHaveBeenCalledWith(T, "s1", "recusado_pelo_stripe");
    expect(stripeMock.refunds.list).not.toHaveBeenCalled();
  });
});

describe("0030 — reembolso parcial do cliente", () => {
  beforeEach(() => {
    sessao!.reembolsoValorCentavos = 10000;
    sessao!.reembolsoDevolveTarifa = false;
  });

  it("pede SÓ o preço e NÃO devolve o 1% (Q1)", async () => {
    stripeMock.refunds.create.mockResolvedValue(refund({ amount: 10000 }));
    await exec();
    const [params] = stripeMock.refunds.create.mock.calls[0]!;
    expect(params).toEqual({
      payment_intent: "pi_1",
      amount: 10000,
      refund_application_fee: false,
      reason: "requested_by_customer"
    });
  });

  it("adota um reembolso existente que cubra o PREÇO (não exige o total)", async () => {
    stripeMock.refunds.list.mockResolvedValue({ data: [refund({ amount: 10000 })] });
    expect(await exec()).toBe("reembolsada");
    expect(stripeMock.refunds.create).not.toHaveBeenCalled();
  });

  it("0050: a cortesia segue o mesmo caminho — `amount` = o valor escolhido, sem o 1%, depois conclui sem pedir a tarifa", async () => {
    sessao!.motivoReembolso = "cortesia";
    sessao!.reembolsoValorCentavos = 3500;
    stripeMock.refunds.create.mockResolvedValue(refund({ amount: 3500 }));
    expect(await exec()).toBe("reembolsada");
    const [params] = stripeMock.refunds.create.mock.calls[0]!;
    expect(params).toEqual({
      payment_intent: "pi_1",
      amount: 3500,
      refund_application_fee: false,
      reason: "requested_by_customer"
    });
  });

  it("o integral da 0029 continua sem `amount` (nunca `amount: null`)", async () => {
    sessao!.reembolsoValorCentavos = null;
    sessao!.reembolsoDevolveTarifa = true;
    await exec();
    const [params] = stripeMock.refunds.create.mock.calls[0]!;
    expect(params).not.toHaveProperty("amount");
  });
});

describe("0030 — contestação (guard 1, B1 do Stripe)", () => {
  it("contestação aberta/perdida no banco ⇒ falhou(contestada) com ZERO chamadas ao Stripe — também no G1", async () => {
    prisma.contestacaoPagamento.count.mockResolvedValue(1);
    expect(await exec()).toBe("falhou");
    expect(escritor.falharReembolso).toHaveBeenCalledWith(T, "s1", "contestada");
    expect(stripeMock.refunds.list).not.toHaveBeenCalled();
    expect(stripeMock.refunds.create).not.toHaveBeenCalled();
    expect(prisma.contestacaoPagamento.count).toHaveBeenCalledWith({
      where: { tenantId: T, sessaoId: "s1", situacao: { in: ["aberta", "perdida"] } }
    });
  });

  it("no PARCIAL a consulta também bloqueia (rodada 2 do guard)", async () => {
    sessao!.reembolsoValorCentavos = 10000;
    prisma.contestacaoPagamento.count.mockResolvedValue(1);
    await exec();
    expect(prisma.contestacaoPagamento.count).toHaveBeenCalledWith({
      where: { tenantId: T, sessaoId: "s1", situacao: { in: ["consulta", "aberta", "perdida"] } }
    });
    expect(stripeMock.refunds.create).not.toHaveBeenCalled();
  });

  it("com um reembolso JÁ criado, só relê (não descarta o que está em curso)", async () => {
    sessao!.reembolsoId = "re_1";
    prisma.contestacaoPagamento.count.mockResolvedValue(1);
    expect(await exec()).toBe("reembolsada");
    expect(prisma.contestacaoPagamento.count).not.toHaveBeenCalled();
    expect(stripeMock.refunds.retrieve).toHaveBeenCalled();
    expect(stripeMock.refunds.create).not.toHaveBeenCalled();
  });

  it.each(["charge_disputed", "refund_disputed_payment"])(
    "%s como invalid_request_error ⇒ falhou(contestada), sem as 24 retentativas",
    async (code) => {
      stripeMock.refunds.create.mockRejectedValue(
        erroStripe({ code, rawType: "invalid_request_error", type: "StripeInvalidRequestError" })
      );
      expect(await exec()).toBe("falhou");
      expect(escritor.falharReembolso).toHaveBeenCalledWith(T, "s1", "contestada");
      expect(escritor.adiarReembolso).not.toHaveBeenCalled();
    }
  );

  it("saldo como invalid_request_error (Pix) ⇒ ADIA, não cai no ramo genérico (defeito herdado da 0029)", async () => {
    stripeMock.refunds.create.mockRejectedValue(
      erroStripe({ code: "balance_insufficient", rawType: "invalid_request_error", type: "StripeInvalidRequestError" })
    );
    expect(await exec()).toBe("adiada");
    expect(escritor.adiarReembolso).toHaveBeenCalledWith(
      T,
      "s1",
      expect.objectContaining({ falha: "saldo", zerarReembolsoId: true })
    );
  });

  it("reembolso relido failed por charge_for_pending_refund_disputed ⇒ falhou(contestada)", async () => {
    stripeMock.refunds.create.mockResolvedValue(
      refund({ status: "failed", failure_reason: "charge_for_pending_refund_disputed" })
    );
    expect(await exec()).toBe("falhou");
    expect(escritor.falharReembolso).toHaveBeenCalledWith(T, "s1", "contestada");
  });
});

describe("criação", () => {
  it("INTEGRAL (sem amount), refund_application_fee true, chave com a tentativa, acct_ do snapshot", async () => {
    await exec();
    expect(stripeMock.refunds.create).toHaveBeenCalledTimes(1);
    const [params, opts] = stripeMock.refunds.create.mock.calls[0]!;
    expect(params).toEqual({ payment_intent: "pi_1", refund_application_fee: true, reason: "requested_by_customer" });
    expect(params).not.toHaveProperty("amount");
    expect(opts).toEqual({ ...opcoes, idempotencyKey: "aurea-reembolso:s1:0" });
  });

  it("a tentativa entra na chave (a 2ª depois de um failed usa chave NOVA)", async () => {
    sessao!.reembolsoTentativas = 3;
    await exec();
    expect(stripeMock.refunds.create.mock.calls[0]![1]).toMatchObject({ idempotencyKey: "aurea-reembolso:s1:3" });
  });

  it("LISTA antes de criar (PI, limit 10, na conta do snapshot)", async () => {
    await exec();
    expect(stripeMock.refunds.list).toHaveBeenCalledWith({ payment_intent: "pi_1", limit: 10 }, opcoes);
    expect(stripeMock.refunds.list.mock.invocationCallOrder[0]!).toBeLessThan(
      stripeMock.refunds.create.mock.invocationCallOrder[0]!
    );
  });

  it("adota um reembolso existente do total, sem criar", async () => {
    stripeMock.refunds.list.mockResolvedValue({ data: [refund({ id: "re_antigo" })] });
    expect(await exec()).toBe("reembolsada");
    expect(stripeMock.refunds.create).not.toHaveBeenCalled();
    expect(escritor.concluirReembolso).toHaveBeenCalledWith(T, "s1", { reembolsoId: "re_antigo", externo: false, agora: AGORA });
  });

  it("não adota reembolso parcial nem falho: cria", async () => {
    stripeMock.refunds.list.mockResolvedValue({
      data: [refund({ id: "re_p", amount: 5000 }), refund({ id: "re_f", status: "failed", amount: 10561 })]
    });
    await exec();
    expect(stripeMock.refunds.create).toHaveBeenCalledTimes(1);
  });

  it("ramo do cache: erro idempotent-replayed ⇒ UMA nova tentativa com chave nova", async () => {
    stripeMock.refunds.create
      .mockRejectedValueOnce(erroStripe({ headers: { "idempotent-replayed": "true" } }))
      .mockResolvedValueOnce(refund());
    expect(await exec()).toBe("reembolsada");
    expect(stripeMock.refunds.create).toHaveBeenCalledTimes(2);
    const chave2 = (stripeMock.refunds.create.mock.calls[1]![1] as { idempotencyKey: string }).idempotencyKey;
    expect(chave2).toMatch(/^aurea-reembolso:s1:0:r\d+$/);
  });

  it("com reembolsoId gravado ⇒ retrieve, sem listar nem criar", async () => {
    sessao!.reembolsoId = "re_9";
    stripeMock.refunds.retrieve.mockResolvedValue(refund({ id: "re_9" }));
    await exec();
    expect(stripeMock.refunds.retrieve).toHaveBeenCalledWith("re_9", {}, opcoes);
    expect(stripeMock.refunds.list).not.toHaveBeenCalled();
    expect(stripeMock.refunds.create).not.toHaveBeenCalled();
  });
});

describe("desfechos", () => {
  it("succeeded ⇒ concluirReembolso + pedirDevolucaoTarifa", async () => {
    expect(await exec()).toBe("reembolsada");
    expect(escritor.concluirReembolso).toHaveBeenCalledWith(T, "s1", { reembolsoId: "re_1", externo: false, agora: AGORA });
    expect(escritor.pedirDevolucaoTarifa).toHaveBeenCalledWith(T, "s1");
  });

  it.each(["pending", "requires_action"])("%s ⇒ registrarReembolso para daqui a 30 min", async (status) => {
    stripeMock.refunds.create.mockResolvedValue(refund({ status }));
    expect(await exec()).toBe("pendente");
    expect(escritor.registrarReembolso).toHaveBeenCalledWith(T, "s1", "re_1", new Date(AGORA.getTime() + 30 * 60_000));
    expect(escritor.concluirReembolso).not.toHaveBeenCalled();
  });

  it.each([
    [0, HORA],
    [1, 6 * HORA],
    [2, 24 * HORA],
    [7, 24 * HORA]
  ])("failed por insufficient_funds (tentativa %i) ⇒ adia com espera crescente", async (tentativa, espera) => {
    sessao!.reembolsoTentativas = tentativa;
    stripeMock.refunds.create.mockResolvedValue(refund({ status: "failed", failure_reason: "insufficient_funds" }));
    expect(await exec()).toBe("adiada");
    expect(escritor.adiarReembolso).toHaveBeenCalledWith(T, "s1", {
      proximaTentativaEm: new Date(AGORA.getTime() + espera),
      falha: "saldo",
      zerarReembolsoId: true
    });
    expect(escritor.falharReembolso).not.toHaveBeenCalled();
  });

  it("saldo depois de 85 dias desde o pagamento ⇒ falhou (saldo)", async () => {
    sessao!.pagaEm = new Date(AGORA.getTime() - 86 * DIA);
    stripeMock.refunds.create.mockResolvedValue(refund({ status: "failed", failure_reason: "insufficient_funds" }));
    expect(await exec()).toBe("falhou");
    expect(escritor.falharReembolso).toHaveBeenCalledWith(T, "s1", "saldo");
    expect(escritor.adiarReembolso).not.toHaveBeenCalled();
  });

  it("saldo a 84 dias ainda adia", async () => {
    sessao!.pagaEm = new Date(AGORA.getTime() - 84 * DIA);
    stripeMock.refunds.create.mockResolvedValue(refund({ status: "failed", failure_reason: "insufficient_funds" }));
    expect(await exec()).toBe("adiada");
  });

  it.each(["balance_insufficient", "insufficient_funds"])("erro da API com code %s ⇒ adia por saldo", async (code) => {
    stripeMock.refunds.create.mockRejectedValue(erroStripe({ code }));
    expect(await exec()).toBe("adiada");
    expect(escritor.adiarReembolso).toHaveBeenCalledWith(T, "s1", expect.objectContaining({ falha: "saldo", zerarReembolsoId: true }));
  });

  it("erro de saldo depois de 85 dias ⇒ falhou (saldo)", async () => {
    sessao!.pagaEm = new Date(AGORA.getTime() - 90 * DIA);
    stripeMock.refunds.create.mockRejectedValue(erroStripe({ code: "balance_insufficient" }));
    expect(await exec()).toBe("falhou");
    expect(escritor.falharReembolso).toHaveBeenCalledWith(T, "s1", "saldo");
  });

  it.each(["failed", "canceled"])("%s por outro motivo ⇒ falhou (recusado_pelo_stripe)", async (status) => {
    stripeMock.refunds.create.mockResolvedValue(refund({ status, failure_reason: "expired_or_canceled_card" }));
    expect(await exec()).toBe("falhou");
    expect(escritor.falharReembolso).toHaveBeenCalledWith(T, "s1", "recusado_pelo_stripe");
  });

  it("charge_already_refunded ⇒ lista de novo e ADOTA como externo", async () => {
    stripeMock.refunds.list
      .mockResolvedValueOnce({ data: [] })
      .mockResolvedValueOnce({ data: [refund({ id: "re_loj" })] });
    stripeMock.refunds.create.mockRejectedValue(erroStripe({ code: "charge_already_refunded", rawType: "invalid_request_error" }));
    expect(await exec()).toBe("reembolsada");
    expect(stripeMock.refunds.list).toHaveBeenCalledTimes(2);
    expect(escritor.concluirReembolso).toHaveBeenCalledWith(T, "s1", { reembolsoId: "re_loj", externo: true, agora: AGORA });
  });

  it("charge_already_refunded e NADA na lista ⇒ sem prova: nada é marcado, o 1% não volta, adia", async () => {
    stripeMock.refunds.create.mockRejectedValue(erroStripe({ code: "charge_already_refunded" }));
    expect(await exec()).toBe("adiada");
    expect(escritor.reembolsoExterno).not.toHaveBeenCalled();
    expect(escritor.pedirDevolucaoTarifa).not.toHaveBeenCalled();
    expect(escritor.concluirReembolso).not.toHaveBeenCalled();
  });

  it("charge_already_refunded e a lista TEM o reembolso ⇒ adota como externo e pede o 1%", async () => {
    stripeMock.refunds.list
      .mockResolvedValueOnce({ data: [] })
      .mockResolvedValueOnce({ data: [refund({ id: "re_lojista" })] });
    stripeMock.refunds.create.mockRejectedValue(erroStripe({ code: "charge_already_refunded" }));
    escritor.concluirReembolso.mockResolvedValue(1);
    expect(await exec()).toBe("reembolsada");
    expect(escritor.concluirReembolso).toHaveBeenCalledWith(T, "s1", {
      reembolsoId: "re_lojista",
      externo: true,
      agora: AGORA
    });
    expect(escritor.pedirDevolucaoTarifa).toHaveBeenCalledWith(T, "s1");
  });

  it("404 no retrieve do reembolso registrado ⇒ esquece o id (nova chave depois), sem marcar nada", async () => {
    sessao = { ...sessao!, reembolsoId: "re_sumiu" };
    stripeMock.refunds.retrieve.mockRejectedValue(
      erroStripe({ code: "resource_missing", rawType: "invalid_request_error" })
    );
    expect(await exec()).toBe("adiada");
    expect(escritor.adiarReembolso).toHaveBeenCalledWith(T, "s1", {
      proximaTentativaEm: AGORA,
      falha: null,
      zerarReembolsoId: true
    });
    expect(escritor.reembolsoExterno).not.toHaveBeenCalled();
    expect(escritor.pedirDevolucaoTarifa).not.toHaveBeenCalled();
  });

  it("concluir que não casa (count 0) não pede o 1%", async () => {
    escritor.concluirReembolso.mockResolvedValue(0);
    expect(await exec()).toBe("reembolsada");
    expect(escritor.pedirDevolucaoTarifa).not.toHaveBeenCalled();
  });

  it("charge_already_refunded e a 2ª lista falha ⇒ falha genérica (adia)", async () => {
    stripeMock.refunds.list.mockResolvedValueOnce({ data: [] }).mockRejectedValueOnce(new Error("rede"));
    stripeMock.refunds.create.mockRejectedValue(erroStripe({ code: "charge_already_refunded" }));
    expect(await exec()).toBe("adiada");
    expect(escritor.adiarReembolso).toHaveBeenCalledWith(T, "s1", expect.objectContaining({ falha: null, zerarReembolsoId: false }));
  });

  it("account_invalid ⇒ releitura da 0020 (best-effort) e falhou (conta_inacessivel)", async () => {
    stripeMock.refunds.create.mockRejectedValue(erroStripe({ code: "account_invalid" }));
    relerConta.execute.mockRejectedValueOnce(new Error("rede"));
    expect(await exec()).toBe("falhou");
    expect(relerConta.execute).toHaveBeenCalledWith({ tenantId: T, stripeContaId: "acct_snapshot", timeoutMs: 5000 });
    expect(escritor.falharReembolso).toHaveBeenCalledWith(T, "s1", "conta_inacessivel");
  });

  it("erro genérico ⇒ adia 5 min, incrementando a tentativa, sem zerar o reembolsoId", async () => {
    stripeMock.refunds.create.mockRejectedValue(new Error("timeout"));
    expect(await exec()).toBe("adiada");
    expect(escritor.adiarReembolso).toHaveBeenCalledWith(T, "s1", {
      proximaTentativaEm: new Date(AGORA.getTime() + 5 * 60_000),
      falha: null,
      zerarReembolsoId: false
    });
  });

  it("erro genérico na 24ª ⇒ falhou (sem_resposta)", async () => {
    sessao!.reembolsoTentativas = 23;
    stripeMock.refunds.create.mockRejectedValue(new Error("timeout"));
    expect(await exec()).toBe("falhou");
    expect(escritor.falharReembolso).toHaveBeenCalledWith(T, "s1", "sem_resposta");
    expect(escritor.adiarReembolso).not.toHaveBeenCalled();
  });

  it("erro genérico na 23ª ainda adia", async () => {
    sessao!.reembolsoTentativas = 22;
    stripeMock.refunds.create.mockRejectedValue(new Error("timeout"));
    expect(await exec()).toBe("adiada");
  });
});

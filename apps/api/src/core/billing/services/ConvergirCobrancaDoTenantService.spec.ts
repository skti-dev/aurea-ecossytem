import "reflect-metadata";
import { describe, it, expect, beforeEach, vi } from "vitest";

/**
 * core/0035 — a convergência da pausa da cobrança com o `Tenant.status`.
 *
 * Envs IÇADAS, como em `RessincronizarAssinaturaService.spec.ts`: `env.ts` valida no import.
 */
const { prismaMock, retrieveMock, updateMock } = vi.hoisted(() => {
  process.env.STRIPE_SECRET_KEY = "sk_test_0035";

  return {
    prismaMock: {
      tenant: { findUnique: vi.fn() },
      subscription: { findUnique: vi.fn(), update: vi.fn() },
      planoCatalog: { findUnique: vi.fn(), findMany: vi.fn() }
    },
    retrieveMock: vi.fn(),
    updateMock: vi.fn()
  };
});

vi.mock("../../../shared/infra/prisma/client", () => ({ prisma: prismaMock }));

import { container } from "../../../container";
import { obterStripe } from "../../../shared/infra/stripe/StripeClient";
import { ConvergirCobrancaDoTenantService } from "./ConvergirCobrancaDoTenantService";
import { limparCachePrecos } from "../../subscriptions/services/PlanosService";

container.registerInstance("PrismaClient", prismaMock);

const TENANT = "t1";
const CUSTOMER = "cus_do_tenant";
const AGORA_S = Math.floor(Date.now() / 1000);

function servico() {
  return container.resolve(ConvergirCobrancaDoTenantService);
}

function assinaturaStripe(over: Record<string, unknown> = {}) {
  return {
    id: "sub_teste",
    customer: CUSTOMER,
    status: "active",
    cancel_at_period_end: false,
    pause_collection: null,
    latest_invoice: { id: "in_1", status: "paid" },
    metadata: { tenantId: TENANT, moduleKey: "agendamento" },
    items: {
      data: [{ current_period_end: AGORA_S + 30 * 86400, price: { id: "price_standard" } }]
    },
    lastResponse: { headers: { date: new Date(AGORA_S * 1000).toUTCString() } },
    ...over
  };
}

function tenant(status: "ativo" | "suspenso", over: Record<string, unknown> = {}) {
  return { status, stripeCustomerId: CUSTOMER, ...over };
}

beforeEach(() => {
  vi.clearAllMocks();
  prismaMock.tenant.findUnique.mockResolvedValue(tenant("suspenso"));
  prismaMock.subscription.findUnique.mockResolvedValue({
    stripeSubscriptionId: "sub_teste",
    sincronizadoEm: null
  });
  prismaMock.subscription.update.mockResolvedValue({});
  prismaMock.planoCatalog.findUnique.mockResolvedValue(null);
  prismaMock.planoCatalog.findMany.mockResolvedValue([]);
  retrieveMock.mockReset();
  updateMock.mockReset();
  retrieveMock.mockResolvedValue(assinaturaStripe());
  updateMock.mockImplementation(async (_id: string, params: Record<string, unknown>) =>
    assinaturaStripe({
      pause_collection: params.pause_collection === "" ? null : params.pause_collection
    })
  );
  vi.spyOn(obterStripe().subscriptions, "retrieve").mockImplementation(retrieveMock);
  vi.spyOn(obterStripe().subscriptions, "update").mockImplementation(updateMock);
  limparCachePrecos();
});

function dadosAplicados() {
  return prismaMock.subscription.update.mock.calls.map((c) => c[0].data);
}

describe("D3 — converge a pausa para o Tenant.status", () => {
  it("suspenso + cobrança viva não pausada ⇒ pausa com `void` e aplica pelo espelho", async () => {
    expect(await servico().execute(TENANT)).toBe("pausada");

    expect(updateMock).toHaveBeenCalledWith(
      "sub_teste",
      { pause_collection: { behavior: "void" } },
      { timeout: 10_000 }
    );
    expect(dadosAplicados()).toContainEqual(expect.objectContaining({ cobrancaPausada: true }));
  });

  it("ativo + pausada, com o ciclo pago ⇒ retoma SEM reiniciar o ciclo", async () => {
    prismaMock.tenant.findUnique.mockResolvedValue(tenant("ativo"));
    retrieveMock.mockResolvedValue(
      assinaturaStripe({ pause_collection: { behavior: "void", resumes_at: null } })
    );

    expect(await servico().execute(TENANT)).toBe("retomada");

    expect(updateMock).toHaveBeenCalledWith("sub_teste", { pause_collection: "" }, { timeout: 10_000 });
    expect(dadosAplicados()).toContainEqual(expect.objectContaining({ cobrancaPausada: false }));
  });

  it("E1 — ativo + pausada com a última fatura ANULADA ⇒ retoma e reinicia o ciclo agora", async () => {
    prismaMock.tenant.findUnique.mockResolvedValue(tenant("ativo"));
    retrieveMock.mockResolvedValue(
      assinaturaStripe({
        pause_collection: { behavior: "void", resumes_at: null },
        latest_invoice: { id: "in_2", status: "void" }
      })
    );

    await servico().execute(TENANT);

    expect(updateMock).toHaveBeenCalledWith(
      "sub_teste",
      { pause_collection: "", billing_cycle_anchor: "now", proration_behavior: "none" },
      { timeout: 10_000 }
    );
  });

  it("E1 — em `trialing` nunca mexe na âncora, mesmo com fatura anulada", async () => {
    prismaMock.tenant.findUnique.mockResolvedValue(tenant("ativo"));
    retrieveMock.mockResolvedValue(
      assinaturaStripe({
        status: "trialing",
        pause_collection: { behavior: "void", resumes_at: null },
        latest_invoice: { id: "in_2", status: "void" }
      })
    );

    await servico().execute(TENANT);

    expect(updateMock).toHaveBeenCalledWith("sub_teste", { pause_collection: "" }, { timeout: 10_000 });
  });

  it("já convergida ⇒ `inalterada`, sem `update` no Stripe, mas o espelho é aplicado", async () => {
    retrieveMock.mockResolvedValue(
      assinaturaStripe({ pause_collection: { behavior: "void", resumes_at: null } })
    );

    expect(await servico().execute(TENANT)).toBe("inalterada");

    expect(updateMock).not.toHaveBeenCalled();
    expect(dadosAplicados()).toContainEqual(expect.objectContaining({ cobrancaPausada: true }));
  });

  it("a leitura pede a última fatura expandida e com prazo curto (C7)", async () => {
    await servico().execute(TENANT);

    expect(retrieveMock).toHaveBeenCalledWith(
      "sub_teste",
      { expand: ["latest_invoice"] },
      { timeout: 10_000 }
    );
  });

  it("a falha do `update` propaga (a alavanca traduz para `pendente`)", async () => {
    updateMock.mockRejectedValue(new Error("stripe fora"));

    await expect(servico().execute(TENANT)).rejects.toThrow("stripe fora");
  });
});

describe("D4 — sem cobrança para pausar", () => {
  it("sem `sub_` na linha ⇒ `sem_cobranca`, sem chamar o Stripe", async () => {
    prismaMock.subscription.findUnique.mockResolvedValue({ stripeSubscriptionId: null });

    expect(await servico().execute(TENANT)).toBe("sem_cobranca");
    expect(retrieveMock).not.toHaveBeenCalled();
  });

  it("tenant sem customer ⇒ `sem_cobranca`, sem chamar o Stripe", async () => {
    prismaMock.tenant.findUnique.mockResolvedValue(tenant("suspenso", { stripeCustomerId: null }));

    expect(await servico().execute(TENANT)).toBe("sem_cobranca");
    expect(retrieveMock).not.toHaveBeenCalled();
  });

  it.each(["canceled", "incomplete", "unpaid", "incomplete_expired"])(
    "status `%s` ⇒ `sem_cobranca`, sem `update`, e o espelho é aplicado (C3)",
    async (status) => {
      retrieveMock.mockResolvedValue(assinaturaStripe({ status }));

      expect(await servico().execute(TENANT)).toBe("sem_cobranca");
      expect(updateMock).not.toHaveBeenCalled();
      expect(prismaMock.subscription.update).toHaveBeenCalled();
    }
  );
});

describe("INVARIANTE 1 — o dono é conferido ANTES de escrever no Stripe", () => {
  it("assinatura de outro customer ⇒ lança e não pausa nada", async () => {
    retrieveMock.mockResolvedValue(assinaturaStripe({ customer: "cus_de_outro" }));

    await expect(servico().execute(TENANT)).rejects.toThrow("customer_divergente");
    expect(updateMock).not.toHaveBeenCalled();
    expect(prismaMock.subscription.update).not.toHaveBeenCalled();
  });

  it("`customer` nulo no objeto ⇒ lança (null === null não aprova)", async () => {
    retrieveMock.mockResolvedValue(assinaturaStripe({ customer: null }));

    await expect(servico().execute(TENANT)).rejects.toThrow("customer_divergente");
    expect(updateMock).not.toHaveBeenCalled();
  });

  it("I4 — `metadata.tenantId` de outro tenant ⇒ lança e não pausa", async () => {
    retrieveMock.mockResolvedValue(
      assinaturaStripe({ metadata: { tenantId: "outro", moduleKey: "agendamento" } })
    );

    await expect(servico().execute(TENANT)).rejects.toThrow("tenant_divergente");
    expect(updateMock).not.toHaveBeenCalled();
  });

  it("lê o tenant e a linha pelo `tenantId` recebido (PK composta)", async () => {
    await servico().execute(TENANT);

    expect(prismaMock.tenant.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: TENANT } })
    );
    expect(prismaMock.subscription.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenantId_moduleKey: { tenantId: TENANT, moduleKey: "agendamento" } }
      })
    );
  });
});

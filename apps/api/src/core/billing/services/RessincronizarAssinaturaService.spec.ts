import "reflect-metadata";
import { describe, it, expect, beforeEach, vi } from "vitest";

/**
 * 0013 — a ressincronização sob demanda.
 *
 * ⚠️ As envs entram num bloco IÇADO, pelo mesmo motivo de `webhook.http.spec.ts`: `env.ts`
 * valida `process.env` no momento em que é importado, e os imports são avaliados antes do corpo
 * do arquivo — atribuir lá embaixo chegaria tarde e a cobrança nasceria "não configurada".
 */
const { prismaMock, retrieveMock, listMock } = vi.hoisted(() => {
  process.env.STRIPE_SECRET_KEY = "sk_test_0013";

  return {
    prismaMock: {
      subscription: { findUnique: vi.fn(), update: vi.fn() },
      planoCatalog: { findUnique: vi.fn(), findMany: vi.fn() }
    },
    retrieveMock: vi.fn(),
    listMock: vi.fn()
  };
});

vi.mock("../../../shared/infra/prisma/client", () => ({ prisma: prismaMock }));

import { container } from "../../../container";
import { obterStripe } from "../../../shared/infra/stripe/StripeClient";
import { RessincronizarAssinaturaService } from "./RessincronizarAssinaturaService";
import { limparCachePrecos } from "../../subscriptions/services/PlanosService";

container.registerInstance("PrismaClient", prismaMock);

const TENANT = "t1";
const MODULO = "agendamento";
const CUSTOMER = "cus_do_tenant";
const AGORA_S = Math.floor(Date.now() / 1000);

function servico() {
  return container.resolve(RessincronizarAssinaturaService);
}

/** O que o Stripe devolveria. `lastResponse` é o que o SDK anexa a toda resposta. */
function assinaturaStripe(over: Record<string, unknown> = {}) {
  return {
    id: "sub_teste",
    customer: CUSTOMER,
    status: "active",
    created: AGORA_S - 86400,
    cancel_at_period_end: false,
    metadata: { tenantId: TENANT, moduleKey: MODULO },
    items: {
      data: [{ current_period_end: AGORA_S + 30 * 86400, price: { id: "price_standard" } }]
    },
    lastResponse: { headers: { date: new Date(AGORA_S * 1000).toUTCString() } },
    ...over
  };
}

/** A nossa linha, como o `findUnique` a devolve (com o tenant embutido). */
function linha(over: Record<string, unknown> = {}) {
  return {
    stripeSubscriptionId: "sub_teste",
    sincronizadoEm: null,
    cobrancaSincronizadaEm: null,
    tenant: { stripeCustomerId: CUSTOMER },
    ...over
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  prismaMock.subscription.findUnique.mockResolvedValue(linha());
  prismaMock.subscription.update.mockResolvedValue({});
  prismaMock.planoCatalog.findUnique.mockResolvedValue({
    moduleKey: MODULO,
    key: "standard",
    stripePriceId: "price_standard"
  });
  prismaMock.planoCatalog.findMany.mockResolvedValue([]);
  retrieveMock.mockReset();
  listMock.mockReset();
  retrieveMock.mockResolvedValue(assinaturaStripe());
  vi.spyOn(obterStripe().subscriptions, "retrieve").mockImplementation(retrieveMock);
  vi.spyOn(obterStripe().subscriptions, "list").mockImplementation(listMock);
  limparCachePrecos();
});

describe("core/0035 — o espelho da pausa da cobrança", () => {
  it("`pause_collection` preenchido ⇒ `cobrancaPausada: true`", async () => {
    retrieveMock.mockResolvedValue(
      assinaturaStripe({ pause_collection: { behavior: "void", resumes_at: null } })
    );

    await servico().execute({ tenantId: TENANT, moduleKey: MODULO });

    expect(prismaMock.subscription.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ cobrancaPausada: true }) })
    );
  });

  it("`pause_collection: null` ⇒ `cobrancaPausada: false`", async () => {
    retrieveMock.mockResolvedValue(assinaturaStripe({ pause_collection: null }));

    await servico().execute({ tenantId: TENANT, moduleKey: MODULO });

    expect(prismaMock.subscription.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ cobrancaPausada: false }) })
    );
  });
});

describe("INVARIANTE 1 — o escopo vale no GATEWAY, não só no Postgres", () => {
  /**
   * O furo que o `invariantes-guard` construiu contra a 1ª versão do plano, e que este teste
   * fecha: `subscriptions.list({ customer: undefined })` **não filtra nada** — devolve até 100
   * assinaturas de todos os tenants da conta. A conferência de dono vinha depois, tarde demais
   * para impedir a leitura.
   *
   * E o estado que dispara isso não é teórico: o `seed.ts` e os alvos do script de
   * desenvolvimento produzem `(status "ativa", stripeCustomerId null)`.
   */
  it("tenant sem `stripeCustomerId`: NÃO chama o Stripe de jeito nenhum", async () => {
    prismaMock.subscription.findUnique.mockResolvedValue(
      linha({ stripeSubscriptionId: null, tenant: { stripeCustomerId: null } })
    );

    const desfecho = await servico().execute({ tenantId: TENANT, moduleKey: MODULO });

    expect(desfecho.resultado).toBe("sem_cobranca");
    expect(listMock).not.toHaveBeenCalled();
    expect(retrieveMock).not.toHaveBeenCalled();
    expect(prismaMock.subscription.update).not.toHaveBeenCalled();
  });

  it("quando lista, lista SEMPRE escopada pelo customer do tenant", async () => {
    prismaMock.subscription.findUnique.mockResolvedValue(
      linha({ stripeSubscriptionId: null })
    );
    listMock.mockResolvedValue({ data: [assinaturaStripe()] });

    await servico().execute({ tenantId: TENANT, moduleKey: MODULO });

    expect(listMock).toHaveBeenCalledWith(
      expect.objectContaining({ customer: CUSTOMER })
    );
  });

  it("assinatura de OUTRO customer: recusa sem escrever (não 'corrige')", async () => {
    retrieveMock.mockResolvedValue(assinaturaStripe({ customer: "cus_de_outro" }));

    const desfecho = await servico().execute({ tenantId: TENANT, moduleKey: MODULO });

    expect(desfecho.resultado).toBe("customer_divergente");
    expect(prismaMock.subscription.update).not.toHaveBeenCalled();
  });

  /**
   * `idDoCustomer` devolve `string | null` e `stripeCustomerId` também. Um `===` simples faria
   * `null === null` passar — a guarda aprovaria justamente o par desconhecido. O passo 0 já
   * torna isso inalcançável hoje; este teste é o que impede a guarda de enfraquecer se o passo
   * 0 um dia mudar de lugar.
   */
  it("customer nulo no objeto do Stripe também recusa", async () => {
    retrieveMock.mockResolvedValue(assinaturaStripe({ customer: null }));

    const desfecho = await servico().execute({ tenantId: TENANT, moduleKey: MODULO });

    expect(desfecho.resultado).toBe("customer_divergente");
    expect(prismaMock.subscription.update).not.toHaveBeenCalled();
  });

  it("escreve pela PK composta, com o tenant de quem chamou", async () => {
    await servico().execute({ tenantId: TENANT, moduleKey: MODULO });

    expect(prismaMock.subscription.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenantId_moduleKey: { tenantId: TENANT, moduleKey: MODULO } }
      })
    );
  });
});

describe("Busca sem o `sub_…` — o caso 'paguei e não fui liberado'", () => {
  beforeEach(() => {
    prismaMock.subscription.findUnique.mockResolvedValue(
      linha({ stripeSubscriptionId: null })
    );
  });

  it("acha pelo customer e aplica", async () => {
    listMock.mockResolvedValue({ data: [assinaturaStripe({ id: "sub_achada" })] });

    const desfecho = await servico().execute({ tenantId: TENANT, moduleKey: MODULO });

    expect(desfecho.resultado).toBe("aplicado");
    expect(prismaMock.subscription.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          stripeSubscriptionId: "sub_achada",
          status: "ativa"
        })
      })
    );
  });

  it("nada que sirva no customer ⇒ `sem_assinatura`, sem escrever", async () => {
    listMock.mockResolvedValue({ data: [assinaturaStripe({ status: "canceled" })] });

    const desfecho = await servico().execute({ tenantId: TENANT, moduleKey: MODULO });

    expect(desfecho.resultado).toBe("sem_assinatura");
    expect(prismaMock.subscription.update).not.toHaveBeenCalled();
  });
});

describe("Carimbo de ordem", () => {
  it("usa o relógio do Stripe (header `date`), não o nosso", async () => {
    const doStripe = AGORA_S - 120;
    retrieveMock.mockResolvedValue(
      assinaturaStripe({
        lastResponse: { headers: { date: new Date(doStripe * 1000).toUTCString() } }
      })
    );

    await servico().execute({ tenantId: TENANT, moduleKey: MODULO });

    expect(prismaMock.subscription.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ sincronizadoEm: new Date(doStripe * 1000) })
      })
    );
  });

  it("verdade mais velha que a já aplicada ⇒ `fora_de_ordem`, sem escrever", async () => {
    prismaMock.subscription.findUnique.mockResolvedValue(
      linha({ sincronizadoEm: new Date((AGORA_S + 600) * 1000) })
    );

    const desfecho = await servico().execute({ tenantId: TENANT, moduleKey: MODULO });

    expect(desfecho.resultado).toBe("fora_de_ordem");
    expect(prismaMock.subscription.update).not.toHaveBeenCalled();
  });
});

/**
 * A trilha da FATURA. É independente da assinatura de propósito (decisão da 0005), e a
 * ressincronização respeita essa independência de um jeito assimétrico — ver o docstring de
 * `conciliarPendencia`.
 */
describe("pagamentoPendente: liga fácil, desliga com cuidado", () => {
  it("`past_due` liga o aviso", async () => {
    retrieveMock.mockResolvedValue(assinaturaStripe({ status: "past_due" }));

    await servico().execute({ tenantId: TENANT, moduleKey: MODULO });

    expect(prismaMock.subscription.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { pagamentoPendente: true } })
    );
  });

  it("`active` com a trilha de fatura VELHA: desliga o aviso", async () => {
    prismaMock.subscription.findUnique.mockResolvedValue(
      linha({ cobrancaSincronizadaEm: new Date(Date.now() - 48 * 3600 * 1000) })
    );

    await servico().execute({ tenantId: TENANT, moduleKey: MODULO });

    expect(prismaMock.subscription.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { pagamentoPendente: false } })
    );
  });

  /**
   * ⚠️ O cenário que o `critique.md` levantou (B5): uma `invoice.payment_failed` de proração
   * nasceu há instantes e ainda está na fila. Apagar o aviso aqui — e, pior, avançar o carimbo
   * da trilha — mataria um aviso VERDADEIRO e o blindaria contra a reentrega.
   */
  it("`active` com a trilha de fatura RECENTE: não mexe no aviso", async () => {
    prismaMock.subscription.findUnique.mockResolvedValue(
      linha({ cobrancaSincronizadaEm: new Date(Date.now() - 30_000) })
    );

    await servico().execute({ tenantId: TENANT, moduleKey: MODULO });

    // Uma escrita só: a da assinatura. A trilha da fatura fica intacta.
    expect(prismaMock.subscription.update).toHaveBeenCalledTimes(1);
    expect(prismaMock.subscription.update).not.toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ pagamentoPendente: false }) })
    );
  });

  /**
   * O que garante que um evento de fatura legítimo chegando DEPOIS ainda aplique: não avançar
   * `cobrancaSincronizadaEm` deixa a guarda de ordem daquela trilha passar.
   */
  it("NUNCA avança `cobrancaSincronizadaEm`", async () => {
    prismaMock.subscription.findUnique.mockResolvedValue(
      linha({ cobrancaSincronizadaEm: new Date(Date.now() - 48 * 3600 * 1000) })
    );

    await servico().execute({ tenantId: TENANT, moduleKey: MODULO });

    for (const [chamada] of prismaMock.subscription.update.mock.calls) {
      expect(chamada.data).not.toHaveProperty("cobrancaSincronizadaEm");
    }
  });

  /**
   * `unpaid` também é inadimplência, mas traduz para `cancelada` — a tela já vai dizer
   * "assinatura encerrada". Somar a faixa "não conseguimos fazer a cobrança" seria um par que o
   * painel nunca foi desenhado para exibir, e que nenhum `invoice.paid` viria limpar.
   */
  it("`unpaid` encerra a assinatura e NÃO acende o aviso de cobrança", async () => {
    prismaMock.subscription.findUnique.mockResolvedValue(
      linha({ cobrancaSincronizadaEm: new Date(Date.now() - 48 * 3600 * 1000) })
    );
    retrieveMock.mockResolvedValue(assinaturaStripe({ status: "unpaid" }));

    await servico().execute({ tenantId: TENANT, moduleKey: MODULO });

    expect(prismaMock.subscription.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: "cancelada" }) })
    );
    expect(prismaMock.subscription.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { pagamentoPendente: false } })
    );
  });
});

describe("Colisão do `stripeSubscriptionId` (@unique global)", () => {
  /**
   * A última defesa contra uma linha ficar casada com a assinatura de outra. Recusa registrada
   * — nunca erro engolido, que no caminho oportunista (fail-open) sumiria sem rastro.
   */
  it("`P2002` no `sub_` vira recusa nomeada, não exceção", async () => {
    prismaMock.subscription.update.mockRejectedValueOnce(
      Object.assign(new Error("Unique constraint failed"), {
        code: "P2002",
        meta: { target: ["stripeSubscriptionId"] }
      })
    );

    const desfecho = await servico().execute({ tenantId: TENANT, moduleKey: MODULO });

    expect(desfecho.resultado).toBe("sub_de_outra_linha");
  });

  it("outro `P2002` qualquer continua subindo — a guarda é específica", async () => {
    prismaMock.subscription.update.mockRejectedValueOnce(
      Object.assign(new Error("Unique constraint failed"), {
        code: "P2002",
        meta: { target: ["outraColuna"] }
      })
    );

    await expect(
      servico().execute({ tenantId: TENANT, moduleKey: MODULO })
    ).rejects.toThrow();
  });
});

describe("Linha inexistente", () => {
  it("tenant sem assinatura do módulo ⇒ `sem_linha`, sem ir ao Stripe", async () => {
    prismaMock.subscription.findUnique.mockResolvedValue(null);

    const desfecho = await servico().execute({ tenantId: TENANT, moduleKey: MODULO });

    expect(desfecho.resultado).toBe("sem_linha");
    expect(retrieveMock).not.toHaveBeenCalled();
  });
});

import "reflect-metadata";
import { describe, it, expect, beforeEach, vi } from "vitest";

const { prismaMock, ressincronizarMock, tenantAtivoMock, convergirMock, alertaMock } = vi.hoisted(() => {
  process.env.STRIPE_SECRET_KEY = "sk_test_0013_reconciliacao";
  process.env.RECONCILIACAO_TETO = "50";
  process.env.RECONCILIACAO_COOLDOWN_MIN = "30";
  process.env.RECONCILIACAO_DIAS_C = "3";
  process.env.RECONCILIACAO_INTERVALO_MIN = "60";

  return {
    prismaMock: {
      subscription: { findMany: vi.fn(), update: vi.fn(), count: vi.fn() },
      stripeWebhookEvent: { findFirst: vi.fn() }
    },
    ressincronizarMock: vi.fn(),
    tenantAtivoMock: vi.fn(),
    convergirMock: vi.fn(),
    alertaMock: vi.fn()
  };
});

vi.mock("../../../shared/infra/prisma/client", () => ({ prisma: prismaMock }));

import { container } from "../../../container";
import { RessincronizarAssinaturaService } from "../../billing/services/RessincronizarAssinaturaService";
import { ConvergirCobrancaDoTenantService } from "../../billing/services/ConvergirCobrancaDoTenantService";
import { AlertarOperacaoService } from "../../../shared/infra/alertas/AlertarOperacaoService";
import { TenantAtivoService } from "../../tenants/services/TenantAtivoService";
import {
  ReconciliarAssinaturasService,
  suspeitaDa
} from "./ReconciliarAssinaturasService";

container.registerInstance("PrismaClient", prismaMock);
container.registerInstance(RessincronizarAssinaturaService, {
  execute: ressincronizarMock
} as unknown as RessincronizarAssinaturaService);
container.registerInstance(TenantAtivoService, {
  execute: tenantAtivoMock
} as unknown as TenantAtivoService);
container.registerInstance(ConvergirCobrancaDoTenantService, {
  execute: convergirMock
} as unknown as ConvergirCobrancaDoTenantService);
container.registerInstance(AlertarOperacaoService, {
  execute: alertaMock
} as unknown as AlertarOperacaoService);

const AGORA = new Date("2026-09-24T12:00:00.000Z");
const DIA = 86_400_000;

function linha(over: Record<string, unknown> = {}) {
  return {
    tenantId: "t1",
    status: "ativa",
    fimDoPeriodo: new Date(AGORA.getTime() + 20 * DIA),
    reconciliadoEm: new Date(AGORA.getTime() - DIA),
    stripeSubscriptionId: "sub_1",
    tenant: { slug: "demo", stripeCustomerId: "cus_1" },
    ...over
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  prismaMock.subscription.findMany.mockResolvedValue([]);
  prismaMock.subscription.update.mockResolvedValue({});
  prismaMock.subscription.count.mockResolvedValue(4);
  prismaMock.stripeWebhookEvent.findFirst.mockResolvedValue({
    recebidoEm: new Date(AGORA.getTime() - 36 * DIA)
  });
  ressincronizarMock.mockResolvedValue({ resultado: "aplicado" });
  tenantAtivoMock.mockResolvedValue(true);
  convergirMock.mockResolvedValue("inalterada");
});

const servico = () => container.resolve(ReconciliarAssinaturasService);

/** O predicado é puro e testado sozinho — ele é a regra; a varredura é só o laço. */
describe("suspeitaDa — o predicado", () => {
  it("`ativa` com o período vencido: renovação perdida (o caso do `demo`)", () => {
    expect(
      suspeitaDa(linha({ fimDoPeriodo: new Date(AGORA.getTime() - DIA) }), AGORA)
    ).toBe("renovacao_perdida");
  });

  it("`trial` num tenant que já passou por checkout: pode ter pago e não ter sido liberado", () => {
    expect(suspeitaDa(linha({ status: "trial", fimDoPeriodo: null }), AGORA)).toBe(
      "pagou_e_nao_liberou"
    );
  });

  it("`trial` SEM customer não é suspeito — nunca encostou no Stripe", () => {
    expect(
      suspeitaDa(
        linha({
          status: "trial",
          fimDoPeriodo: null,
          tenant: { slug: "novo", stripeCustomerId: null }
        }),
        AGORA
      )
    ).toBeNull();
  });

  /**
   * ⚠️ O cenário que o `invariantes-guard` construiu e que criou o ramo C: o lojista cancelou
   * no portal, o `subscription.deleted` se perdeu, e o nosso banco ficou `ativa` com o período
   * NO FUTURO. Os dois primeiros ramos são falsos — e ninguém reclama de usar de graça.
   */
  it("cancelamento perdido (ativa, período no FUTURO) é pego pelo ramo `silencio`", () => {
    const perdido = linha({
      fimDoPeriodo: new Date(AGORA.getTime() + 20 * DIA),
      reconciliadoEm: new Date(AGORA.getTime() - 10 * DIA)
    });

    // Os outros dois ramos, explicitamente falsos:
    expect(perdido.status).toBe("ativa");
    expect((perdido.fimDoPeriodo as Date).getTime()).toBeGreaterThan(AGORA.getTime());

    expect(suspeitaDa(perdido, AGORA)).toBe("silencio");
  });

  it("nunca perguntada ⇒ `silencio`", () => {
    expect(suspeitaDa(linha({ reconciliadoEm: null }), AGORA)).toBe("silencio");
  });

  it("`ativa`, em dia e perguntada há pouco: não é suspeita", () => {
    expect(suspeitaDa(linha(), AGORA)).toBeNull();
  });

  /**
   * `cancelada` (todo o churn, para sempre) e `suspensa` (freio de plataforma, que o contrato
   * declara inalcançável pelo gateway) estavam no predicado da 1ª versão. Custo garantido,
   * retorno inexistente.
   */
  it.each(["cancelada", "suspensa"] as const)("`%s` nunca é suspeita", (status) => {
    expect(
      suspeitaDa(linha({ status, reconciliadoEm: null, fimDoPeriodo: null }), AGORA)
    ).toBeNull();
  });
});

describe("a varredura", () => {
  it("visita por RODÍZIO — as menos recentemente perguntadas primeiro, nulls antes", async () => {
    await servico().execute(AGORA);

    expect(prismaMock.subscription.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        orderBy: { reconciliadoEm: { sort: "asc", nulls: "first" } },
        take: 50
      })
    );
  });

  /**
   * A varredura NÃO filtra por suspeita — é o desenho, não um esquecimento. O predicado serve
   * à disparada oportunista e ao log; o rodízio é o que garante a visita sem depender de
   * alguém ter previsto a forma da próxima falha.
   */
  it("ressincroniza mesmo o que NÃO é suspeito", async () => {
    prismaMock.subscription.findMany.mockResolvedValue([
      linha({ reconciliadoEm: new Date(AGORA.getTime() - 2 * DIA) })
    ]);

    const resumo = await servico().execute(AGORA);

    expect(resumo.suspeitas).toBe(0);
    expect(resumo.visitadas).toBe(1);
    expect(ressincronizarMock).toHaveBeenCalledTimes(1);
  });

  it("carimba `reconciliadoEm` ANTES de chamar o Stripe", async () => {
    const ordem: string[] = [];
    prismaMock.subscription.findMany.mockResolvedValue([linha({ reconciliadoEm: null })]);
    prismaMock.subscription.update.mockImplementation(async () => {
      ordem.push("carimbo");
      return {};
    });
    ressincronizarMock.mockImplementation(async () => {
      ordem.push("stripe");
      return { resultado: "aplicado" };
    });

    await servico().execute(AGORA);

    expect(ordem).toEqual(["carimbo", "stripe"]);
  });

  /**
   * ⚠️ O cooldown tem de valer mesmo quando a chamada FALHA — senão um 429 do Stripe deixaria
   * a linha sem freio e ela voltaria na rodada seguinte, martelando o gateway exatamente
   * quando ele está dizendo "pare".
   */
  it("carimba mesmo quando o Stripe recusa", async () => {
    prismaMock.subscription.findMany.mockResolvedValue([linha({ reconciliadoEm: null })]);
    ressincronizarMock.mockRejectedValue(new Error("429 Too Many Requests"));

    const resumo = await servico().execute(AGORA);

    expect(prismaMock.subscription.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { reconciliadoEm: AGORA } })
    );
    expect(resumo.erros).toBe(1);
  });

  it("um erro numa linha não aborta a rodada", async () => {
    prismaMock.subscription.findMany.mockResolvedValue([
      linha({ tenantId: "t1", reconciliadoEm: null }),
      linha({ tenantId: "t2", reconciliadoEm: null }),
      linha({ tenantId: "t3", reconciliadoEm: null })
    ]);
    ressincronizarMock
      .mockRejectedValueOnce(new Error("timeout"))
      .mockResolvedValue({ resultado: "aplicado" });

    const resumo = await servico().execute(AGORA);

    expect(resumo.visitadas).toBe(3);
    expect(resumo.erros).toBe(1);
    expect(resumo.corrigidas).toBe(2);
  });

  it("linha dentro do cooldown é pulada, sem ir ao Stripe", async () => {
    prismaMock.subscription.findMany.mockResolvedValue([
      linha({ reconciliadoEm: new Date(AGORA.getTime() - 5 * 60 * 1000) })
    ]);

    const resumo = await servico().execute(AGORA);

    expect(resumo.puladas).toBe(1);
    expect(resumo.visitadas).toBe(0);
    expect(ressincronizarMock).not.toHaveBeenCalled();
  });

  /**
   * Fora do HTTP não há `withTenant`, então o freio de PLATAFORMA tem de ser explícito. Sem
   * isto, tenant suspenso por fraude seguiria consumindo chamada ao Stripe e tendo a
   * assinatura reescrita, a cada rodada, para sempre.
   */
  it("tenant SUSPENSO é pulado — o freio de plataforma vale fora do HTTP", async () => {
    prismaMock.subscription.findMany.mockResolvedValue([linha({ reconciliadoEm: null })]);
    tenantAtivoMock.mockResolvedValue(false);

    const resumo = await servico().execute(AGORA);

    expect(resumo.puladas).toBe(1);
    expect(ressincronizarMock).not.toHaveBeenCalled();
  });

  /**
   * Quem nunca encostou no Stripe não tem o que ressincronizar. Sem este filtro, a varredura
   * gastaria o teto de cada rodada com tenants em teste puro, e as linhas que importam
   * demorariam a chegar na vez.
   */
  it("só considera quem tem `sub_` ou customer", async () => {
    await servico().execute(AGORA);

    expect(prismaMock.subscription.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          OR: [
            { stripeSubscriptionId: { not: null } },
            { tenant: { stripeCustomerId: { not: null } } }
          ]
        })
      })
    );
  });
});

describe("observabilidade da rodada", () => {
  /**
   * O sinal que diagnosticou o incidente — e que não era olhado por ninguém. Fica na RODADA e
   * não no arranque: o processo fica dias no ar, então um aviso de boot é avaliado uma vez. No
   * caso real a api tinha subido em 18/08, quando ainda estava tudo bem.
   */
  it("mede o silêncio do webhook em dias", async () => {
    const resumo = await servico().execute(AGORA);
    expect(resumo.silencioDeWebhookDias).toBe(36);
  });

  it("ledger vazio ⇒ `null`, não zero (é ausência de sinal, não sinal bom)", async () => {
    prismaMock.stripeWebhookEvent.findFirst.mockResolvedValue(null);
    const resumo = await servico().execute(AGORA);
    expect(resumo.silencioDeWebhookDias).toBeNull();
  });

  /**
   * "Dentro de um intervalo declarado" tem de ser MEDIDA, não esperança. Com teto 50, intervalo
   * de 60min (24 rodadas/dia) e 4 linhas elegíveis, toda linha é visitada no mesmo dia.
   */
  it("calcula o intervalo máximo entre duas visitas da MESMA linha", async () => {
    const resumo = await servico().execute(AGORA);
    expect(resumo.intervaloDeVisitaDias).toBe(1);
  });

  it("com muitas linhas o intervalo cresce, e o log denuncia", async () => {
    prismaMock.subscription.count.mockResolvedValue(5000);
    const resumo = await servico().execute(AGORA);
    // 50 × 24 = 1200 visitas/dia ⇒ 5000 linhas levam 5 dias para todas serem vistas.
    expect(resumo.intervaloDeVisitaDias).toBe(5);
  });
});

// ---------------------------------------------------------------------------

describe("core/0035 — o passo da cobrança pausada", () => {
  /** A 1ª `findMany` da rodada é a seleção da convergência; a 2ª, o rodízio. */
  function selecaoDaConvergencia() {
    return prismaMock.subscription.findMany.mock.calls[0]![0];
  }

  it("seleciona SÓ os divergentes (suspenso não pausado, ativo pausado), só `{ tenantId }`", async () => {
    await servico().execute(AGORA);

    expect(selecaoDaConvergencia()).toEqual({
      where: {
        moduleKey: "agendamento",
        stripeSubscriptionId: { not: null },
        status: "ativa",
        OR: [
          { cobrancaPausada: false, tenant: { status: "suspenso" } },
          { cobrancaPausada: true, tenant: { status: "ativo" } }
        ]
      },
      orderBy: { tenantId: "asc" },
      take: 50,
      select: { tenantId: true }
    });
  });

  it("converge cada divergente e conta no resumo", async () => {
    prismaMock.subscription.findMany
      .mockResolvedValueOnce([{ tenantId: "t1" }, { tenantId: "t2" }])
      .mockResolvedValueOnce([]);

    const resumo = await servico().execute(AGORA);

    expect(convergirMock).toHaveBeenCalledWith("t1");
    expect(convergirMock).toHaveBeenCalledWith("t2");
    expect(resumo.convergidas).toBe(2);
    expect(resumo.falhasDeConvergencia).toBe(0);
  });

  it("uma falha alerta a operação e NÃO interrompe as outras nem o rodízio", async () => {
    const erro = vi.spyOn(console, "error").mockImplementation(() => {});
    prismaMock.subscription.findMany
      .mockResolvedValueOnce([{ tenantId: "t1" }, { tenantId: "t2" }])
      .mockResolvedValueOnce([linha({ reconciliadoEm: null })]);
    convergirMock.mockRejectedValueOnce(new Error("stripe fora"));

    const resumo = await servico().execute(AGORA);

    expect(resumo.falhasDeConvergencia).toBe(1);
    expect(resumo.convergidas).toBe(1);
    expect(alertaMock).toHaveBeenCalledWith(
      expect.objectContaining({ chave: "convergencia:t1" })
    );
    expect(ressincronizarMock).toHaveBeenCalled();
    erro.mockRestore();
  });

  it("assinatura presa em `customer_divergente` no rodízio alerta a operação", async () => {
    prismaMock.subscription.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([linha({ reconciliadoEm: null })]);
    ressincronizarMock.mockResolvedValue({ resultado: "customer_divergente" });

    await servico().execute(AGORA);

    expect(alertaMock).toHaveBeenCalledWith(
      expect.objectContaining({ chave: "reconciliacao:customer_divergente:t1" })
    );
  });

  it("resultado normal no rodízio NÃO alerta", async () => {
    prismaMock.subscription.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([linha({ reconciliadoEm: null })]);

    await servico().execute(AGORA);

    expect(alertaMock).not.toHaveBeenCalled();
  });
});

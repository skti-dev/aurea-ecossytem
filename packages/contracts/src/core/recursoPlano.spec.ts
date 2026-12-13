import { describe, expect, it } from "vitest";
import {
  derivarEstadoAssinatura,
  estadoLiberado,
  EstadoAssinatura,
  NOME_PLANO,
  planoAtendeMinimo,
  PlanoKey,
  STATUS_COM_PLANO,
  STATUS_STRIPE,
  statusStripeConcedePlano,
  type EntradaSituacaoAssinatura
} from "./assinatura.js";
import {
  FluxoPortal,
  PortalInput,
  RECURSOS_DE_PLANO,
  recursoLiberado,
  RecursoPlano
} from "./index.js";

/**
 * Recurso por plano (core/0039): a regra ÚNICA que a api e o painel usam.
 */

const DIA_MS = 24 * 60 * 60 * 1000;
const AGORA = new Date("2026-11-10T12:00:00.000Z");
const dias = (n: number) => new Date(AGORA.getTime() + n * DIA_MS);

describe("estadoLiberado (core/0039)", () => {
  /**
   * Todos os ramos de `derivarEstadoAssinatura`. Se um ramo novo aparecer lá com um `estado` que
   * esta lista não conhece, o painel e a api passariam a discordar — este teste é a trava.
   */
  const ramos: [string, EntradaSituacaoAssinatura][] = [
    ["ativa sem prazo", { status: "ativa", trialEndsAt: null, agora: AGORA }],
    ["ativa dentro do período", { status: "ativa", trialEndsAt: null, fimDoPeriodo: dias(10), agora: AGORA }],
    ["ativa na graça do período pago", { status: "ativa", trialEndsAt: null, fimDoPeriodo: dias(-3), agora: AGORA }],
    ["ativa depois do teto", { status: "ativa", trialEndsAt: null, fimDoPeriodo: dias(-30), agora: AGORA }],
    ["teste sem prazo", { status: "trial", trialEndsAt: null, agora: AGORA }],
    ["teste dentro do prazo", { status: "trial", trialEndsAt: dias(5), agora: AGORA }],
    ["teste na graça", { status: "trial", trialEndsAt: dias(-3), agora: AGORA }],
    ["teste vencido", { status: "trial", trialEndsAt: dias(-30), agora: AGORA }],
    ["suspensa", { status: "suspensa", trialEndsAt: null, agora: AGORA }],
    ["cancelada com âncora", { status: "cancelada", trialEndsAt: null, fimDoPeriodo: dias(-2), agora: AGORA }]
  ];

  it.each(ramos)("%s: estadoLiberado(estado) === liberado", (_nome, entrada) => {
    const r = derivarEstadoAssinatura(entrada);
    expect(estadoLiberado(r.estado)).toBe(r.liberado);
  });

  it("cobre todos os estados do enum", () => {
    expect(EstadoAssinatura.options.filter(estadoLiberado)).toEqual([
      "ativa",
      "em_teste",
      "em_graca"
    ]);
  });
});

describe("planoAtendeMinimo trava na dúvida (core/0039, G3)", () => {
  it("segue a escada básico < standard < premium", () => {
    const escada = PlanoKey.options;
    for (const plano of escada) {
      for (const minimo of escada) {
        expect(planoAtendeMinimo(plano, minimo)).toBe(
          escada.indexOf(plano) >= escada.indexOf(minimo)
        );
      }
    }
  });

  it("mínimo fora da escada ⇒ ninguém alcança (antes, `-1` liberava todos)", () => {
    expect(planoAtendeMinimo("premium", "ouro" as PlanoKey)).toBe(false);
    expect(planoAtendeMinimo("basico", undefined as unknown as PlanoKey)).toBe(false);
  });

  it("plano fora da escada ⇒ não alcança nada", () => {
    expect(planoAtendeMinimo("essencial" as PlanoKey, "basico")).toBe(false);
  });

  it("todo plano tem nome de tela", () => {
    for (const plano of PlanoKey.options) {
      expect(NOME_PLANO[plano]).toBeTruthy();
    }
  });
});

describe("RECURSOS_DE_PLANO", () => {
  it("todo recurso exige um plano da escada", () => {
    for (const def of Object.values(RECURSOS_DE_PLANO)) {
      expect(PlanoKey.safeParse(def.planoMinimo).success).toBe(true);
    }
  });

  it("promoções (#212) é do agendamento e exige o Premium", () => {
    expect(RECURSOS_DE_PLANO.promocoes).toMatchObject({
      moduleKey: "agendamento",
      planoMinimo: "premium"
    });
    expect(RecursoPlano.options).toContain("promocoes");
  });

  it("lembretes (agendamento/0054) é do agendamento e exige o Premium; o teste (Básico) não tem", () => {
    expect(RECURSOS_DE_PLANO.lembretes).toMatchObject({
      moduleKey: "agendamento",
      planoMinimo: "premium"
    });
    expect(recursoLiberado({ estado: "em_teste", planoKey: "basico" }, "lembretes")).toBe(false);
    expect(recursoLiberado({ estado: "ativa", planoKey: "premium" }, "lembretes")).toBe(true);
    expect(recursoLiberado({ estado: "vencida", planoKey: "premium" }, "lembretes")).toBe(false);
  });
});

describe("recursoLiberado (core/0039)", () => {
  it("abaixo do mínimo ⇒ travado; no mínimo ⇒ liberado", () => {
    expect(recursoLiberado({ estado: "ativa", planoKey: "basico" }, "promocoes")).toBe(false);
    expect(recursoLiberado({ estado: "ativa", planoKey: "standard" }, "promocoes")).toBe(false);
    expect(recursoLiberado({ estado: "ativa", planoKey: "premium" }, "promocoes")).toBe(true);
  });

  it("o teste vale como básico (D1): travado no teste comum", () => {
    expect(recursoLiberado({ estado: "em_teste", planoKey: "basico" }, "promocoes")).toBe(false);
  });

  it("premium na graça segue liberado; vencida e encerrada nunca (a carve-out não concede plano)", () => {
    expect(recursoLiberado({ estado: "em_graca", planoKey: "premium" }, "promocoes")).toBe(true);
    expect(recursoLiberado({ estado: "vencida", planoKey: "premium" }, "promocoes")).toBe(false);
    expect(recursoLiberado({ estado: "encerrada", planoKey: "premium" }, "promocoes")).toBe(false);
  });

  it("recurso fora da lista ⇒ falso, sem indexar o catálogo (G3)", () => {
    for (const recurso of ["__proto__", "constructor", "toString", "", "promocao"]) {
      expect(recursoLiberado({ estado: "ativa", planoKey: "premium" }, recurso)).toBe(false);
    }
  });
});

describe("STATUS_COM_PLANO (core/0039, D4 / H3)", () => {
  it("é exatamente o conjunto de status do Stripe que viram `ativa`", () => {
    const viramAtiva = Object.entries(STATUS_STRIPE)
      .filter(([, nosso]) => nosso === "ativa")
      .map(([stripe]) => stripe)
      .sort();
    expect([...STATUS_COM_PLANO].sort()).toEqual(viramAtiva);
  });

  it("checkout não pago e status desconhecido não concedem plano", () => {
    expect(statusStripeConcedePlano("incomplete")).toBe(false);
    expect(statusStripeConcedePlano("incomplete_expired")).toBe(false);
    expect(statusStripeConcedePlano("canceled")).toBe(false);
    expect(statusStripeConcedePlano("constructor")).toBe(false);
    expect(statusStripeConcedePlano("algo_novo")).toBe(false);
  });

  it("active, trialing e past_due concedem", () => {
    expect(statusStripeConcedePlano("active")).toBe(true);
    expect(statusStripeConcedePlano("trialing")).toBe(true);
    expect(statusStripeConcedePlano("past_due")).toBe(true);
  });
});

describe("PortalInput (core/0039)", () => {
  it("sem corpo e com o fluxo de troca de plano passam", () => {
    expect(PortalInput.parse({})).toEqual({});
    expect(PortalInput.parse({ fluxo: "trocar_plano" })).toEqual({ fluxo: "trocar_plano" });
    expect(FluxoPortal.options).toEqual(["trocar_plano"]);
  });

  it("campo extra e fluxo desconhecido falham", () => {
    expect(PortalInput.safeParse({ fluxo: "cancelar" }).success).toBe(false);
    expect(PortalInput.safeParse({ fluxo: "trocar_plano", subscription: "sub_x" }).success).toBe(false);
  });
});

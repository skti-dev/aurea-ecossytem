import { describe, expect, it } from "vitest";
import type { AssinaturaPainel } from "@aurea/contracts";
import { faixaDaAssinatura } from "./faixaAssinatura";

const AGORA = new Date(2026, 9, 11, 15, 0); // 11 out 2026, 15:00 local

/** Data local `dias` à frente de AGORA, em ISO (como a api manda). */
const daqui = (dias: number) => new Date(2026, 9, 11 + dias, 18, 0).toISOString();

function assinatura(over: Partial<AssinaturaPainel> = {}): AssinaturaPainel {
  return {
    moduleKey: "agendamento",
    status: "trial",
    estado: "em_teste",
    trialEndsAt: daqui(10),
    fimDoAcesso: daqui(17),
    origemDoPrazo: null,
    planoKey: "basico",
    fimDoPeriodo: null,
    cancelaNoFimDoPeriodo: false,
    pagamentoPendente: false,
    podeGerenciarCobranca: false,
    ...over
  } as AssinaturaPainel;
}

describe("faixaDaAssinatura — o convite no teste (core/0036, D2)", () => {
  it("8 dias de teste ⇒ nenhuma faixa", () => {
    expect(faixaDaAssinatura(assinatura({ trialEndsAt: daqui(8), fimDoAcesso: daqui(15) }), AGORA)).toBeNull();
  });

  it("7 dias ⇒ convite com a contagem e a promessa de não cobrar antes", () => {
    const f = faixaDaAssinatura(assinatura({ trialEndsAt: daqui(7), fimDoAcesso: daqui(14) }), AGORA);
    expect(f).toEqual({
      texto:
        "Faltam 7 dias do seu teste. Você já pode escolher seu plano: a cobrança só começa quando o teste acabar.",
      tom: "convite",
      acao: "Ver planos"
    });
  });

  it("1 dia ⇒ singular", () => {
    const f = faixaDaAssinatura(assinatura({ trialEndsAt: daqui(1), fimDoAcesso: daqui(8) }), AGORA);
    expect(f?.texto).toMatch(/^Falta 1 dia do seu teste\./);
  });

  it("último dia ⇒ texto próprio", () => {
    const f = faixaDaAssinatura(assinatura({ trialEndsAt: daqui(0), fimDoAcesso: daqui(7) }), AGORA);
    expect(f?.texto).toBe(
      "Hoje é o último dia do seu teste. Escolha seu plano para não perder o agendamento online."
    );
    expect(f?.tom).toBe("convite");
  });

  it("🔴 defeito antigo: com 3 dias de teste a faixa APARECE (contava até o fim da tolerância)", () => {
    // `fimDoAcesso` = teste + 7: o ramo antigo (`diasRestantes ≤ 3`) nunca disparava dentro do teste.
    const f = faixaDaAssinatura(assinatura({ trialEndsAt: daqui(3), fimDoAcesso: daqui(10) }), AGORA);
    expect(f?.texto).toContain("Faltam 3 dias do seu teste.");
  });

  it("em teste sem prazo ⇒ nenhuma faixa", () => {
    expect(faixaDaAssinatura(assinatura({ trialEndsAt: null, fimDoAcesso: null }), AGORA)).toBeNull();
  });
});

describe("faixaDaAssinatura — alertas (como antes)", () => {
  it("tolerância ⇒ alerta com o prazo até o fim do acesso", () => {
    const f = faixaDaAssinatura(
      assinatura({ estado: "em_graca", trialEndsAt: daqui(-2), fimDoAcesso: daqui(5), origemDoPrazo: "teste" }),
      AGORA
    );
    expect(f).toEqual({
      texto: "Seu acesso ao agendamento online termina em 5 dias.",
      tom: "alerta",
      acao: "Ver detalhes"
    });
  });

  it("tolerância no último dia", () => {
    const f = faixaDaAssinatura(assinatura({ estado: "em_graca", fimDoAcesso: daqui(0) }), AGORA);
    expect(f?.texto).toBe("Hoje é o último dia do seu acesso ao agendamento online.");
  });

  it("cobrança falhada com o prazo correndo ⇒ os dois juntos", () => {
    const f = faixaDaAssinatura(
      assinatura({ estado: "em_graca", status: "ativa", fimDoAcesso: daqui(4), pagamentoPendente: true }),
      AGORA
    );
    expect(f).toEqual({
      texto: "Não conseguimos fazer a cobrança no seu cartão. Seu acesso ao agendamento online termina em 4 dias.",
      tom: "alerta",
      acao: "Resolver"
    });
  });

  it("A8 — cobrança falhada vence o convite do teste", () => {
    const f = faixaDaAssinatura(
      assinatura({ trialEndsAt: daqui(3), fimDoAcesso: daqui(10), pagamentoPendente: true }),
      AGORA
    );
    expect(f?.tom).toBe("alerta");
    expect(f?.texto).toBe("Não conseguimos fazer a cobrança no seu cartão.");
  });

  it("assinatura ativa e em dia ⇒ nenhuma faixa", () => {
    expect(faixaDaAssinatura(assinatura({ estado: "ativa", status: "ativa", fimDoAcesso: null }), AGORA)).toBeNull();
  });

  it("sem dados ⇒ nenhuma faixa", () => {
    expect(faixaDaAssinatura(undefined, AGORA)).toBeNull();
  });
});

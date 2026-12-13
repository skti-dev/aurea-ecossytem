import { describe, it, expect } from "vitest";
import type { TipoEventoNotificacao } from "@aurea/contracts";
import { motivoDescarte, type SituacaoDoAtendimento } from "./descarteNoEnvio";

// Atendimento das 14:00 às 16:00 (carrinho de dois itens; o primeiro começa às 14:00, o último termina às 16:00).
const INICIO = new Date("2026-10-10T14:00:00.000Z");
const FIM = new Date("2026-10-10T16:00:00.000Z");
const ANTES = new Date("2026-10-10T13:00:00.000Z");
const DURANTE = new Date("2026-10-10T15:00:00.000Z");
const DEPOIS = new Date("2026-10-10T17:00:00.000Z");

function situacao(status: SituacaoDoAtendimento["status"] = "confirmada"): SituacaoDoAtendimento {
  return { status, primeiroInicio: INICIO, ultimoFim: FIM };
}

describe("motivoDescarte (0038, #214, #129)", () => {
  describe("lembrete: exige confirmada; descarta quando o atendimento COMEÇOU", () => {
    it("antes do início ⇒ envia", () => {
      expect(motivoDescarte("lembrete", situacao(), ANTES)).toBeNull();
    });
    it("no instante do início ⇒ descarta (o limite é `agora >= inicio`)", () => {
      expect(motivoDescarte("lembrete", situacao(), INICIO)).toBe("atendimento_passou");
    });
    it("1 ms antes do início ⇒ envia", () => {
      expect(motivoDescarte("lembrete", situacao(), new Date(INICIO.getTime() - 1))).toBeNull();
    });
    it("durante e depois ⇒ descarta", () => {
      expect(motivoDescarte("lembrete", situacao(), DURANTE)).toBe("atendimento_passou");
      expect(motivoDescarte("lembrete", situacao(), DEPOIS)).toBe("atendimento_passou");
    });
    it("reserva cancelada ou em hold ⇒ reserva_nao_confirmada, mesmo no futuro (#129)", () => {
      expect(motivoDescarte("lembrete", situacao("cancelada"), ANTES)).toBe("reserva_nao_confirmada");
      expect(motivoDescarte("lembrete", situacao("hold"), ANTES)).toBe("reserva_nao_confirmada");
    });
  });

  describe.each<TipoEventoNotificacao>(["confirmacao", "reagendamento"])(
    "%s: exige confirmada; descarta só quando o atendimento TERMINOU",
    (tipo) => {
      it("antes do início ⇒ envia", () => {
        expect(motivoDescarte(tipo, situacao(), ANTES)).toBeNull();
      });
      it("em andamento (começou, não terminou) ⇒ envia — confirmação de última hora (CR3)", () => {
        expect(motivoDescarte(tipo, situacao(), INICIO)).toBeNull();
        expect(motivoDescarte(tipo, situacao(), DURANTE)).toBeNull();
        expect(motivoDescarte(tipo, situacao(), new Date(FIM.getTime() - 1))).toBeNull();
      });
      it("no instante do fim e depois ⇒ descarta", () => {
        expect(motivoDescarte(tipo, situacao(), FIM)).toBe("atendimento_passou");
        expect(motivoDescarte(tipo, situacao(), DEPOIS)).toBe("atendimento_passou");
      });
      it("cancelada ou em hold ⇒ reserva_nao_confirmada (o status vem antes do tempo)", () => {
        expect(motivoDescarte(tipo, situacao("cancelada"), ANTES)).toBe("reserva_nao_confirmada");
        expect(motivoDescarte(tipo, situacao("hold"), ANTES)).toBe("reserva_nao_confirmada");
        expect(motivoDescarte(tipo, situacao("cancelada"), DEPOIS)).toBe("reserva_nao_confirmada");
      });
    }
  );

  describe("cancelamento: não confere status; descarta só quando o atendimento TERMINOU", () => {
    it("antes e durante ⇒ envia", () => {
      expect(motivoDescarte("cancelamento", situacao("cancelada"), ANTES)).toBeNull();
      expect(motivoDescarte("cancelamento", situacao("cancelada"), DURANTE)).toBeNull();
    });
    it("no instante do fim e depois ⇒ descarta", () => {
      expect(motivoDescarte("cancelamento", situacao("cancelada"), FIM)).toBe("atendimento_passou");
      expect(motivoDescarte("cancelamento", situacao("cancelada"), DEPOIS)).toBe("atendimento_passou");
    });
  });

  describe("reembolso: nunca descarta (é dinheiro devolvido)", () => {
    it.each(["confirmada", "cancelada", "hold"] as const)("status %s, depois do fim ⇒ envia", (status) => {
      expect(motivoDescarte("reembolso", situacao(status), DEPOIS)).toBeNull();
    });
  });

  it("reserva sem itens ⇒ nenhum descarte por tempo (o status ainda vale)", () => {
    const vazia: SituacaoDoAtendimento = { status: "confirmada", primeiroInicio: null, ultimoFim: null };
    for (const tipo of ["lembrete", "confirmacao", "reagendamento", "cancelamento"] as const) {
      expect(motivoDescarte(tipo, vazia, DEPOIS)).toBeNull();
    }
    expect(motivoDescarte("lembrete", { ...vazia, status: "cancelada" }, DEPOIS)).toBe("reserva_nao_confirmada");
  });
});

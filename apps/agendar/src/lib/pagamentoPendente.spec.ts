import { describe, expect, it } from "vitest";
import {
  apagarPendente,
  gravarPendente,
  lerPendente,
  VALIDADE_PENDENTE_MS,
  type ArmazenamentoPendente
} from "./pagamentoPendente";

function memoria(): ArmazenamentoPendente & { dados: Map<string, string> } {
  const dados = new Map<string, string>();
  return {
    dados,
    getItem: (k) => dados.get(k) ?? null,
    setItem: (k, v) => void dados.set(k, v),
    removeItem: (k) => void dados.delete(k)
  };
}

/** Storage que lança em tudo (aba privada, cota, política do navegador). */
const quebrado: ArmazenamentoPendente = {
  getItem: () => {
    throw new Error("SecurityError");
  },
  setItem: () => {
    throw new Error("QuotaExceededError");
  },
  removeItem: () => {
    throw new Error("SecurityError");
  }
};

const RESERVA = "33333333-3333-4333-8333-333333333333";
const OUTRA = "44444444-4444-4444-8444-444444444444";
const SEGREDO = "A".repeat(32);
const T0 = 1_700_000_000_000;

describe("pagamento pendente (0029)", () => {
  it("grava e lê de volta só reservaId, segredo e criadoEm", () => {
    const s = memoria();
    expect(gravarPendente("demo", { reservaId: RESERVA, segredoHold: SEGREDO }, T0, s)).toBe(true);
    expect(lerPendente("demo", T0 + 1000, s)).toEqual({ reservaId: RESERVA, segredoHold: SEGREDO, criadoEm: T0 });
    // Nada de dado pessoal no que foi guardado.
    const guardado = JSON.parse([...s.dados.values()][0]!);
    expect(Object.keys(guardado).sort()).toEqual(["criadoEm", "reservaId", "segredoHold"]);
  });

  it("é por estabelecimento: o de um slug não aparece no outro", () => {
    const s = memoria();
    gravarPendente("demo", { reservaId: RESERVA, segredoHold: SEGREDO }, T0, s);
    expect(lerPendente("outro", T0, s)).toBeNull();
  });

  it("vale 75 min; vencido é apagado e vira null", () => {
    const s = memoria();
    gravarPendente("demo", { reservaId: RESERVA, segredoHold: SEGREDO }, T0, s);
    expect(lerPendente("demo", T0 + VALIDADE_PENDENTE_MS - 1, s)).not.toBeNull();
    expect(lerPendente("demo", T0 + VALIDADE_PENDENTE_MS, s)).toBeNull();
    expect(s.dados.size).toBe(0);
  });

  it("tentar de novo na MESMA reserva não estica o prazo; outra reserva recomeça a contagem", () => {
    const s = memoria();
    gravarPendente("demo", { reservaId: RESERVA, segredoHold: SEGREDO }, T0, s);
    gravarPendente("demo", { reservaId: RESERVA, segredoHold: SEGREDO }, T0 + 60_000, s);
    expect(lerPendente("demo", T0 + 60_000, s)?.criadoEm).toBe(T0);
    gravarPendente("demo", { reservaId: OUTRA, segredoHold: SEGREDO }, T0 + 120_000, s);
    expect(lerPendente("demo", T0 + 120_000, s)).toEqual({
      reservaId: OUTRA,
      segredoHold: SEGREDO,
      criadoEm: T0 + 120_000
    });
  });

  it.each([
    ["JSON quebrado", "{nao-e-json"],
    ["id que não é uuid", JSON.stringify({ reservaId: "../x", segredoHold: SEGREDO, criadoEm: T0 })],
    ["segredo fora do formato", JSON.stringify({ reservaId: RESERVA, segredoHold: "x", criadoEm: T0 })],
    ["campo a mais (dado pessoal)", JSON.stringify({ reservaId: RESERVA, segredoHold: SEGREDO, criadoEm: T0, email: "a@b.c" })],
    ["criadoEm no futuro", JSON.stringify({ reservaId: RESERVA, segredoHold: SEGREDO, criadoEm: T0 + 999_999 })]
  ])("conteúdo inválido (%s) vira null", (_, bruto) => {
    const s = memoria();
    s.setItem("aurea.pagamentoPendente.demo", bruto);
    expect(lerPendente("demo", T0, s)).toBeNull();
  });

  it("não grava lixo", () => {
    const s = memoria();
    expect(gravarPendente("demo", { reservaId: "x", segredoHold: SEGREDO }, T0, s)).toBe(false);
    expect(s.dados.size).toBe(0);
  });

  it("apagar remove o do estabelecimento", () => {
    const s = memoria();
    gravarPendente("demo", { reservaId: RESERVA, segredoHold: SEGREDO }, T0, s);
    apagarPendente("demo", s);
    expect(lerPendente("demo", T0, s)).toBeNull();
  });

  it("storage indisponível (null ou lançando) ⇒ null/false, sem exceção", () => {
    expect(lerPendente("demo", T0, null)).toBeNull();
    expect(gravarPendente("demo", { reservaId: RESERVA, segredoHold: SEGREDO }, T0, null)).toBe(false);
    expect(() => apagarPendente("demo", null)).not.toThrow();
    expect(lerPendente("demo", T0, quebrado)).toBeNull();
    expect(gravarPendente("demo", { reservaId: RESERVA, segredoHold: SEGREDO }, T0, quebrado)).toBe(false);
    expect(() => apagarPendente("demo", quebrado)).not.toThrow();
  });

  it("sem window (node, pré-renderização) o default também é null", () => {
    expect(lerPendente("demo")).toBeNull();
  });
});

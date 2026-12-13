import { describe, expect, it } from "vitest";
import type { ConsultarSlotsResponse } from "@aurea/contracts";
import { slotsParaCalendario } from "./slotsParaCalendario";

/** A resposta do motor por janela: dias civis do tenant, com os slots (ISO com offset). */
const RESP: ConsultarSlotsResponse = {
  timezone: "America/Sao_Paulo",
  dias: [
    { dia: "2026-11-16", slots: [{ inicio: "2026-11-16T14:40:00-03:00", fim: "2026-11-16T15:20:00-03:00" }] },
    { dia: "2026-11-17", slots: [] },
    {
      dia: "2026-11-18",
      slots: [
        { inicio: "2026-11-18T09:00:00-03:00", fim: "2026-11-18T09:40:00-03:00" },
        { inicio: "2026-11-18T10:20:00-03:00", fim: "2026-11-18T11:00:00-03:00" }
      ]
    }
  ]
} as unknown as ConsultarSlotsResponse;

describe("slotsParaCalendario (painel)", () => {
  it("a faixa vai do 1º ao último dia com horário; o buraco entra apagado; horários por dia", () => {
    const c = slotsParaCalendario(RESP);
    expect(c.dias.map((d) => d.chave)).toEqual(["2026-11-16", "2026-11-17", "2026-11-18"]);
    expect(c.dias.map((d) => d.selecionavel)).toEqual([true, false, true]);
    expect(c.dias.map((d) => d.marcado)).toEqual([true, false, true]);
    expect(c.primeiroDisponivel).toBe("2026-11-16");
    expect(c.horariosPorDia["2026-11-18"]!.map((h) => h.rotulo)).toEqual(["09:00", "10:20"]);
    // O mês aparece só no primeiro dia (não mudou ao longo da faixa).
    expect(c.dias.filter((d) => d.mes).length).toBe(1);
  });

  it("sem `hoje`, nenhum dia é marcado como hoje (a saída de antes)", () => {
    expect(slotsParaCalendario(RESP).dias.some((d) => "hoje" in d)).toBe(false);
  });

  it("[core/0048] com `hoje`, só o dia igual ganha `hoje: true`", () => {
    const c = slotsParaCalendario(RESP, "2026-11-17");
    expect(c.dias.filter((d) => d.hoje).map((d) => d.chave)).toEqual(["2026-11-17"]);
    expect(slotsParaCalendario(RESP, "2026-12-01").dias.some((d) => d.hoje)).toBe(false);
  });

  it("sem nenhum horário: faixa vazia", () => {
    const c = slotsParaCalendario({ ...RESP, dias: [{ dia: "2026-11-16", slots: [] }] } as ConsultarSlotsResponse);
    expect(c).toEqual({ dias: [], horariosPorDia: { "2026-11-16": [] }, primeiroDisponivel: null });
  });
});

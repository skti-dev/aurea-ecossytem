import { describe, expect, it } from "vitest";
import { slotsParaCalendario } from "./slotsParaCalendario";

describe("slotsParaCalendario — o fim de cada slot (0022)", () => {
  it("guarda o fim que o servidor mandou, pela chave do horário (o inicio)", () => {
    const cal = slotsParaCalendario({
      timezone: "America/Sao_Paulo",
      dias: [
        {
          dia: "2026-07-10",
          slots: [
            { inicio: "2026-07-10T09:00:00.000-03:00", fim: "2026-07-10T09:45:00.000-03:00" },
            { inicio: "2026-07-10T10:00:00.000-03:00", fim: "2026-07-10T10:45:00.000-03:00" }
          ]
        },
        {
          dia: "2026-07-11",
          slots: [{ inicio: "2026-07-11T09:00:00.000-03:00", fim: "2026-07-11T09:45:00.000-03:00" }]
        }
      ]
    });

    expect(cal.fimPorInicio).toEqual({
      "2026-07-10T09:00:00.000-03:00": "2026-07-10T09:45:00.000-03:00",
      "2026-07-10T10:00:00.000-03:00": "2026-07-10T10:45:00.000-03:00",
      "2026-07-11T09:00:00.000-03:00": "2026-07-11T09:45:00.000-03:00"
    });
    // Toda chave da grade tem o seu fim.
    for (const horarios of Object.values(cal.horariosPorDia)) {
      for (const h of horarios) expect(cal.fimPorInicio[h.chave]).toBeDefined();
    }
  });

  it("sem slot nenhum, o mapa vem vazio", () => {
    const cal = slotsParaCalendario({ timezone: "America/Sao_Paulo", dias: [] });
    expect(cal.fimPorInicio).toEqual({});
    expect(cal.primeiroDisponivel).toBeNull();
  });
});

describe("slotsParaCalendario — o preço promocional por horário (0044)", () => {
  it("guarda só os horários em promoção, pela chave do horário", () => {
    const cal = slotsParaCalendario({
      timezone: "America/Sao_Paulo",
      dias: [
        {
          dia: "2026-11-03",
          slots: [
            { inicio: "2026-11-03T13:30:00.000-03:00", fim: "2026-11-03T14:00:00.000-03:00" },
            {
              inicio: "2026-11-03T14:00:00.000-03:00",
              fim: "2026-11-03T14:30:00.000-03:00",
              promocao: { valorCentavos: 4000, valorCheioCentavos: 5000 }
            }
          ]
        }
      ]
    });
    expect(cal.promocaoPorInicio).toEqual({
      "2026-11-03T14:00:00.000-03:00": { valorCentavos: 4000, valorCheioCentavos: 5000 }
    });
    // A grade do ui segue recebendo só chave e rótulo: o detalhe é montado na tela.
    expect(Object.keys(cal.horariosPorDia["2026-11-03"]![1]!).sort()).toEqual(["chave", "rotulo"]);
  });

  it("sem promoção, o mapa vem vazio", () => {
    expect(slotsParaCalendario({ timezone: "America/Sao_Paulo", dias: [] }).promocaoPorInicio).toEqual({});
  });
});

describe("slotsParaCalendario — o dia de hoje (core/0048, #226)", () => {
  const resp = {
    timezone: "America/Sao_Paulo",
    dias: [
      { dia: "2026-11-16", slots: [{ inicio: "2026-11-16T14:40:00.000-03:00", fim: "2026-11-16T15:20:00.000-03:00" }] },
      { dia: "2026-11-17", slots: [{ inicio: "2026-11-17T09:00:00.000-03:00", fim: "2026-11-17T09:40:00.000-03:00" }] }
    ]
  };
  it("sem `hoje`, nenhum dia é marcado (a saída de antes)", () => {
    expect(slotsParaCalendario(resp).dias.some((d) => "hoje" in d)).toBe(false);
  });
  it("com `hoje`, só o dia igual ganha a marca", () => {
    expect(slotsParaCalendario(resp, "2026-11-17").dias.filter((d) => d.hoje).map((d) => d.chave)).toEqual(["2026-11-17"]);
    expect(slotsParaCalendario(resp, "2026-12-25").dias.some((d) => d.hoje)).toBe(false);
  });
});

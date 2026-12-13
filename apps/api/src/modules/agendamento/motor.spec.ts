import { describe, it, expect } from "vitest";
import { Settings } from "luxon";
import { gerarSlots, type EntradaGerarSlots } from "./motor/gerarSlots";
import {
  diaSemanaNoFuso,
  instanteISO,
  intervalosSobrepoem,
  projetarLocalNoFuso
} from "./motor/tempo";

const SP = "America/Sao_Paulo";
const NY = "America/New_York";

/** Base: agora bem antes da janela (sem filtro de antecedência), horizonte largo. */
function base(over: Partial<EntradaGerarSlots> = {}): EntradaGerarSlots {
  return {
    de: "2024-01-01",
    ate: "2024-01-01",
    tz: SP,
    agora: new Date("2023-12-01T00:00:00-03:00"),
    antecedenciaMinHoras: 0,
    antecedenciaMaxDias: 400,
    duracaoMin: 60,
    intervaloMin: 0,
    atendeFeriadosNacionais: false,
    feriados: new Set<string>(),
    faixas: [],
    ocupados: [],
    ...over
  };
}

const inicios = (r: ReturnType<typeof gerarSlots>) =>
  r.flatMap((d) => d.slots.map((s) => s.inicio));

describe("motor de slots — tempo (0002)", () => {
  // C1: mapeamento weekday%7 → DiaSemana, incluindo o wrap do domingo (7→0).
  it("(C1) diaSemanaNoFuso mapeia segunda/sábado/domingo corretamente", () => {
    expect(diaSemanaNoFuso("2024-01-01", SP)).toBe("segunda"); // Mon
    expect(diaSemanaNoFuso("2024-01-06", SP)).toBe("sabado"); // Sat
    expect(diaSemanaNoFuso("2024-01-07", SP)).toBe("domingo"); // Sun (7 % 7 = 0)
  });

  it("instanteISO carrega o offset do fuso (nunca UTC 'Z')", () => {
    const ms = projetarLocalNoFuso("2024-01-01", "09:00", SP);
    expect(instanteISO(ms, SP)).toBe("2024-01-01T09:00:00.000-03:00");
  });

  it("sobreposição é semiaberta [ini, fim)", () => {
    expect(intervalosSobrepoem(0, 10, 10, 20)).toBe(false); // encosta no fim
    expect(intervalosSobrepoem(10, 20, 0, 10)).toBe(false); // encosta no início
    expect(intervalosSobrepoem(0, 10, 5, 15)).toBe(true);
  });
});

describe("motor de slots — gerarSlots (0002)", () => {
  it("turnos múltiplos: não gera slot na pausa de almoço", () => {
    const r = gerarSlots(
      base({
        faixas: [
          { diaSemana: "segunda", horaInicio: "08:00", horaFim: "12:00" },
          { diaSemana: "segunda", horaInicio: "13:00", horaFim: "18:00" }
        ]
      })
    );
    const horas = inicios(r).map((i) => i.slice(11, 16));
    expect(horas).toEqual([
      "08:00",
      "09:00",
      "10:00",
      "11:00",
      "13:00",
      "14:00",
      "15:00",
      "16:00",
      "17:00"
    ]);
    expect(horas).not.toContain("12:00");
  });

  it("descarta slot que cruzaria o fim do turno", () => {
    const r = gerarSlots(
      base({
        duracaoMin: 45,
        faixas: [{ diaSemana: "segunda", horaInicio: "08:00", horaFim: "10:00" }]
      })
    );
    // 08:00→08:45, 08:45→09:30; 09:30+45=10:15 > 10:00 → descartado.
    expect(inicios(r).map((i) => i.slice(11, 16))).toEqual(["08:00", "08:45"]);
  });

  it("passo entre inícios é duracao + intervalo", () => {
    const r = gerarSlots(
      base({
        duracaoMin: 30,
        intervaloMin: 15,
        faixas: [{ diaSemana: "segunda", horaInicio: "08:00", horaFim: "10:00" }]
      })
    );
    // passo 45min: 08:00, 08:45, 09:30 (09:30+30=10:00 ≤ 10:00 ok); 10:15 fora.
    expect(inicios(r).map((i) => i.slice(11, 16))).toEqual([
      "08:00",
      "08:45",
      "09:30"
    ]);
  });

  it("desconta bloqueio (semiaberto): remove só o slot sobreposto, mantém os que encostam", () => {
    const r = gerarSlots(
      base({
        faixas: [{ diaSemana: "segunda", horaInicio: "08:00", horaFim: "12:00" }],
        ocupados: [
          {
            inicio: new Date("2024-01-01T09:00:00-03:00"),
            fim: new Date("2024-01-01T10:00:00-03:00")
          }
        ]
      })
    );
    const horas = inicios(r).map((i) => i.slice(11, 16));
    // 09:00 sobrepõe → fora; 08:00 (fim=09:00) e 10:00 (ini=fim do bloqueio) ficam.
    expect(horas).toEqual(["08:00", "10:00", "11:00"]);
  });

  it("feriado nacional: pula o dia quando atendeFeriadosNacionais=false", () => {
    const over = {
      faixas: [{ diaSemana: "segunda" as const, horaInicio: "08:00", horaFim: "09:00" }],
      feriados: new Set(["2024-01-01"])
    };
    expect(gerarSlots(base({ ...over, atendeFeriadosNacionais: false }))).toEqual([]);
    expect(
      gerarSlots(base({ ...over, atendeFeriadosNacionais: true }))[0]?.slots
    ).toHaveLength(1);
  });

  it("antecedência mínima: descarta slots antes de agora + antMinHoras", () => {
    const r = gerarSlots(
      base({
        agora: new Date("2024-01-01T08:00:00-03:00"),
        antecedenciaMinHoras: 2, // minInstante = 10:00 local
        faixas: [{ diaSemana: "segunda", horaInicio: "08:00", horaFim: "12:00" }]
      })
    );
    expect(inicios(r).map((i) => i.slice(11, 16))).toEqual(["10:00", "11:00"]);
  });

  it("antecedência máxima: dia além do horizonte não gera slots", () => {
    const r = gerarSlots(
      base({
        de: "2024-01-03",
        ate: "2024-01-03", // quarta
        agora: new Date("2024-01-01T00:00:00-03:00"),
        antecedenciaMaxDias: 1, // horizonte = 2024-01-02
        faixas: [{ diaSemana: "quarta", horaInicio: "08:00", horaFim: "09:00" }]
      })
    );
    expect(r).toEqual([]);
  });

  it("DST spring-forward: hora local inexistente é avançada (02:30 → 03:30)", () => {
    // NY 2024-03-10: relógio pula 02:00 → 03:00.
    const ms = projetarLocalNoFuso("2024-03-10", "02:30", NY);
    expect(instanteISO(ms, NY)).toBe("2024-03-10T03:30:00.000-04:00");
  });

  it("DST fall-back: hora ambígua resolve no offset anterior (01:30 → -04:00)", () => {
    // NY 2024-11-03: relógio volta 02:00 → 01:00.
    const ms = projetarLocalNoFuso("2024-11-03", "01:30", NY);
    expect(instanteISO(ms, NY)).toBe("2024-11-03T01:30:00.000-04:00");
  });

  // A resolução não pode depender da data em que o código roda: o `fromObject` do luxon
  // chuta o offset de AGORA, e a hora ambígua virava -05:00 quando a suíte rodava no inverno.
  it.each([
    ["verão (EDT)", "2026-07-01T12:00:00Z"],
    ["inverno (EST)", "2026-11-10T12:00:00Z"]
  ])("DST: resolução independe da época em que roda — agora no %s", (_rotulo, agora) => {
    const nowOriginal = Settings.now;
    Settings.now = () => Date.parse(agora);
    try {
      expect(instanteISO(projetarLocalNoFuso("2024-11-03", "01:30", NY), NY)).toBe(
        "2024-11-03T01:30:00.000-04:00"
      );
      expect(instanteISO(projetarLocalNoFuso("2024-03-10", "02:30", NY), NY)).toBe(
        "2024-03-10T03:30:00.000-04:00"
      );
      // Fora da ambiguidade, cada lado da mudança fica no seu offset.
      expect(instanteISO(projetarLocalNoFuso("2024-11-03", "00:30", NY), NY)).toBe(
        "2024-11-03T00:30:00.000-04:00"
      );
      expect(instanteISO(projetarLocalNoFuso("2024-11-03", "02:30", NY), NY)).toBe(
        "2024-11-03T02:30:00.000-05:00"
      );
    } finally {
      Settings.now = nowOriginal;
    }
  });

  it("projeção recusa data civil ou fuso inválidos", () => {
    expect(() => projetarLocalNoFuso("2024-02-30", "09:00", SP)).toThrow(
      "Instante local inválido"
    );
    expect(() => projetarLocalNoFuso("2024-01-01", "09:00", "Lugar/Nenhum")).toThrow(
      "fuso desconhecido"
    );
  });

  it("DST: o passo segue TEMPO REAL, pulando a hora inexistente do dia", () => {
    // NY 2024-03-10 (domingo), turno 01:00–04:00, dur 60, intervalo 0.
    const r = gerarSlots(
      base({
        de: "2024-03-10",
        ate: "2024-03-10",
        tz: NY,
        agora: new Date("2024-02-01T00:00:00-05:00"),
        faixas: [{ diaSemana: "domingo", horaInicio: "01:00", horaFim: "04:00" }]
      })
    );
    const horas = inicios(r);
    // 01:00 (-05, EST) e 03:00 (-04, EDT) — a hora local das 02:00 não existe.
    expect(horas).toEqual([
      "2024-03-10T01:00:00.000-05:00",
      "2024-03-10T03:00:00.000-04:00"
    ]);
  });

  it("dia sem faixa efetiva não aparece no resultado", () => {
    const r = gerarSlots(
      base({ faixas: [{ diaSemana: "terca", horaInicio: "08:00", horaFim: "09:00" }] })
    );
    expect(r).toEqual([]); // a janela é uma segunda-feira
  });
});

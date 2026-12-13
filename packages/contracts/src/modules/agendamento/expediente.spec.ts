import { describe, it, expect } from "vitest";
import {
  DefinirDisponibilidadeInput,
  faixasCobrem,
  faixasSobrepostas,
  ImpactoExpedienteInput,
  MAX_FAIXAS_EXPEDIENTE
} from "./index.js";

/**
 * Contratos do impacto de expediente (0017).
 *
 * `faixasCobrem` é o predicado que o painel usa para oferecer só a INTERSEÇÃO entre o
 * expediente atual e o proposto ao reagendar. A garantia central: ele lê a hora LOCAL do
 * tenant embutida no ISO — o resultado NÃO pode depender do fuso de quem roda o teste.
 */

// 2026-07-09 é uma QUINTA-feira. ISO no fuso do tenant (-03:00).
const QUINTA_09H = "2026-07-09T09:00:00-03:00";
const comercial = (horaInicio: string, horaFim: string) => [
  { diaSemana: "quinta" as const, horaInicio, horaFim }
];

describe("faixasCobrem (0017)", () => {
  it("atendimento inteiramente dentro da faixa → true", () => {
    expect(faixasCobrem(comercial("08:00", "18:00"), QUINTA_09H, 60)).toBe(true);
  });

  it("borda exata: terminar no fim da faixa cobre; passar um minuto não", () => {
    expect(faixasCobrem(comercial("09:00", "10:00"), QUINTA_09H, 60)).toBe(true);
    expect(faixasCobrem(comercial("09:00", "10:00"), QUINTA_09H, 61)).toBe(false);
  });

  it("começar antes do início da faixa → false", () => {
    expect(faixasCobrem(comercial("09:30", "18:00"), QUINTA_09H, 30)).toBe(false);
  });

  it("faixa existe, mas noutro dia da semana → false", () => {
    const sexta = [{ diaSemana: "sexta" as const, horaInicio: "08:00", horaFim: "18:00" }];
    expect(faixasCobrem(sexta, QUINTA_09H, 60)).toBe(false);
  });

  it("dois turnos: atendimento que cai na pausa do almoço → false", () => {
    const doisTurnos = [
      { diaSemana: "quinta" as const, horaInicio: "08:00", horaFim: "12:00" },
      { diaSemana: "quinta" as const, horaInicio: "13:00", horaFim: "18:00" }
    ];
    // 11:30 + 60min = 12:30 → não cabe inteiro em nenhum dos dois turnos.
    expect(faixasCobrem(doisTurnos, "2026-07-09T11:30:00-03:00", 60)).toBe(false);
    // 13:00 + 60min cabe no turno da tarde.
    expect(faixasCobrem(doisTurnos, "2026-07-09T13:00:00-03:00", 60)).toBe(true);
  });

  it("atendimento que cruzaria a meia-noite → false", () => {
    expect(faixasCobrem(comercial("08:00", "23:59"), "2026-07-09T23:30:00-03:00", 60)).toBe(
      false
    );
  });

  it("lista de faixas vazia (dia fechado) → false", () => {
    expect(faixasCobrem([], QUINTA_09H, 30)).toBe(false);
  });

  it("duração inválida ou zero → false", () => {
    expect(faixasCobrem(comercial("08:00", "18:00"), QUINTA_09H, 0)).toBe(false);
    expect(faixasCobrem(comercial("08:00", "18:00"), QUINTA_09H, Number.NaN)).toBe(false);
  });

  it("ISO malformado → false (nunca lança)", () => {
    expect(faixasCobrem(comercial("08:00", "18:00"), "amanhã de manhã", 30)).toBe(false);
  });

  it("vale a hora LOCAL do ISO, não o instante UTC", () => {
    // Mesmo instante, escrito em dois offsets: 09:00-03:00 === 12:00+00:00.
    const faixaManha = comercial("08:00", "10:00");
    expect(faixasCobrem(faixaManha, QUINTA_09H, 60)).toBe(true);
    expect(faixasCobrem(faixaManha, "2026-07-09T12:00:00+00:00", 60)).toBe(false);
  });

  it("o dia da semana sai do dia civil do ISO (domingo e sábado inclusive)", () => {
    const domingo = [{ diaSemana: "domingo" as const, horaInicio: "08:00", horaFim: "18:00" }];
    // 2026-07-12 é domingo; 2026-07-11 é sábado.
    expect(faixasCobrem(domingo, "2026-07-12T09:00:00-03:00", 60)).toBe(true);
    expect(faixasCobrem(domingo, "2026-07-11T09:00:00-03:00", 60)).toBe(false);
  });
});

describe("teto de faixas do expediente (0017)", () => {
  // Faixas DISTINTAS (0021: o expediente gravado não pode ter sobreposição): cada dia da semana
  // recebe turnos de 1 h em sequência, então o teto é o único motivo de recusa aqui.
  const DIAS = ["domingo", "segunda", "terca", "quarta", "quinta", "sexta", "sabado"] as const;
  const hh = (h: number) => `${String(h).padStart(2, "0")}:00`;
  const muitas = (n: number) =>
    Array.from({ length: n }, (_, i) => ({
      diaSemana: DIAS[i % 7]!,
      horaInicio: hh(6 + Math.floor(i / 7)),
      horaFim: hh(7 + Math.floor(i / 7))
    }));

  it("um expediente real passa nos dois schemas", () => {
    // 7 dias × 2 turnos — bem abaixo do teto.
    expect(() => DefinirDisponibilidadeInput.parse({ faixas: muitas(14) })).not.toThrow();
    expect(() =>
      ImpactoExpedienteInput.parse({ profissionalId: null, faixas: muitas(14) })
    ).not.toThrow();
  });

  it("passar do teto é rejeitado — na LEITURA e na GRAVAÇÃO", () => {
    const acima = muitas(MAX_FAIXAS_EXPEDIENTE + 1);
    expect(() => DefinirDisponibilidadeInput.parse({ faixas: acima })).toThrow();
    expect(() =>
      ImpactoExpedienteInput.parse({ profissionalId: null, faixas: acima })
    ).toThrow();
  });

  it("profissionalId null (expediente geral) é válido; string qualquer não", () => {
    expect(() => ImpactoExpedienteInput.parse({ profissionalId: null, faixas: [] })).not.toThrow();
    expect(() =>
      ImpactoExpedienteInput.parse({ profissionalId: "geral", faixas: [] })
    ).toThrow();
  });
});

describe("expediente sem sobreposição na gravação (0021, #83)", () => {
  const f = (diaSemana: "segunda" | "terca", horaInicio: string, horaFim: string) => ({
    diaSemana,
    horaInicio,
    horaFim
  });
  const grava = (faixas: ReturnType<typeof f>[]) =>
    DefinirDisponibilidadeInput.safeParse({ faixas }).success;

  it("faixas que se cruzam no mesmo dia são recusadas", () => {
    expect(grava([f("segunda", "08:00", "12:00"), f("segunda", "10:00", "14:00")])).toBe(false);
  });

  it("faixa contida em outra é recusada", () => {
    expect(grava([f("segunda", "08:00", "18:00"), f("segunda", "09:00", "10:00")])).toBe(false);
  });

  it("faixas encostadas são dois turnos legítimos", () => {
    expect(grava([f("segunda", "08:00", "12:00"), f("segunda", "12:00", "18:00")])).toBe(true);
  });

  it("o mesmo horário em dias diferentes não é sobreposição", () => {
    expect(grava([f("segunda", "08:00", "12:00"), f("terca", "10:00", "14:00")])).toBe(true);
  });

  it("a ordem de entrada não muda o resultado", () => {
    const cruzadas = [
      f("terca", "13:00", "15:00"),
      f("segunda", "14:00", "18:00"),
      f("terca", "08:00", "12:00"),
      f("segunda", "08:00", "15:00")
    ];
    expect(faixasSobrepostas(cruzadas)).toBe(true);
    expect(faixasSobrepostas([...cruzadas].reverse())).toBe(true);
    expect(grava(cruzadas)).toBe(false);
  });

  it("a mensagem é leiga", () => {
    const r = DefinirDisponibilidadeInput.safeParse({
      faixas: [f("segunda", "08:00", "12:00"), f("segunda", "11:00", "13:00")]
    });
    expect(r.error?.issues[0]?.message).toBe("Há turnos que se sobrepõem no mesmo dia.");
  });

  it("a prévia do impacto (leitura) continua aceitando, para o painel poder reenviar o gravado", () => {
    const sobrepostas = [f("segunda", "08:00", "12:00"), f("segunda", "10:00", "14:00")];
    expect(
      ImpactoExpedienteInput.safeParse({ profissionalId: null, faixas: sobrepostas }).success
    ).toBe(true);
  });
});

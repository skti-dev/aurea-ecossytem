import { describe, expect, it } from "vitest";
import { itemQueColide, quandoDoItem } from "./carrinho";
import { diaLongo } from "./format";

/** Itens do carrinho no fuso do tenant (-03:00), como o servidor os manda. */
const ANA = { id: "20000000-0000-4000-8000-0000000000aa" };
const BIA = { id: "20000000-0000-4000-8000-0000000000bb" };
const corte = {
  servico: { nome: "Corte" },
  profissional: ANA,
  inicio: "2026-07-10T14:00:00.000-03:00",
  fim: "2026-07-10T14:30:00.000-03:00"
};
const barba = {
  servico: { nome: "Barba" },
  profissional: BIA,
  inicio: "2026-07-10T16:00:00.000-03:00",
  fim: "2026-07-10T17:00:00.000-03:00"
};
const horario = (inicio: string, fim: string, profissional = ANA) => ({
  inicio: `2026-07-10T${inicio}:00.000-03:00`,
  fim: `2026-07-10T${fim}:00.000-03:00`,
  profissional
});

describe("itemQueColide (0022)", () => {
  it("horário que se sobrepõe a um item devolve esse item", () => {
    expect(itemQueColide(horario("14:15", "15:15"), [corte, barba], false)).toBe(corte);
    expect(itemQueColide(horario("16:30", "17:00"), [corte, barba], false)).toBe(barba);
  });

  it("horário que contém o item inteiro também colide", () => {
    expect(itemQueColide(horario("13:00", "15:00"), [corte], false)).toBe(corte);
  });

  it("encostar não é sobrepor, dos dois lados", () => {
    expect(itemQueColide(horario("14:30", "15:30"), [corte], false)).toBeUndefined();
    expect(itemQueColide(horario("13:00", "14:00"), [corte], false)).toBeUndefined();
  });

  it("carrinho vazio nunca colide", () => {
    expect(itemQueColide(horario("14:00", "14:30"), [], false)).toBeUndefined();
  });

  it("compara por instante, não por texto: o mesmo instante com outro offset colide", () => {
    // 14:00-03:00 é 17:00Z.
    expect(
      itemQueColide(
        { inicio: "2026-07-10T17:10:00.000Z", fim: "2026-07-10T17:40:00.000Z", profissional: ANA },
        [corte],
        false
      )
    ).toBe(corte);
  });
});

describe("itemQueColide com atendimento simultâneo (0049)", () => {
  it("sem a opção, horário de OUTRO profissional que sobrepõe colide (regra da 0022)", () => {
    expect(itemQueColide(horario("14:00", "14:30", BIA), [corte], false)).toBe(corte);
  });

  it("com a opção, horário de OUTRO profissional no mesmo instante NÃO colide", () => {
    expect(itemQueColide(horario("14:00", "14:30", BIA), [corte], true)).toBeUndefined();
  });

  it("com a opção, o MESMO profissional sobreposto colide", () => {
    expect(itemQueColide(horario("14:15", "14:45", ANA), [corte, barba], true)).toBe(corte);
  });

  it("com a opção, encostar com o mesmo profissional não colide", () => {
    expect(itemQueColide(horario("14:30", "15:00", ANA), [corte], true)).toBeUndefined();
  });
});

describe("quandoDoItem (0022)", () => {
  it("usa o dia no formato do carrinho e as horas do próprio slot, no fuso do tenant", () => {
    expect(quandoDoItem(corte)).toBe(`para ${diaLongo("2026-07-10")} - 14:00 às 14:30`);
  });

  it("a hora de fim é a do slot, sem conta de hora local", () => {
    // Um fim que não é início + duração de nenhum jeito "redondo": a tela mostra o que veio.
    const item = { ...corte, fim: "2026-07-10T15:07:00.000-03:00" };
    expect(quandoDoItem(item)).toContain("14:00 às 15:07");
  });
});

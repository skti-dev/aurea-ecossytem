import { describe, expect, it } from "vitest";
import { quandoDaReserva, rotuloDiaCivil } from "./horario";

describe("[core/0048] quandoDaReserva (subtítulo do detalhe)", () => {
  const dia = rotuloDiaCivil("2026-11-16");

  it("um item: o dia e o intervalo dele", () => {
    expect(quandoDaReserva([{ inicio: "2026-11-16T10:20:00-03:00", fim: "2026-11-16T11:30:00-03:00" }])).toBe(
      `${dia} · 10:20–11:30`
    );
  });

  it("vários itens fora de ordem: do menor início ao maior fim", () => {
    expect(
      quandoDaReserva([
        { inicio: "2026-11-16T11:00:00-03:00", fim: "2026-11-16T11:40:00-03:00" },
        { inicio: "2026-11-16T09:40:00-03:00", fim: "2026-11-16T10:20:00-03:00" },
        // simultâneo, termina por último
        { inicio: "2026-11-16T10:00:00-03:00", fim: "2026-11-16T12:10:00-03:00" }
      ])
    ).toBe(`${dia} · 09:40–12:10`);
  });

  it("sem itens ⇒ nada", () => {
    expect(quandoDaReserva([])).toBeUndefined();
  });
});

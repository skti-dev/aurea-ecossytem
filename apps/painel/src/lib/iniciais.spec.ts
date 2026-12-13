import { describe, expect, it } from "vitest";
import { iniciaisDe } from "./iniciais";

describe("[core/0048] iniciaisDe", () => {
  it.each([
    ["Studio Lume", "SL"],
    ["Bruno Alves Pereira", "BA"],
    ["Ana", "A"],
    ["  Patrícia   Gomes  ", "PG"],
    ["Studio de Beleza", "SB"],
    ["Casa da Ótica", "CÓ"],
    ["édson ávila", "ÉÁ"],
    ["de", "D"],
    ["", ""],
    [null, ""],
    [undefined, ""]
  ])("%j ⇒ %j", (nome, esperado) => {
    expect(iniciaisDe(nome)).toBe(esperado);
  });
});

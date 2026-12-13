import { describe, expect, it } from "vitest";
import { limparCodigo } from "./codigoAcesso";

describe("limparCodigo (0023)", () => {
  it.each([
    ["123456", "123456"],
    ["123 456", "123456"],
    ["123456 ", "123456"],
    [" 123456\n", "123456"],
    ["1a2b3c4d5e6f7", "123456"],
    ["1234567", "123456"],
    ["000123", "000123"],
    ["", ""]
  ])("%j → %j", (bruto, limpo) => {
    expect(limparCodigo(bruto)).toBe(limpo);
  });
});

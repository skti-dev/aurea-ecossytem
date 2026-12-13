import { describe, expect, it } from "vitest";
import { separarE164 } from "./telefone";

/** 0023 (D12): o telefone lembrado volta ao campo no país certo, ou não volta. */
describe("separarE164", () => {
  it.each([
    ["+5511987654321", { iso: "BR", nacional: "11987654321" }],
    ["+551133334444", { iso: "BR", nacional: "1133334444" }],
    ["+351912345678", { iso: "PT", nacional: "912345678" }],
    ["+12125550123", { iso: "US", nacional: "2125550123" }],
    ["+59891234567", { iso: "UY", nacional: "91234567" }]
  ])("%s", (valor, esperado) => {
    expect(separarE164(valor)).toEqual(esperado);
  });

  it.each([null, undefined, "", "5511987654321", "+81312345678", "+55119", "+55 11 98765-4321"])(
    "sem casar (%j) → null, e o campo fica vazio",
    (valor) => {
      expect(separarE164(valor)).toBeNull();
    }
  );
});

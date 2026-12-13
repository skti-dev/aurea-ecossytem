import { describe, expect, it } from "vitest";
import { tokenReservaValido } from "./token";

/** 0021: a página da reserva só busca token no formato exato do gerador da api. */
describe("tokenReservaValido", () => {
  const VALIDO = "AbCdEfGhIjKlMnOpQrStUvWxYz01_-89";

  it("aceita o formato do gerador (32 caracteres base64url)", () => {
    expect(tokenReservaValido(VALIDO)).toBe(true);
  });

  it.each([
    ["vazio (rota sem token)", ""],
    ["31 caracteres (link cortado)", VALIDO.slice(1)],
    ["33 caracteres", `${VALIDO}A`],
    ["pontuação colada ao fim (cópia de e-mail)", `${VALIDO.slice(1)}.`],
    ["travessia", `${VALIDO.slice(6)}..%2F.`],
    ["barra invertida", `${VALIDO.slice(1)}\\`]
  ])("recusa %s", (_rotulo, token) => {
    expect(tokenReservaValido(token)).toBe(false);
  });
});

import { describe, it, expect } from "vitest";
import { LoginInput } from "./index.js";

/** Core/0030: o login normaliza o e-mail como o cadastro grava — sem isso a maiúscula dava "Credenciais inválidas". */
describe("LoginInput — e-mail normalizado (core/0030)", () => {
  it("tira os espaços das pontas e põe em minúsculas", () => {
    expect(LoginInput.parse({ email: "  Dono@X.Co ", senha: "x" }).email).toBe("dono@x.co");
    expect(LoginInput.parse({ email: "DONO@X.CO\t", senha: "x" }).email).toBe("dono@x.co");
  });

  it("não mexe na senha", () => {
    expect(LoginInput.parse({ email: "dono@x.co", senha: " Senha " }).senha).toBe(" Senha ");
  });

  it("recusa o que não é e-mail depois do trim", () => {
    expect(LoginInput.safeParse({ email: "   ", senha: "x" }).success).toBe(false);
    expect(LoginInput.safeParse({ email: "nao-e-email", senha: "x" }).success).toBe(false);
  });

  /**
   * ⚠️ Trava uma consequência da ordem, não um desejo: o `toLowerCase` roda antes do `email()`, então o sinal Kelvin
   * vira "k" ASCII e passa. Cai na mesma conta que o texto ASCII e ainda exige a senha (guard da 0030, G2). O espaço de
   * largura zero não é cortado pelo `trim` e segue recusado.
   */
  it("sinal Kelvin vira k; espaço de largura zero segue recusado", () => {
    expect(LoginInput.parse({ email: "\u212Aarina@x.co", senha: "x" }).email).toBe("karina@x.co");
    expect(LoginInput.safeParse({ email: "\u200Bdono@x.co", senha: "x" }).success).toBe(false);
  });
});

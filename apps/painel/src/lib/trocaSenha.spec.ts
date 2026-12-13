import { describe, it, expect } from "vitest";
import { campoDoErroTrocaSenha } from "./trocaSenha";

describe("campoDoErroTrocaSenha (core/0021)", () => {
  it("senha atual errada vai para o campo da senha atual", () => {
    expect(campoDoErroTrocaSenha("SENHA_ATUAL_INCORRETA")).toBe("senhaAtual");
  });

  it("senha nova recusada (igual à atual ou pela regra de contexto) vai para a senha nova", () => {
    expect(campoDoErroTrocaSenha("SENHA_IGUAL_A_ATUAL")).toBe("senha");
    expect(campoDoErroTrocaSenha("SENHA_FRACA")).toBe("senha");
  });

  it("limite, sessão, corrida e rede não são erro de campo (só toast)", () => {
    for (const codigo of ["RATE_LIMITED", "SESSAO_DIVERGENTE", "SENHA_ALTERADA_AGORA", undefined]) {
      expect(campoDoErroTrocaSenha(codigo)).toBeUndefined();
    }
  });
});

import { describe, it, expect } from "vitest";
import { descartePossivel, destinoDoErroConfirmacao } from "./confirmarCadastro";

describe("destinoDoErroConfirmacao (core/0027)", () => {
  it("senha que não é a do cadastro vai para o campo — o link continua valendo", () => {
    expect(destinoDoErroConfirmacao("SENHA_CADASTRO_INCORRETA", 400)).toBe("campo");
  });

  it("link inválido, nome recusado, conta já existente, teto de tentativas e contrato velho vão para a tela", () => {
    for (const codigo of ["TOKEN_INVALIDO", "NOME_INVALIDO", "EMAIL_IN_USE", "RATE_LIMITED", "VALIDATION_ERROR"]) {
      expect(destinoDoErroConfirmacao(codigo, 400)).toBe("tela");
    }
  });

  it("sem resposta ou servidor fora é passageiro: só o toast, o formulário fica", () => {
    expect(destinoDoErroConfirmacao(undefined, undefined)).toBe("toast");
    expect(destinoDoErroConfirmacao(undefined, 503)).toBe("toast");
    expect(destinoDoErroConfirmacao("SERVICO_INDISPONIVEL", 503)).toBe("toast");
  });
});

describe("descartePossivel (core/0027)", () => {
  it("depois do teto de senhas erradas o link ainda descarta (o descarte não compara senha)", () => {
    expect(descartePossivel("RATE_LIMITED")).toBe(true);
  });

  it("link inválido ou já usado não descarta nada", () => {
    expect(descartePossivel("TOKEN_INVALIDO")).toBe(false);
    expect(descartePossivel("EMAIL_IN_USE")).toBe(false);
  });
});

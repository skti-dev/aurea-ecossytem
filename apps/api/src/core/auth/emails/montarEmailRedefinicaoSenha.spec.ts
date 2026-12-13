import { describe, it, expect } from "vitest";
import { HORAS_VALIDADE_REDEFINICAO } from "@aurea/contracts";
import { montarEmailRedefinicaoSenha } from "./montarEmailRedefinicaoSenha";

const LINK = "https://seabratech-painel.exemplo.dev/redefinir-senha?token=abc123";

describe("montarEmailRedefinicaoSenha", () => {
  it("põe o link no TEXTO e no HTML — quem bloqueia HTML não pode ficar sem caminho", () => {
    const { texto, html } = montarEmailRedefinicaoSenha({ nome: "José da Silva", link: LINK });

    expect(texto).toContain(LINK);
    expect(html).toContain(LINK);
  });

  it("diz o prazo e que o link é de uso único", () => {
    const { texto } = montarEmailRedefinicaoSenha({ nome: "José", link: LINK });

    expect(texto).toContain(HORAS_VALIDADE_REDEFINICAO === 1 ? "1 hora" : "horas");
    expect(texto).toContain("uma vez");
  });

  it("orienta quem não pediu, dizendo que a senha continua a mesma", () => {
    const { texto } = montarEmailRedefinicaoSenha({ nome: "José", link: LINK });

    expect(texto).toContain("Se não foi você");
    expect(texto).toContain("sua senha continua a mesma");
  });

  /**
   * O assunto aparece em notificação de tela bloqueada. Ninguém precisa ler ali o nome do
   * negócio de quem esqueceu a senha — nem o endereço de destino, que quem recebe já sabe.
   */
  it("o assunto não carrega dado da conta nem do tenant", () => {
    const { assunto } = montarEmailRedefinicaoSenha({ nome: "José da Silva", link: LINK });

    expect(assunto).toBe("Redefinir sua senha do Aurea");
    expect(assunto).not.toContain("José");
  });

  it("não repete o endereço de destino no corpo", () => {
    const { texto, html } = montarEmailRedefinicaoSenha({ nome: "José", link: LINK });

    expect(texto).not.toContain("@");
    expect(html).not.toContain("ze@barbearia.com");
  });

  /** O nome vem de um cadastro público e anônimo — sem escape, viajaria dentro do nosso HTML. */
  it("escapa o nome no HTML", () => {
    const { html } = montarEmailRedefinicaoSenha({
      nome: '<script>alert("x")</script>',
      link: LINK
    });

    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
  });

  it("é função pura: mesma entrada, mesma saída", () => {
    const a = montarEmailRedefinicaoSenha({ nome: "José", link: LINK });
    const b = montarEmailRedefinicaoSenha({ nome: "José", link: LINK });

    expect(a).toEqual(b);
  });
});

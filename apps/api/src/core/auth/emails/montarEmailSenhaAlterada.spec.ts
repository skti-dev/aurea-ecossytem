import { describe, it, expect } from "vitest";
import { montarEmailSenhaAlterada } from "./montarEmailSenhaAlterada";

const LINK = "https://painel.exemplo.com/esqueci-senha";

describe("montarEmailSenhaAlterada (core/0021, #42)", () => {
  it("troca logado: diz o caminho, a desconexão e oferece redefinir", () => {
    const { assunto, texto, html } = montarEmailSenhaAlterada({
      nome: "Zé",
      via: "troca",
      linkRedefinir: LINK
    });

    expect(assunto).toBe("Sua senha do Aurea foi alterada");
    expect(texto).toContain("pela tela Conta do painel");
    expect(texto).toContain("Os outros aparelhos");
    expect(texto).toContain("Não foi você? Redefina a senha agora:");
    expect(texto).toContain(LINK);
    expect(html).toContain(`href="${LINK}"`);
    // O parágrafo de proteger o e-mail é só do caminho da redefinição.
    expect(texto).not.toContain("troque a senha do seu e-mail");
  });

  it("redefinição: manda proteger o e-mail primeiro", () => {
    const { texto, html } = montarEmailSenhaAlterada({
      nome: "Zé",
      via: "redefinicao",
      linkRedefinir: LINK
    });

    expect(texto).toContain("por um link de redefinição enviado a este e-mail");
    expect(texto).toContain("Todos os aparelhos");
    expect(texto).toContain("troque a senha do seu e-mail antes");
    expect(html).toContain("troque a senha do seu e-mail antes");
  });

  it("escapa o nome no HTML (veio de cadastro público)", () => {
    const { html } = montarEmailSenhaAlterada({
      nome: '<script>alert("x")</script>',
      via: "troca",
      linkRedefinir: LINK
    });

    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
  });

  it("não traz horário, IP nem nome de estabelecimento no assunto", () => {
    const { assunto, texto } = montarEmailSenhaAlterada({
      nome: "Zé",
      via: "troca",
      linkRedefinir: LINK
    });

    expect(texto).not.toMatch(/\d{1,2}:\d{2}/);
    expect(texto).not.toMatch(/\bIP\b/);
    expect(assunto).not.toMatch(/barbearia|estabelecimento/i);
  });
});

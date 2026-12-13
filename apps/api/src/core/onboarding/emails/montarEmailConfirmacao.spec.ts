import { describe, expect, it } from "vitest";
import { AVISO_SENHA, montarEmailConfirmacao } from "./montarEmailConfirmacao";

/**
 * O e-mail de confirmação não carrega texto de quem fez o cadastro (core/0027, D9 — achado G1 do `invariantes-guard`).
 *
 * O teste de ponta a ponta (o nome do atacante não chega à caixa da vítima) está em
 * `cadastroPendente.tomada.http.spec.ts`; aqui fica o render isolado.
 */
describe("montarEmailConfirmacao", () => {
  const LINK = "https://painel.exemplo.com/confirmar-cadastro?token=abc&x=<y>";

  it("leva o aviso contra a senha \"provisória\" no texto e no HTML", () => {
    const { texto, html } = montarEmailConfirmacao({ link: LINK });

    expect(texto).toContain(AVISO_SENHA);
    expect(html).toContain(AVISO_SENHA);
  });

  it("leva o link nos dois formatos, escapado no HTML", () => {
    const { texto, html } = montarEmailConfirmacao({ link: LINK });

    expect(texto).toContain(LINK);
    expect(html).not.toContain("<y>");
    expect(html).toContain("&lt;y&gt;");
  });

  it("o assunto é fixo", () => {
    expect(montarEmailConfirmacao({ link: LINK }).assunto).toBe("Confirme seu e-mail para ativar o Aurea");
  });

  it("não aceita mais nome nem estabelecimento — passar um não muda nada no conteúdo", () => {
    const comExtra = montarEmailConfirmacao({ link: LINK, nome: "XPTO senha 123" } as never);

    expect(JSON.stringify(comExtra)).not.toContain("XPTO");
    expect(comExtra).toEqual(montarEmailConfirmacao({ link: LINK }));
  });
});

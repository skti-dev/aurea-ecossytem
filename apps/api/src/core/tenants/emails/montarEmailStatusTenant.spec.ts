import { describe, expect, it } from "vitest";
import { montarEmailReativacao, montarEmailSuspensao } from "./montarEmailStatusTenant";

const BASE = { nome: "Zé", estabelecimento: "Barbearia do Zé", suporte: "suporte@seabra.tech" };

describe("core/0035 — e-mail de suspensão (D6)", () => {
  it.each([
    ["a_pedido", "foi suspenso no Aurea a seu pedido."],
    ["pendencia", "foi suspenso no Aurea por uma pendência na conta."],
    ["termos", "foi suspenso no Aurea por uso em desacordo com os termos de uso do Aurea."]
  ] as const)("categoria `%s` ⇒ a frase do lojista", (categoria, frase) => {
    const e = montarEmailSuspensao({ ...BASE, categoria });
    expect(e.texto).toContain(`O estabelecimento Barbearia do Zé ${frase}`);
    expect(e.html).toContain(frase);
  });

  it("diz o efeito sem prometer além da pausa (C8)", () => {
    const e = montarEmailSuspensao({ ...BASE, categoria: "termos" });
    expect(e.texto).toContain("as cobranças da sua assinatura ficam pausadas");
    expect(e.texto).not.toContain("nada é cobrado");
  });

  it("o contato é o suporte: Reply-To e escrito no texto", () => {
    const e = montarEmailSuspensao({ ...BASE, categoria: "pendencia" });
    expect(e.responderPara).toBe("suporte@seabra.tech");
    expect(e.texto).toContain("responda este e-mail ou escreva para suporte@seabra.tech");
  });

  it("não aceita o motivo livre da trilha (o tipo nem tem o campo)", () => {
    const entrada = { ...BASE, categoria: "termos" as const, motivo: "fraude confirmada" };
    // `motivo` não existe na entrada, de propósito: mesmo chegando de carona num objeto, não é lido.
    const e = montarEmailSuspensao(entrada);
    expect(e.texto).not.toContain("fraude");
    expect(e.html).not.toContain("fraude");
  });

  it("assunto sem o nome do estabelecimento e sem horário no corpo", () => {
    const e = montarEmailSuspensao({ ...BASE, categoria: "a_pedido" });
    expect(e.assunto).toBe("Seu estabelecimento no Aurea foi suspenso");
    expect(e.texto).not.toMatch(/\d{1,2}:\d{2}/);
  });

  it("escapa nome e estabelecimento no HTML", () => {
    const e = montarEmailSuspensao({
      ...BASE,
      nome: "<b>Zé</b>",
      estabelecimento: "Bar & <script>",
      categoria: "termos"
    });
    expect(e.html).not.toContain("<script>");
    expect(e.html).toContain("Bar &amp; &lt;script&gt;");
    expect(e.html).toContain("&lt;b&gt;Zé&lt;/b&gt;");
  });
});

describe("core/0035 — e-mail de reativação", () => {
  it("diz que voltou e que a cobrança volta a partir de hoje (E1)", () => {
    const e = montarEmailReativacao(BASE);
    expect(e.assunto).toBe("Seu estabelecimento voltou ao ar no Aurea");
    expect(e.texto).toContain("O estabelecimento Barbearia do Zé foi reativado.");
    expect(e.texto).toContain("a cobrança volta a partir de hoje");
    expect(e.texto).toContain("ficou suspenso não é cobrado");
    expect(e.responderPara).toBe("suporte@seabra.tech");
  });
});

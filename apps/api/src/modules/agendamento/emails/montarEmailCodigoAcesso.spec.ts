import { describe, it, expect } from "vitest";
import { montarEmailCodigoAcesso } from "./montarEmailCodigoAcesso";

describe("montarEmailCodigoAcesso (0023, D9)", () => {
  it("assunto fixo; texto e HTML com o código e a validade", () => {
    const e = montarEmailCodigoAcesso({ codigo: "012345" });
    expect(e.assunto).toBe("Seu código de acesso");
    for (const corpo of [e.texto, e.html]) {
      expect(corpo).toContain("012345");
      expect(corpo).toContain("10 minutos");
      expect(corpo).toContain("Se não foi você");
    }
  });

  it("o código não vai no assunto (aparece em notificação de tela bloqueada)", () => {
    expect(montarEmailCodigoAcesso({ codigo: "987654" }).assunto).not.toContain("987654");
  });

  it.each(["12345", "abcdef", "<b>12</b>", "123456\nClique"])(
    "lança com código fora do formato (%j): ele entra no HTML sem escape",
    (codigo) => {
      expect(() => montarEmailCodigoAcesso({ codigo })).toThrow();
    }
  );

  it("não aceita texto de terceiros: a assinatura só tem o código (#96)", () => {
    // @ts-expect-error — `nomeEstabelecimento` não existe na assinatura, de propósito.
    const e = montarEmailCodigoAcesso({ codigo: "123456", nomeEstabelecimento: "Clique aqui" });
    expect(e.texto).not.toContain("Clique aqui");
    expect(e.html).not.toContain("Clique aqui");
  });
});

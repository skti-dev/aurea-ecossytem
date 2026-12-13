import { describe, expect, it } from "vitest";
import { pedeRecomecar, textoDoErro, travaTentativas } from "./textosErro.js";

/** Monta um erro no formato que o axios entrega. */
const erroApi = (status: number, code?: string, message?: string) => ({
  response: { status, data: { code, message } }
});

describe("textoDoErro", () => {
  describe("os dois 429 — o ponto do arquivo", () => {
    it("`ADMIN_BLOQUEADO` fala da CONTA e diz os 15 minutos", () => {
      const texto = textoDoErro(erroApi(429, "ADMIN_BLOQUEADO"));
      expect(texto).toContain("conta");
      expect(texto).toContain("15 minutos");
    });

    it("`RATE_LIMITED` fala das TENTATIVAS e diz os 15 minutos", () => {
      const texto = textoDoErro(erroApi(429, "RATE_LIMITED"));
      expect(texto).toContain("15 minutos");
      expect(texto).toContain("5 tentativas");
    });

    it("os dois textos são DIFERENTES — mapear por status juntaria coisas opostas", () => {
      // Um diz "sua conta travou", o outro diz "este computador tentou demais". Confundi-los
      // manda a pessoa procurar um problema de conta que não existe.
      expect(textoDoErro(erroApi(429, "ADMIN_BLOQUEADO"))).not.toBe(
        textoDoErro(erroApi(429, "RATE_LIMITED"))
      );
    });

    it("o texto do rate-limit substitui o da api, que não diz prazo nenhum", () => {
      const texto = textoDoErro(
        erroApi(429, "RATE_LIMITED", "Muitas tentativas. Tente novamente mais tarde.")
      );
      expect(texto).not.toContain("mais tarde");
      expect(texto).toContain("15 minutos");
    });

    it('diz "até 15 minutos": a janela é fixa, então o número é teto, não prazo', () => {
      expect(textoDoErro(erroApi(429, "RATE_LIMITED"))).toContain("Aguarde até 15 minutos");
    });
  });

  it("[core/0050] `STATUS_MUDOU` (409) diz que a tela estava velha, não que falhou", () => {
    const texto = textoDoErro(erroApi(409, "STATUS_MUDOU", "O status deste estabelecimento mudou."));
    expect(texto).toContain("desde que a tela foi aberta");
  });

  it("`ADMIN_INDISPONIVEL` (503) não parece api fora do ar", () => {
    const texto = textoDoErro(erroApi(503, "ADMIN_INDISPONIVEL"));
    expect(texto).toContain("não está configurada");
  });

  it("`VALIDATION_ERROR` cai na mensagem da api, que já é específica do campo", () => {
    expect(textoDoErro(erroApi(400, "VALIDATION_ERROR", "O código tem 6 dígitos."))).toBe(
      "O código tem 6 dígitos."
    );
  });

  it("erro sem resposta (rede) tem texto próprio, não o genérico", () => {
    expect(textoDoErro(new Error("Network Error"))).toContain("conexão");
  });

  it("code desconhecido cai na mensagem da api", () => {
    expect(textoDoErro(erroApi(418, "ALGO_NOVO", "Mensagem da api."))).toBe("Mensagem da api.");
  });
});

describe("o que cada erro faz com o formulário", () => {
  it("só `DESAFIO_INVALIDO` devolve ao passo da senha", () => {
    expect(pedeRecomecar(erroApi(401, "DESAFIO_INVALIDO"))).toBe(true);
    expect(pedeRecomecar(erroApi(401, "CODIGO_INVALIDO"))).toBe(false);
    expect(pedeRecomecar(erroApi(401, "INVALID_CREDENTIALS"))).toBe(false);
  });

  it("os dois 429 travam o campo; código errado não trava", () => {
    expect(travaTentativas(erroApi(429, "ADMIN_BLOQUEADO"))).toBe(true);
    expect(travaTentativas(erroApi(429, "RATE_LIMITED"))).toBe(true);
    expect(travaTentativas(erroApi(401, "CODIGO_INVALIDO"))).toBe(false);
  });
});

describe("[core/0043] textos da ressincronização", () => {
  it("`COBRANCA_INDISPONIVEL` fala do Stripe, não da frase do lojista", () => {
    const texto = textoDoErro(
      erroApi(502, "COBRANCA_INDISPONIVEL", "Não foi possível iniciar a cobrança agora. Tente novamente em instantes.")
    );
    expect(texto).toContain("Stripe");
    expect(texto).not.toContain("iniciar a cobrança");
  });
});


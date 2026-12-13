import { describe, it, expect } from "vitest";
// Pelo BARRIL RAIZ, de propósito: um nome que colidisse entre `core` e `agendamento` (os dois
// `export *` de `src/index.ts`) ficaria ambíguo e sumiria daqui.
import {
  CODIGO_ACESSO_DIGITOS,
  CodigoAcesso,
  ConsumidorPublico,
  DIAS_SESSAO_CONSUMIDOR,
  EmailConsumidor,
  EntrarConsumidorInput,
  MAX_ENTRADAS_POR_EMAIL_DIA,
  MAX_TENTATIVAS_CODIGO,
  MINUTOS_VALIDADE_CODIGO,
  SEGUNDOS_ENTRE_CODIGOS,
  SEGUNDOS_ENTRE_ENVIOS,
  SessaoConsumidorPublica,
  SolicitarCodigoInput
} from "../../index.js";

describe("Acesso do consumidor (0023) — contrato", () => {
  it("as constantes chegam pelo barril raiz, sem colidir com o core", () => {
    expect(CODIGO_ACESSO_DIGITOS).toBe(6);
    expect(MINUTOS_VALIDADE_CODIGO).toBe(10);
    expect(SEGUNDOS_ENTRE_CODIGOS).toBe(60);
    expect(MAX_TENTATIVAS_CODIGO).toBe(5);
    expect(MAX_ENTRADAS_POR_EMAIL_DIA).toBe(10);
    expect(DIAS_SESSAO_CONSUMIDOR).toBe(30);
    // O do core continua sendo o do core.
    expect(SEGUNDOS_ENTRE_ENVIOS).toBe(60);
  });

  describe("EmailConsumidor", () => {
    it("normaliza: apara e põe em minúsculas", () => {
      expect(EmailConsumidor.parse("  Ana@Exemplo.COM ")).toBe("ana@exemplo.com");
    });

    it("recusa o que não é e-mail e o que passa de 160 caracteres", () => {
      expect(EmailConsumidor.safeParse("ana").success).toBe(false);
      expect(EmailConsumidor.safeParse("").success).toBe(false);
      const longo = `${"a".repeat(150)}@exemplo.com`; // 162
      expect(EmailConsumidor.safeParse(longo).success).toBe(false);
    });
  });

  describe("CodigoAcesso", () => {
    it("aceita exatamente 6 dígitos, inclusive com zero à esquerda", () => {
      expect(CodigoAcesso.safeParse("000123").success).toBe(true);
      expect(CodigoAcesso.safeParse("987654").success).toBe(true);
    });

    it.each(["12345", "1234567", "12a456", " 123456", "123456 ", "123 456", "", "１２３４５６"])(
      "recusa %j",
      (valor) => {
        expect(CodigoAcesso.safeParse(valor).success).toBe(false);
      }
    );

    it("o regex acompanha CODIGO_ACESSO_DIGITOS", () => {
      expect(CodigoAcesso.safeParse("1".repeat(CODIGO_ACESSO_DIGITOS)).success).toBe(true);
      expect(CodigoAcesso.safeParse("1".repeat(CODIGO_ACESSO_DIGITOS + 1)).success).toBe(false);
    });
  });

  it("SolicitarCodigoInput recusa o honeypot preenchido", () => {
    expect(SolicitarCodigoInput.safeParse({ email: "a@b.com" }).success).toBe(true);
    expect(SolicitarCodigoInput.safeParse({ email: "a@b.com", website: "" }).success).toBe(true);
    expect(SolicitarCodigoInput.safeParse({ email: "a@b.com", website: "x" }).success).toBe(
      false
    );
  });

  it("EntrarConsumidorInput normaliza o e-mail e exige o código", () => {
    expect(EntrarConsumidorInput.parse({ email: "A@B.com", codigo: "123456" })).toEqual({
      email: "a@b.com",
      codigo: "123456"
    });
    expect(EntrarConsumidorInput.safeParse({ email: "a@b.com" }).success).toBe(false);
  });

  it("a sessão pública não carrega token", () => {
    const sessao = SessaoConsumidorPublica.parse({
      consumidor: { email: "a@b.com", nome: null, telefone: null },
      token: "não deveria sair"
    });
    expect(sessao).toEqual({ consumidor: { email: "a@b.com", nome: null, telefone: null } });
    expect(SessaoConsumidorPublica.parse({ consumidor: null })).toEqual({ consumidor: null });
    expect(ConsumidorPublico.safeParse({ email: "a@b.com" }).success).toBe(false);
  });
});

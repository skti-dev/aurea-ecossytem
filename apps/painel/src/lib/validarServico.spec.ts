import { describe, it, expect } from "vitest";
import {
  MAX_BUFFER_MIN,
  MAX_DURACAO_MIN,
  MAX_VALOR_CENTAVOS,
  MIN_DURACAO_MIN,
  ServicoInput
} from "@aurea/contracts";
import { erroDoServico, MAX_VALOR_REAIS } from "./validarServico";

const OK = { valorReais: 50, duracaoMin: 30 };

describe("erroDoServico (0021)", () => {
  it("serviço comum passa, com e sem intervalo", () => {
    expect(erroDoServico(OK)).toBeNull();
    expect(erroDoServico({ ...OK, bufferMin: 10 })).toBeNull();
  });

  it("intervalo vazio passa (usa o padrão do estabelecimento)", () => {
    expect(erroDoServico({ ...OK, bufferMin: undefined })).toBeNull();
    expect(erroDoServico({ ...OK, bufferMin: Number.NaN })).toBeNull();
  });

  it("os limites exatos passam", () => {
    expect(erroDoServico({ valorReais: 0, duracaoMin: MIN_DURACAO_MIN, bufferMin: 0 })).toBeNull();
    expect(
      erroDoServico({ valorReais: MAX_VALOR_REAIS, duracaoMin: MAX_DURACAO_MIN, bufferMin: MAX_BUFFER_MIN })
    ).toBeNull();
  });

  it("um passo além de cada limite recusa", () => {
    expect(erroDoServico({ ...OK, valorReais: -0.01 })).toMatch(/valor/);
    expect(erroDoServico({ ...OK, valorReais: MAX_VALOR_REAIS + 0.01 })).toMatch(/valor/);
    expect(erroDoServico({ ...OK, duracaoMin: MIN_DURACAO_MIN - 1 })).toMatch(/duração/);
    expect(erroDoServico({ ...OK, duracaoMin: MAX_DURACAO_MIN + 1 })).toMatch(/duração/);
    expect(erroDoServico({ ...OK, bufferMin: -1 })).toMatch(/intervalo/);
    expect(erroDoServico({ ...OK, bufferMin: MAX_BUFFER_MIN + 1 })).toMatch(/intervalo/);
  });

  it("campo vazio (NaN) no valor e na duração recusa", () => {
    expect(erroDoServico({ ...OK, valorReais: Number.NaN })).toMatch(/valor/);
    expect(erroDoServico({ ...OK, duracaoMin: Number.NaN })).toMatch(/duração/);
  });

  it("decimais: centavos passam, três casas não; duração e intervalo só inteiros", () => {
    expect(erroDoServico({ ...OK, valorReais: 0.29 })).toBeNull();
    expect(erroDoServico({ ...OK, valorReais: 19.99 })).toBeNull();
    expect(erroDoServico({ ...OK, valorReais: 10.005 })).toMatch(/duas casas/);
    expect(erroDoServico({ ...OK, duracaoMin: 30.5 })).toMatch(/duração/);
    expect(erroDoServico({ ...OK, bufferMin: 2.5 })).toMatch(/intervalo/);
  });

  it("as mensagens citam os limites do contrato", () => {
    expect(erroDoServico({ ...OK, duracaoMin: 1 })).toBe(
      `A duração vai de ${MIN_DURACAO_MIN} a ${MAX_DURACAO_MIN} minutos.`
    );
    expect(erroDoServico({ ...OK, valorReais: 2_000_000 })).toBe(
      "O valor vai de R$ 0,00 a R$ 1.000.000,00."
    );
  });

  it("o teto em reais é o mesmo do contrato, convertido como a tela converte", () => {
    expect(Math.round(MAX_VALOR_REAIS * 100)).toBe(MAX_VALOR_CENTAVOS);
  });

  it("o que passa aqui passa no contrato (a tela não promete o que a api recusa)", () => {
    for (const v of [
      { valorReais: 0, duracaoMin: MIN_DURACAO_MIN, bufferMin: 0 },
      { valorReais: MAX_VALOR_REAIS, duracaoMin: MAX_DURACAO_MIN, bufferMin: MAX_BUFFER_MIN },
      { valorReais: 0.29, duracaoMin: 45 }
    ]) {
      expect(erroDoServico(v)).toBeNull();
      const r = ServicoInput.safeParse({
        nome: "Corte",
        valorCentavos: Math.round(v.valorReais * 100),
        duracaoMin: v.duracaoMin,
        bufferMin: v.bufferMin
      });
      expect(r.success).toBe(true);
    }
  });
});

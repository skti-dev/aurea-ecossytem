import { describe, expect, it } from "vitest";
import { VALORES_FORMA, VARS_FORMA, varsDaForma } from "./forma.js";

describe("varsDaForma (core/0047)", () => {
  it("cada forma tem os seus raios", () => {
    expect(varsDaForma("reta")["--raio-lg"]).toBe("10px");
    expect(varsDaForma("suave")["--raio-lg"]).toBe("20px");
    expect(varsDaForma("redonda")["--raio-botao"]).toBe("999px");
  });

  it.each([undefined, null, "", "quadrada", "SUAVE", "4px; color: red", 3, {}])(
    "entrada %j vira suave (nada recebido chega ao CSS)",
    (entrada) => {
      expect(varsDaForma(entrada)).toEqual(varsDaForma("suave"));
    }
  );

  it("preenche exatamente as vars de VARS_FORMA, e todo valor é Npx", () => {
    for (const forma of Object.keys(VALORES_FORMA)) {
      const vars = varsDaForma(forma);
      expect(Object.keys(vars).sort()).toEqual([...VARS_FORMA].sort());
      for (const v of Object.values(vars)) expect(v).toMatch(/^\d+px$/);
    }
  });
});

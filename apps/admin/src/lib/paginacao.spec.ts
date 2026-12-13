import { describe, expect, it } from "vitest";
import { MAX_PAGINA_ADMIN, MAX_POR_PAGINA } from "@aurea/contracts";
import { passouDoTeto, ultimaPagina } from "./paginacao.js";

describe("[core/0043] paginação com o teto da api (#128)", () => {
  it("sem linhas, a última página é a 1 — nunca 0", () => {
    expect(ultimaPagina(0, 20)).toBe(1);
    expect(passouDoTeto(0, 20)).toBe(false);
  });

  it("total exato: a conta de sempre", () => {
    expect(ultimaPagina(40, 20)).toBe(2);
    expect(ultimaPagina(41, 20)).toBe(3);
  });

  it("exatamente no teto: alcança tudo, sem aviso", () => {
    const total = MAX_PAGINA_ADMIN * 20;
    expect(ultimaPagina(total, 20)).toBe(MAX_PAGINA_ADMIN);
    expect(passouDoTeto(total, 20)).toBe(false);
  });

  it("acima do teto: para no teto e avisa", () => {
    const total = MAX_PAGINA_ADMIN * 20 + 1;
    expect(ultimaPagina(total, 20)).toBe(MAX_PAGINA_ADMIN);
    expect(passouDoTeto(total, 20)).toBe(true);
  });

  it("com o `porPagina` máximo, o teto é o mesmo", () => {
    expect(ultimaPagina(MAX_PAGINA_ADMIN * MAX_POR_PAGINA + 5, MAX_POR_PAGINA)).toBe(MAX_PAGINA_ADMIN);
    expect(passouDoTeto(MAX_PAGINA_ADMIN * MAX_POR_PAGINA, MAX_POR_PAGINA)).toBe(false);
  });
});

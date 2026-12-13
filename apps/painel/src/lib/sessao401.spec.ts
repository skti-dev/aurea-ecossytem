import { describe, expect, it } from "vitest";
import { CODIGOS_SESSAO_ENCERRADA, motivoDo401, TEXTO_MOTIVO_SAIDA } from "./sessao401";

/** A decisão pura do `401` do painel (core/0038, T1). */
describe("motivoDo401", () => {
  it("os dois codes da allowlist dão o motivo", () => {
    expect(motivoDo401(401, "SESSAO_REVOGADA")).toBe("revogada");
    expect(motivoDo401(401, "UNAUTHENTICATED")).toBe("expirada");
  });

  it("o `401` do login (senha errada) não é sessão encerrada", () => {
    expect(motivoDo401(401, "INVALID_CREDENTIALS")).toBeNull();
  });

  it("allowlist: um code futuro de `401` não encerra nada", () => {
    expect(motivoDo401(401, "CODIGO_QUE_A_API_INVENTAR")).toBeNull();
  });

  it("sem code (o `500` genérico da api) não encerra", () => {
    expect(motivoDo401(401, undefined)).toBeNull();
  });

  it("decide pelo PAR: o code da lista com outro status não encerra", () => {
    expect(motivoDo401(403, "UNAUTHENTICATED")).toBeNull();
    expect(motivoDo401(409, "SESSAO_REVOGADA")).toBeNull();
  });

  it("sem status (a resposta nem chegou) não encerra — uma queda de rede não desloga ninguém", () => {
    expect(motivoDo401(undefined, "SESSAO_REVOGADA")).toBeNull();
  });

  it("a allowlist tem exatamente os dois, e cada motivo tem texto", () => {
    expect([...CODIGOS_SESSAO_ENCERRADA]).toEqual(["UNAUTHENTICATED", "SESSAO_REVOGADA"]);
    for (const code of CODIGOS_SESSAO_ENCERRADA) {
      const m = motivoDo401(401, code);
      expect(m).not.toBeNull();
      expect(TEXTO_MOTIVO_SAIDA[m!]).toMatch(/Entre de novo/);
    }
  });
});

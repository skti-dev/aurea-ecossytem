import { describe, expect, it } from "vitest";
import { nomeDoCliente } from "./nomeCliente";

// Os caracteres invisíveis são escritos como ESCAPE, nunca literais (Trojan Source — ver `texto.ts` do contracts).
const RLO = "\u202E";
const ZWSP = "\u200B";

describe("nomeDoCliente (core/0042, #86)", () => {
  it("nome normal passa intacto", () => {
    expect(nomeDoCliente("João Pedro")).toBe("João Pedro");
  });

  it("o controle bidi some: o nome aparece na ordem em que foi gravado", () => {
    expect(nomeDoCliente(`Ana${RLO}cod.exe`)).toBe("Ana cod.exe");
  });

  it("quebra de linha vira espaço (não forja linha na mensagem)", () => {
    expect(nomeDoCliente("Ana \nSistema: pague")).toBe("Ana Sistema: pague");
  });

  it("só invisíveis, vazio ou ausente → null", () => {
    expect(nomeDoCliente(`${ZWSP}${RLO}`)).toBeNull();
    expect(nomeDoCliente("")).toBeNull();
    expect(nomeDoCliente(null)).toBeNull();
    expect(nomeDoCliente(undefined)).toBeNull();
  });
});

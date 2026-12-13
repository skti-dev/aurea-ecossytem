import { describe, it, expect } from "vitest";
import { MAX_TEXTO_ANOTACAO } from "@aurea/contracts";
import {
  atingiuLimite,
  contadorAnotacao,
  rotuloVerTodas,
  rotuloAnotacao,
  textoAnotacaoValido,
  valorDaChave
} from "./anotacoesCliente";
import { rotuloDataCliente } from "./clientes";

const HOJE = new Date(2026, 10, 11);
const NOTA = { autorNome: "Ju", criadaEm: "2026-11-12T10:00:00.000-03:00", editadaEm: null };

describe("anotações do cliente (0045) — lógica da tela", () => {
  it("texto válido: aparado, de 1 até o teto", () => {
    expect(textoAnotacaoValido("Prefere a Ju.")).toBe(true);
    expect(textoAnotacaoValido("   ")).toBe(false);
    expect(textoAnotacaoValido("")).toBe(false);
    expect(textoAnotacaoValido(` ${"a".repeat(MAX_TEXTO_ANOTACAO)} `)).toBe(true);
    expect(textoAnotacaoValido("a".repeat(MAX_TEXTO_ANOTACAO + 1))).toBe(false);
  });

  it("rótulo: autor · dia, com '· editada' quando foi editada", () => {
    const dia = rotuloDataCliente(NOTA.criadaEm, HOJE);
    expect(rotuloAnotacao(NOTA, HOJE)).toBe(`Ju · ${dia}`);
    expect(rotuloAnotacao({ ...NOTA, editadaEm: "2026-11-12T11:00:00.000-03:00" }, HOJE)).toBe(`Ju · ${dia} · editada`);
  });

  it("rótulo: com o ano quando a nota não é do ano atual", () => {
    expect(rotuloAnotacao({ ...NOTA, criadaEm: "2025-03-04T10:00:00.000-03:00" }, HOJE)).toMatch(/de 2025$/);
  });

  it("Ver todas no quadro da agenda: só com mais de uma nota, contando as OUTRAS", () => {
    expect(rotuloVerTodas({ total: 1 })).toBeNull();
    expect(rotuloVerTodas({ total: 0 })).toBeNull();
    expect(rotuloVerTodas({ total: 2 })).toBe("Ver todas (+ 1 anotação)");
    expect(rotuloVerTodas({ total: 4 })).toBe("Ver todas (+ 3 anotações)");
  });

  it("limite de 50 e o contador", () => {
    expect(atingiuLimite(49)).toBe(false);
    expect(atingiuLimite(50)).toBe(true);
    expect(contadorAnotacao("  abc ")).toBe(`3/${MAX_TEXTO_ANOTACAO}`);
  });

  it("valor da chave: e-mail ou telefone", () => {
    expect(valorDaChave({ tipo: "email", email: "a@x.com" })).toBe("a@x.com");
    expect(valorDaChave({ tipo: "telefone", telefone: "+5521" })).toBe("+5521");
  });
});

import "reflect-metadata";
import { describe, expect, it } from "vitest";
import { MAX_NOME_REMETENTE, nomeParaRemetente, pareceEndereco } from "./textoComEndereco";
import { pareceEndereco as reexportado } from "./RenderizarAvisoEstabelecimentoService";

/** Caractere por código — nada de invisível literal no fonte (Trojan Source, ver `texto.ts`). */
const cp = (n: number) => String.fromCharCode(n);

describe("nomeParaRemetente (core/0037, D5 — G1 do invariantes-guard)", () => {
  it("nome comum passa como está", () => {
    expect(nomeParaRemetente("Barbearia do Zé")).toBe("Barbearia do Zé");
  });

  it("sem nome ⇒ undefined (o remetente de sempre)", () => {
    expect(nomeParaRemetente(null)).toBeUndefined();
    expect(nomeParaRemetente(undefined)).toBeUndefined();
    expect(nomeParaRemetente("")).toBeUndefined();
    expect(nomeParaRemetente(`${cp(0x200b)}${cp(0x2060)}`)).toBeUndefined();
  });

  it.each(["pix-banco.com", "Acesse www.golpe", "https://x", "fale@golpe.net"])(
    "nome com cara de endereço (%s) ⇒ undefined",
    (nome) => {
      expect(nomeParaRemetente(nome)).toBeUndefined();
    }
  );

  it("limpa controles e bidi antes de tudo", () => {
    expect(nomeParaRemetente(`Salão${cp(0x0a)}X${cp(0x202e)}`)).toBe("Salão X");
  });

  it(`corta em ${MAX_NOME_REMETENTE} pontos de código, sem partir emoji`, () => {
    const emoji = String.fromCodePoint(0x1f488); // poste de barbearia: 2 unidades UTF-16
    const nome = `${"a".repeat(MAX_NOME_REMETENTE - 1)}${emoji}${emoji}`;
    const r = nomeParaRemetente(nome)!;
    expect(Array.from(r)).toHaveLength(MAX_NOME_REMETENTE);
    expect(r.endsWith(emoji)).toBe(true);
  });

  /**
   * G1: o corte não pode CRIAR um domínio. `….com1 hoje` não casa (o TLD não termina em fronteira); cortado em 60, vira
   * `….com`, que casa. A conferência é sobre o texto final.
   */
  it("o corte que cria um domínio ⇒ undefined", () => {
    const prefixo = "x".repeat(MAX_NOME_REMETENTE - "pix-banco.com".length - 1);
    const nome = `${prefixo} pix-banco.com1 hoje`;
    expect(pareceEndereco(nome)).toBe(false);
    expect(Array.from(nome).slice(0, MAX_NOME_REMETENTE).join("").endsWith("pix-banco.com")).toBe(true);
    expect(nomeParaRemetente(nome)).toBeUndefined();
  });

  it("o `pareceEndereco` reexportado pelo aviso ao dono é a mesma função", () => {
    expect(reexportado).toBe(pareceEndereco);
  });
});

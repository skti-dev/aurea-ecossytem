import { describe, expect, it } from "vitest";
import type { ChaveCliente } from "@aurea/contracts";
import {
  explicacaoJuntar,
  mesmaChave,
  perguntaJuntar,
  rotuloContato,
  semOProprio,
  textoIncluiTambem
} from "./juncaoClientes";

const A: ChaveCliente = { tipo: "email", email: "ana@x.com" };
const B: ChaveCliente = { tipo: "telefone", telefone: "+5521999990000" };

describe("[0048] juntar e separar clientes — textos e regras", () => {
  it("mesmaChave compara por valor, não por referência", () => {
    expect(mesmaChave(A, { tipo: "email", email: "ana@x.com" })).toBe(true);
    expect(mesmaChave(A, B)).toBe(false);
    expect(mesmaChave({ tipo: "email", email: "1" }, { tipo: "telefone", telefone: "1" })).toBe(false);
  });

  it("rotuloContato: o e-mail como está; o telefone formatado", () => {
    expect(rotuloContato(A)).toBe("ana@x.com");
    expect(rotuloContato(B)).not.toBe("");
    expect(rotuloContato(B)).toMatch(/99999/);
  });

  it("semOProprio tira o cliente aberto dos resultados", () => {
    const itens = [{ chave: A }, { chave: B }];
    expect(semOProprio(itens, { tipo: "email", email: "ana@x.com" })).toEqual([{ chave: B }]);
  });

  it("textoIncluiTambem: nada sem contatos; a lista com ponto final", () => {
    expect(textoIncluiTambem([])).toBeNull();
    expect(textoIncluiTambem([A])).toBe("Inclui também: ana@x.com.");
    expect(textoIncluiTambem([A, B])).toMatch(/^Inclui também: ana@x\.com, .+\.$/);
  });

  it("a confirmação de juntar diz quem entra em quem e que dá para desfazer", () => {
    expect(perguntaJuntar("Ana", { nome: "Ana S.", email: "ana.s@y.com", telefone: "+5521999990000" })).toBe(
      "Juntar Ana S. (ana.s@y.com) a Ana?"
    );
    expect(explicacaoJuntar("Ana S.")).toBe(
      "As reservas, faltas e anotações de Ana S. passam a aparecer aqui. Dá para separar depois."
    );
  });
});

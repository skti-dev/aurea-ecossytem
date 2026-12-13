import { describe, it, expect } from "vitest";
import {
  semAcento,
  filtrarOpcoes,
  proximoIndice,
  type OpcaoCombobox
} from "./combobox-nav.js";

/**
 * Suíte PURA (ambiente `node`, sem DOM) do miolo do `Combobox`. O comportamento de teclado/ARIA
 * que depende de render fica em `combobox.spec.tsx`, que declara jsdom por docblock.
 */

const OPCOES: OpcaoCombobox[] = [
  { chave: "sp", rotulo: "Brasília — SP, RJ, MG", busca: "Brasília SP RJ MG GMT-3" },
  { chave: "ba", rotulo: "Salvador — Bahia", busca: "Salvador Bahia GMT-3" },
  { chave: "am", rotulo: "Manaus — Amazonas", busca: "Manaus Amazonas GMT-4" }
];

describe("semAcento", () => {
  it("tira acento e baixa a caixa", () => {
    expect(semAcento("Brasília")).toBe("brasilia");
    expect(semAcento("MACEIÓ")).toBe("maceio");
    expect(semAcento("Fernando de Noronha")).toBe("fernando de noronha");
  });

  it("não mexe em texto já normalizado", () => {
    expect(semAcento("manaus")).toBe("manaus");
  });
});

describe("filtrarOpcoes", () => {
  it("termo vazio (ou só espaço) devolve tudo", () => {
    expect(filtrarOpcoes(OPCOES, "")).toHaveLength(3);
    expect(filtrarOpcoes(OPCOES, "   ")).toHaveLength(3);
  });

  it("ignora acento e caixa nos dois lados", () => {
    expect(filtrarOpcoes(OPCOES, "brasilia")).toHaveLength(1);
    expect(filtrarOpcoes(OPCOES, "BRASÍLIA")).toHaveLength(1);
    expect(filtrarOpcoes(OPCOES, "brasília")[0]!.chave).toBe("sp");
  });

  it("casa contra `busca` quando ela existe — inclusive o que não está no rótulo", () => {
    // "GMT-4" só aparece no campo `busca`, nunca no `rotulo`.
    const r = filtrarOpcoes(OPCOES, "gmt-4");
    expect(r).toHaveLength(1);
    expect(r[0]!.chave).toBe("am");
  });

  it("casa contra o `rotulo` quando não há `busca`", () => {
    const sem: OpcaoCombobox[] = [{ chave: "a", rotulo: "Ana Paula" }];
    expect(filtrarOpcoes(sem, "paula")).toHaveLength(1);
  });

  it("🔴 `busca` protege o rótulo composto: 'geral' não arrasta quem segue o geral", () => {
    // O caso real de DisponibilidadePage: o rótulo carrega ESTADO, não só nome.
    const escopo: OpcaoCombobox[] = [
      { chave: "geral", rotulo: "Geral do estabelecimento" },
      { chave: "p1", rotulo: "Ana (segue o geral)", busca: "Ana" },
      { chave: "p2", rotulo: "Bruno (específico)", busca: "Bruno" }
    ];
    const r = filtrarOpcoes(escopo, "geral");
    expect(r).toHaveLength(1);
    expect(r[0]!.chave).toBe("geral");
  });

  it("sem resultado devolve lista vazia", () => {
    expect(filtrarOpcoes(OPCOES, "japão")).toEqual([]);
  });
});

describe("proximoIndice", () => {
  it("ArrowDown anda e dá a volta no fim", () => {
    expect(proximoIndice(0, 3, "ArrowDown")).toBe(1);
    expect(proximoIndice(1, 3, "ArrowDown")).toBe(2);
    expect(proximoIndice(2, 3, "ArrowDown")).toBe(0);
  });

  it("ArrowUp anda e dá a volta no início", () => {
    expect(proximoIndice(2, 3, "ArrowUp")).toBe(1);
    expect(proximoIndice(0, 3, "ArrowUp")).toBe(2);
  });

  it("de -1 (nada ativo), ArrowDown vai ao primeiro e ArrowUp ao último", () => {
    expect(proximoIndice(-1, 3, "ArrowDown")).toBe(0);
    expect(proximoIndice(-1, 3, "ArrowUp")).toBe(2);
  });

  it("Home e End vão às pontas", () => {
    expect(proximoIndice(2, 3, "Home")).toBe(0);
    expect(proximoIndice(0, 3, "End")).toBe(2);
  });

  it("tecla que não navega não move", () => {
    expect(proximoIndice(1, 3, "Enter")).toBe(1);
    expect(proximoIndice(1, 3, "a")).toBe(1);
    expect(proximoIndice(1, 3, "Escape")).toBe(1);
  });

  it("lista vazia não estoura e não tem ativo", () => {
    expect(proximoIndice(0, 0, "ArrowDown")).toBe(-1);
    expect(proximoIndice(-1, 0, "Home")).toBe(-1);
  });
});

import { describe, expect, it } from "vitest";
import { OPCOES_MUTACAO_SENSIVEL, efeitoDaGestao } from "./gestaoAdmin.js";

const EU = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OUTRO = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

describe("[core/0044] efeito de uma escrita de gestão de contas", () => {
  it("redefinir a PRÓPRIA senha: encerra a sessão e NÃO relê (a releitura derrubaria o modal com a senha)", () => {
    expect(efeitoDaGestao("senha", EU, EU)).toEqual({ encerrarSessao: true, invalidar: false });
  });

  it("operações sobre outra conta: relê a lista e a trilha, sessão intacta", () => {
    for (const op of ["senha", "desativar", "reativar"] as const) {
      expect(efeitoDaGestao(op, OUTRO, EU)).toEqual({ encerrarSessao: false, invalidar: true });
    }
    expect(efeitoDaGestao("criar", null, EU)).toEqual({ encerrarSessao: false, invalidar: true });
  });

  it("sem sessão conhecida, nunca encerra por engano", () => {
    expect(efeitoDaGestao("senha", EU, null).encerrarSessao).toBe(false);
  });

  it("a mutação que devolve senha não fica no cache (gcTime 0)", () => {
    expect(OPCOES_MUTACAO_SENSIVEL.gcTime).toBe(0);
  });
});

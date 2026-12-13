import { describe, expect, it } from "vitest";
import { ALTERACOES_NOME_NO_HISTORICO } from "@aurea/contracts";
import { dataHoraAlteracao, notaDoTeto, rotuloAutor } from "./historicoNome";

describe("histórico do nome (core/0040) — lógica da tela", () => {
  it("autor pelo nome; null ⇒ 'Usuário removido' (C6)", () => {
    expect(rotuloAutor("José da Silva")).toBe("José da Silva");
    expect(rotuloAutor(null)).toBe("Usuário removido");
  });

  it("data e hora no relógio do aparelho: 'dd/mm/aaaa às hh:mm'", () => {
    const iso = new Date(2026, 10, 13, 15, 30).toISOString();
    expect(dataHoraAlteracao(iso)).toBe("13/11/2026 às 15:30");
  });

  it("nota do teto só quando há mais (C5)", () => {
    expect(notaDoTeto(false)).toBeNull();
    expect(notaDoTeto(true)).toBe(`Mostrando as ${ALTERACOES_NOME_NO_HISTORICO} alterações mais recentes.`);
  });
});

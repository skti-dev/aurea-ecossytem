import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { RecursoPlano } from "@aurea/contracts";
import { ComoFunciona } from "./ComoFunciona";
import { DEMOS_DE_RECURSO, passoAnterior, passoSeguinte, temDemo } from "./registro";

/** "Como funciona" dos recursos de plano (core/0053, C3–C6). */

const nada = () => {};

describe("navegação do demo", () => {
  it("não passa do último nem volta antes do primeiro", () => {
    expect(passoSeguinte(0, 3)).toBe(1);
    expect(passoSeguinte(2, 3)).toBe(2);
    expect(passoAnterior(1)).toBe(0);
    expect(passoAnterior(0)).toBe(0);
  });
});

describe("registro de demos", () => {
  it("as Promoções e os Lembretes (agendamento/0054) têm demo", () => {
    expect(temDemo("promocoes")).toBe(true);
    expect(temDemo("lembretes")).toBe(true);
  });

  it.each(RecursoPlano.options)("%s: 2 a 3 passos, com títulos únicos (o ProgressoPassos usa como key)", (r) => {
    const passos = DEMOS_DE_RECURSO[r];
    if (!passos) return;
    expect(passos.length).toBeGreaterThanOrEqual(2);
    expect(passos.length).toBeLessThanOrEqual(3);
    expect(new Set(passos.map((p) => p.titulo)).size).toBe(passos.length);
  });
});

describe("ComoFunciona", () => {
  const html = (passoInicial: number) =>
    renderToStaticMarkup(
      <ComoFunciona
        recurso="promocoes"
        aberto
        onFechar={nada}
        passoInicial={passoInicial}
        acao={<button type="button">Ver planos</button>}
      />
    );

  it("primeiro passo: Fechar e Próximo, sem a ação do convite", () => {
    const h = html(0);
    expect(h).toContain("Fechar");
    expect(h).toContain("Próximo");
    expect(h).not.toContain("Ver planos");
    expect(h).toContain(DEMOS_DE_RECURSO.promocoes![0]!.texto);
  });

  it("último passo: Voltar e a ação do convite, sem Próximo", () => {
    const h = html(2);
    expect(h).toContain("Voltar");
    expect(h).toContain("Ver planos");
    expect(h).not.toContain("Próximo");
  });

  it("a miniatura é ilustração: escondida do leitor de tela, sem link nem campo", () => {
    const h = html(1);
    expect(h).toContain('aria-hidden="true"');
    expect(h).not.toMatch(/<(a|input|select|textarea)\b/);
  });

  it("todo <button> é type=button (o convite pode estar dentro de um <form>)", () => {
    for (const passo of [0, 1, 2]) {
      const botoes = html(passo).match(/<button\b[^>]*>/g) ?? [];
      expect(botoes.length).toBeGreaterThan(0);
      for (const b of botoes) expect(b).toContain('type="button"');
    }
  });
});

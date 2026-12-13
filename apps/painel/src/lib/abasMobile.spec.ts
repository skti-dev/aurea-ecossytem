import { describe, expect, it } from "vitest";
import { algumaAtiva, colunaAtiva, dividirAbasMobile } from "./abasMobile";

const aba = (to: string) => ({ to });

/** A ordem real do `AppLayout` com o acesso liberado. */
const LIBERADO = [
  "/agendamento/agenda",
  "/agendamento/servicos",
  "/agendamento/clientes",
  "/agendamento/disponibilidade",
  "/agendamento/promocoes",
  "/agendamento/profissionais",
  "/agendamento/personalizacao",
  "/agendamento/config",
  "/recebimentos",
  "/assinatura"
].map(aba);

describe("[0031] dividirAbasMobile", () => {
  it("bloqueado (2 abas): todas fixas, sem 'Mais'", () => {
    const abas = [aba("/recebimentos"), aba("/assinatura")];
    expect(dividirAbasMobile(abas)).toEqual({ fixas: abas, mais: [] });
  });

  it("até 5: todas fixas", () => {
    const abas = LIBERADO.slice(0, 5);
    expect(dividirAbasMobile(abas)).toEqual({ fixas: abas, mais: [] });
  });

  it("liberado (10, em ordem de uso da 0053): Agenda, Serviços, Clientes e Disponibilidade fixas; o resto no 'Mais', na ordem", () => {
    const { fixas, mais } = dividirAbasMobile(LIBERADO);
    expect(fixas.map((a) => a.to)).toEqual([
      "/agendamento/agenda",
      "/agendamento/servicos",
      "/agendamento/clientes",
      "/agendamento/disponibilidade"
    ]);
    expect(mais.map((a) => a.to)).toEqual([
      "/agendamento/promocoes",
      "/agendamento/profissionais",
      "/agendamento/personalizacao",
      "/agendamento/config",
      "/recebimentos",
      "/assinatura"
    ]);
  });

  it("nunca passa de 5 colunas (fixas + 'Mais')", () => {
    for (let n = 0; n <= 12; n++) {
      const { fixas, mais } = dividirAbasMobile(LIBERADO.concat(LIBERADO).slice(0, n));
      expect(fixas.length + (mais.length ? 1 : 0)).toBeLessThanOrEqual(5);
      expect(fixas.length + mais.length).toBe(n);
    }
  });
});

describe("[0031] algumaAtiva", () => {
  const mais = [aba("/agendamento/config"), aba("/assinatura")];

  it("acende na rota da aba e nas filhas", () => {
    expect(algumaAtiva("/assinatura", mais)).toBe(true);
    expect(algumaAtiva("/assinatura/x", mais)).toBe(true);
    expect(algumaAtiva("/agendamento/config", mais)).toBe(true);
  });

  it("não acende por prefixo sem a barra, nem em outra aba", () => {
    expect(algumaAtiva("/assinaturas", mais)).toBe(false);
    expect(algumaAtiva("/agendamento/agenda", mais)).toBe(false);
    expect(algumaAtiva("/conta", mais)).toBe(false);
  });

  it("sem abas no 'Mais', nunca acende", () => {
    expect(algumaAtiva("/assinatura", [])).toBe(false);
  });
});

describe("[core/0048] colunaAtiva (a pílula da barra de baixo)", () => {
  const { fixas, mais } = dividirAbasMobile(LIBERADO);

  it("a aba fixa ativa, também numa subrota", () => {
    expect(colunaAtiva("/agendamento/agenda", fixas, mais)).toBe(0);
    expect(colunaAtiva("/agendamento/servicos", fixas, mais)).toBe(1);
    expect(colunaAtiva("/agendamento/clientes", fixas, mais)).toBe(2);
    expect(colunaAtiva("/agendamento/disponibilidade/x", fixas, mais)).toBe(3);
  });

  it("uma tela do 'Mais' acende a última coluna (inclusive por prefixo, como /recebimentos/vinculo)", () => {
    expect(colunaAtiva("/agendamento/personalizacao", fixas, mais)).toBe(fixas.length);
    expect(colunaAtiva("/agendamento/profissionais/x", fixas, mais)).toBe(fixas.length);
    expect(colunaAtiva("/agendamento/promocoes", fixas, mais)).toBe(fixas.length);
    expect(colunaAtiva("/recebimentos/vinculo", fixas, mais)).toBe(fixas.length);
  });

  it("tela sem aba na barra (Conta, Pagamentos no celular) ⇒ null", () => {
    expect(colunaAtiva("/conta", fixas, mais)).toBeNull();
    expect(colunaAtiva("/agendamento/pagamentos", fixas, mais)).toBeNull();
  });

  it("não confunde prefixo de palavra (/assinaturas não é /assinatura)", () => {
    const bloqueado = dividirAbasMobile([aba("/recebimentos"), aba("/assinatura")]);
    expect(colunaAtiva("/assinatura", bloqueado.fixas, bloqueado.mais)).toBe(1);
    expect(colunaAtiva("/assinaturas", bloqueado.fixas, bloqueado.mais)).toBeNull();
  });
});

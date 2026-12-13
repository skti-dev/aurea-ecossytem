import { describe, expect, it } from "vitest";
import {
  BALAO_FECHADO,
  deslocamentoDoBalao,
  proximoEstadoBalao,
  type EstadoBalao,
  type EventoBalao
} from "./balao";

/** Aplica uma sequência de eventos a partir de um estado (fechado, por padrão). */
function apos(eventos: EventoBalao[], inicio: EstadoBalao = BALAO_FECHADO): EstadoBalao {
  return eventos.reduce(proximoEstadoBalao, inicio);
}

const ABERTO_FIXO: EstadoBalao = { aberto: true, fixo: true };
const ABERTO_SOLTO: EstadoBalao = { aberto: true, fixo: false };

describe("[0031] balão — estados", () => {
  // O bloqueante da crítica: o toque emite foco (Android) e clique no mesmo gesto.
  it("toque no Android (foco + clique) termina ABERTO", () => {
    expect(apos(["foco", "clique"])).toEqual(ABERTO_FIXO);
  });

  it("toque no iOS (só clique) termina aberto", () => {
    expect(apos(["clique"])).toEqual(ABERTO_FIXO);
  });

  it("mouse que entra, foca e clica termina aberto", () => {
    expect(apos(["entrar", "foco", "clique"])).toEqual(ABERTO_FIXO);
  });

  it("segundo toque no próprio '?' fecha", () => {
    expect(apos(["foco", "clique", "clique"]).aberto).toBe(false);
  });

  it("hover abre e a saída fecha", () => {
    expect(apos(["entrar"])).toEqual(ABERTO_SOLTO);
    expect(apos(["entrar", "sair"]).aberto).toBe(false);
  });

  it("clicado, o balão fica aberto quando o mouse sai", () => {
    expect(apos(["entrar", "clique", "sair"])).toEqual(ABERTO_FIXO);
  });

  it("teclado: Tab abre, Enter fixa, Enter fecha, Tab adiante não reabre", () => {
    expect(apos(["foco"])).toEqual(ABERTO_SOLTO);
    expect(apos(["foco", "clique"])).toEqual(ABERTO_FIXO);
    expect(apos(["foco", "clique", "clique"]).aberto).toBe(false);
    expect(apos(["foco", "clique", "clique", "desfoco"]).aberto).toBe(false);
  });

  it.each(["esc", "fora", "desfoco"] as const)("%s fecha, fixo ou não", (evento) => {
    expect(proximoEstadoBalao(ABERTO_FIXO, evento)).toEqual(BALAO_FECHADO);
    expect(proximoEstadoBalao(ABERTO_SOLTO, evento)).toEqual(BALAO_FECHADO);
  });

  it("foco ou hover num balão já fixo não o soltam", () => {
    expect(proximoEstadoBalao(ABERTO_FIXO, "foco")).toEqual(ABERTO_FIXO);
    expect(proximoEstadoBalao(ABERTO_FIXO, "entrar")).toEqual(ABERTO_FIXO);
  });
});

describe("[0031] balão — posição", () => {
  const base = { larguraBalao: 224, folga: 8 };

  it("com espaço, nasce alinhado ao '?' (sem deslocamento)", () => {
    expect(deslocamentoDoBalao({ ...base, ancoraEsquerda: 100, larguraViewport: 390 })).toBe(0);
  });

  it("perto da direita, anda para a esquerda até terminar na folga", () => {
    const ancoraEsquerda = 360;
    const d = deslocamentoDoBalao({ ...base, ancoraEsquerda, larguraViewport: 390 });
    expect(ancoraEsquerda + d + base.larguraBalao).toBe(390 - 8);
  });

  it("perto da esquerda, não passa da folga", () => {
    expect(2 + deslocamentoDoBalao({ ...base, ancoraEsquerda: 2, larguraViewport: 390 })).toBe(8);
  });

  it("balão mais largo que a tela encosta na folga da esquerda", () => {
    const d = deslocamentoDoBalao({
      larguraBalao: 500,
      folga: 8,
      ancoraEsquerda: 200,
      larguraViewport: 320
    });
    expect(200 + d).toBe(8);
  });

  it("320 px: em qualquer posição do '?' o balão fica inteiro na tela", () => {
    const larguraViewport = 320;
    const larguraBalao = Math.min(224, larguraViewport - 16);
    for (let ancoraEsquerda = 0; ancoraEsquerda <= larguraViewport; ancoraEsquerda += 4) {
      const esquerda =
        ancoraEsquerda +
        deslocamentoDoBalao({ ancoraEsquerda, larguraBalao, larguraViewport, folga: 8 });
      expect(esquerda).toBeGreaterThanOrEqual(8);
      expect(esquerda + larguraBalao).toBeLessThanOrEqual(larguraViewport - 8);
    }
  });
});

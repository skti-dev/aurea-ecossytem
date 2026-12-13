import { describe, it, expect, beforeEach } from "vitest";
import { travarScroll, _resetarTravas } from "./scroll-lock.js";

/**
 * Regressão do bug em que a barra de rolagem sumia para sempre: os bottom sheets se
 * sobrepõem (a confirmação ainda animando a saída enquanto o próximo já abriu, e o
 * `useConfirm` por cima), e cada um restaurava "o valor de antes" — que já era "hidden".
 */
describe("travarScroll (trava compartilhada dos diálogos)", () => {
  const alvo = { style: { overflow: "" } };

  beforeEach(() => {
    _resetarTravas();
    alvo.style.overflow = "";
  });

  it("uma trava esconde e devolve o valor original", () => {
    const liberar = travarScroll(alvo);
    expect(alvo.style.overflow).toBe("hidden");
    liberar();
    expect(alvo.style.overflow).toBe("");
  });

  it("travas SOBREPOSTAS: só o último a liberar devolve a rolagem", () => {
    const liberarA = travarScroll(alvo);
    const liberarB = travarScroll(alvo);
    expect(alvo.style.overflow).toBe("hidden");

    liberarA(); // o primeiro sheet fecha, o segundo continua aberto
    expect(alvo.style.overflow).toBe("hidden");

    liberarB();
    expect(alvo.style.overflow).toBe("");
  });

  it("liberar duas vezes a mesma trava não destrava o que ainda está aberto", () => {
    const liberarA = travarScroll(alvo);
    const liberarB = travarScroll(alvo);

    liberarA();
    liberarA();
    expect(alvo.style.overflow).toBe("hidden");

    liberarB();
    expect(alvo.style.overflow).toBe("");
  });

  it("preserva um overflow que a página já tinha definido", () => {
    alvo.style.overflow = "clip";
    const liberar = travarScroll(alvo);
    expect(alvo.style.overflow).toBe("hidden");
    liberar();
    expect(alvo.style.overflow).toBe("clip");
  });
});

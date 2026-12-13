// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Esqueleto } from "./esqueleto.js";
import { NumeroRolante } from "./numero-rolante.js";
import { CheckDesenhado } from "./check-desenhado.js";
import { ProgressoPassos } from "./progresso-passos.js";
import { AnelTempo, formatarMinSeg, restanteAte } from "./anel-tempo.js";
import { GradeHorarios, periodoDoHorario, type HorarioSelecionavel } from "./grade-horarios.js";
import { BottomSheet, LIMITE_ARRASTO } from "./bottom-sheet.js";
import { Button } from "./button.js";

/** core/0047 — os componentes da fundação visual e as props opcionais dos compartilhados. */

afterEach(() => {
  // Ordem importa: o jsdom usa o `clearInterval` global ao desmontar (cancelAnimationFrame) — os relógios reais
  // têm que voltar antes do `cleanup`.
  vi.restoreAllMocks();
  vi.useRealTimers();
  cleanup();
});

describe("Esqueleto", () => {
  it("anuncia o carregamento e esconde os blocos do leitor de tela", () => {
    render(<Esqueleto linhas={4} />);
    const status = screen.getByRole("status");
    expect(status.getAttribute("aria-busy")).toBe("true");
    expect(status.textContent).toContain("Carregando…");
    expect(status.querySelectorAll("[data-bloco-esqueleto]")).toHaveLength(4);
    expect(status.querySelector("[aria-hidden='true']")).not.toBeNull();
  });

  it("o brilho só corre com movimento liberado", () => {
    const { container } = render(<Esqueleto linhas={1} />);
    expect(container.innerHTML).toContain("motion-safe:animate-brilho");
    expect(container.innerHTML).not.toMatch(/(^|\s)animate-brilho/);
  });
});

describe("NumeroRolante", () => {
  it("o leitor de tela lê o valor inteiro; as colunas são decorativas", () => {
    const { container } = render(<NumeroRolante valor="R$ 76,50" />);
    expect(container.querySelector(".sr-only")?.textContent).toBe("R$ 76,50");
    expect(container.querySelectorAll("[data-digito]")).toHaveLength(4);
  });

  it("todo caractere usa a mesma altura de linha (o R$ alinhado com os dígitos)", () => {
    const { container } = render(<NumeroRolante valor="R$ 5,00" />);
    const visual = container.querySelector("[aria-hidden='true']")!;
    const alturas = [...visual.children].map((c) => (c as HTMLElement).style.height);
    expect(new Set(alturas)).toEqual(new Set(["1.15em"]));
    for (const c of visual.children) expect(c.className).toContain("block");
  });

  it("posiciona cada coluna no dígito e mantém as colunas quando só o valor muda", () => {
    const { container, rerender } = render(<NumeroRolante valor="R$ 55,00" />);
    const antes = container.querySelector("[data-digito]");
    rerender(<NumeroRolante valor="R$ 95,00" />);
    const depois = container.querySelector("[data-digito]");
    expect(depois).toBe(antes); // mesma coluna ⇒ a transição anima
    const pilha = depois!.firstElementChild as HTMLElement;
    expect(pilha.style.transform).toBe("translateY(-10.35em)");
  });
});

describe("CheckDesenhado", () => {
  it("sem animar, nasce desenhado; com animar, só anima com movimento liberado", () => {
    const { container, rerender } = render(<CheckDesenhado />);
    expect(container.innerHTML).not.toContain("animate-traca");
    rerender(<CheckDesenhado animar />);
    expect(container.innerHTML).toContain("motion-safe:animate-traca");
    expect(container.innerHTML).not.toMatch(/class="[^"]*(?<!:)animate-traca/);
    expect(container.querySelector("svg")!.getAttribute("aria-hidden")).toBe("true");
  });
});

describe("ProgressoPassos", () => {
  const PASSOS = ["Serviço", "Profissional", "Horário", "Seus dados"];
  it("diz em que passo está e enche até ele", () => {
    const { container } = render(<ProgressoPassos passos={PASSOS} atual={2} />);
    expect(screen.getByRole("group").getAttribute("aria-label")).toBe("Passo 3 de 4: Horário");
    expect(container.querySelectorAll("[data-cheio]")).toHaveLength(3);
    expect(container.textContent).toContain("3 de 4");
  });
  it("concluído: tudo cheio, sem contador", () => {
    const { container } = render(<ProgressoPassos passos={PASSOS} atual={4} />);
    expect(container.querySelectorAll("[data-cheio]")).toHaveLength(4);
    expect(container.textContent).not.toContain("de 4");
  });
  // core/0048: sem a prop, as classes de antes (copiadas antes da mudança).
  it("sem `sobreCor`, as classes são as de antes", () => {
    const { container } = render(<ProgressoPassos passos={PASSOS} atual={1} />);
    const cheio = container.querySelector("[data-cheio]") as HTMLElement;
    expect(cheio.className).toBe("h-full rounded-full bg-primaria-500 transition-[width] duration-lenta ease-saida");
    expect((cheio.parentElement as HTMLElement).className).toBe("h-1 overflow-hidden rounded-full bg-gray-200");
    expect(container.querySelector(".font-semibold")!.className).toBe("font-semibold text-gray-800");
    expect(container.querySelector("[data-trilha]")).toBeNull();
  });
  it("com `sobreCor` (Capa): tudo na cor de texto do 600, a trilha e o preenchimento por estilo inline", () => {
    const { container } = render(<ProgressoPassos passos={PASSOS} atual={1} sobreCor />);
    expect(container.innerHTML).not.toMatch(/text-gray-|bg-gray-|bg-primaria-|bg-sobre-primaria/);
    expect(container.querySelector(".text-sobre-primaria-600")).not.toBeNull();
    const cheio = container.querySelector("[data-cheio]") as HTMLElement;
    const trilha = container.querySelector("[data-trilha]") as HTMLElement;
    expect(cheio.style.backgroundColor).toBe("var(--cor-texto-primaria-600, #ffffff)");
    expect(trilha.style.backgroundColor).toBe("var(--cor-texto-primaria-600, #ffffff)");
    expect(trilha.className).toContain("opacity-30");
    expect(screen.getByRole("group").getAttribute("aria-label")).toBe("Passo 2 de 4: Profissional");
  });
});

describe("AnelTempo / restanteAte", () => {
  const TOTAL = 5 * 60 * 1000;
  const AGORA = Date.parse("2026-11-16T12:00:00.000Z");

  it.each([undefined, null, "", "lixo", 123, {}])("expiraEm %j ⇒ null", (v) => {
    expect(restanteAte(v, AGORA, TOTAL)).toBeNull();
  });
  it("vencido ⇒ 0; limitado ao total mesmo com relógio atrasado", () => {
    expect(restanteAte("2026-11-16T11:59:00.000Z", AGORA, TOTAL)).toBe(0);
    expect(restanteAte("2026-11-16T13:00:00.000Z", AGORA, TOTAL)).toBe(TOTAL);
    expect(restanteAte("2026-11-16T12:03:00.000Z", AGORA, TOTAL)).toBe(180000);
  });
  it("formata m:ss arredondando para cima", () => {
    expect(formatarMinSeg(TOTAL)).toBe("5:00");
    expect(formatarMinSeg(61001)).toBe("1:02");
    expect(formatarMinSeg(0)).toBe("0:00");
  });

  it("não renderiza com expiraEm inválido", () => {
    const { container } = render(
      <AnelTempo expiraEm="" totalMs={TOTAL} texto={(t) => t} textoEsgotado="acabou" />
    );
    expect(container.innerHTML).toBe("");
  });

  it("conta e, em zero, mostra o texto esgotado; o intervalo é limpo no desmonte", () => {
    vi.useFakeTimers();
    vi.setSystemTime(AGORA);
    const limpar = vi.spyOn(window, "clearInterval");
    const { unmount } = render(
      <AnelTempo
        expiraEm="2026-11-16T12:00:02.000Z"
        totalMs={TOTAL}
        texto={(t) => `faltam ${t}`}
        textoEsgotado="O tempo para confirmar acabou."
      />
    );
    expect(screen.getByRole("timer").textContent).toContain("faltam 0:02");
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(screen.getByRole("timer").textContent).toContain("O tempo para confirmar acabou.");
    unmount();
    expect(limpar).toHaveBeenCalled();
  });
});

describe("GradeHorarios", () => {
  const H = (rotulo: string, extra: Partial<HorarioSelecionavel> = {}): HorarioSelecionavel => ({
    chave: rotulo,
    rotulo,
    ...extra
  });

  it("periodoDoHorario: fronteiras", () => {
    expect(periodoDoHorario("11:59")).toBe("manha");
    expect(periodoDoHorario("12:00")).toBe("tarde");
    expect(periodoDoHorario("17:59")).toBe("tarde");
    expect(periodoDoHorario("18:00")).toBe("noite");
    expect(periodoDoHorario("24:00")).toBeNull();
    expect(periodoDoHorario("x")).toBeNull();
  });

  it("sem a prop, a marcação é a de antes (o reagendar do painel não muda)", () => {
    const { container } = render(
      <GradeHorarios horarios={[H("09:00"), H("13:00", { desabilitado: true })]} onEscolher={() => {}} />
    );
    expect(container.querySelectorAll("section")).toHaveLength(0);
    const botoes = container.querySelectorAll("button");
    expect(botoes[0]!.className).toBe(
      "rounded-md border py-2 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 border-gray-200 text-gray-700 hover:border-primaria-400"
    );
    expect(botoes[0]!.hasAttribute("aria-pressed")).toBe(false);
    expect(container.firstElementChild!.className).toBe("grid gap-2 grid-cols-3");
  });

  it("com agruparPorPeriodo: Manhã/Tarde/Noite na ordem, sem grupo vazio, indisponível tracejado", () => {
    render(
      <GradeHorarios
        agruparPorPeriodo
        horarios={[H("19:00"), H("09:00"), H("09:40", { desabilitado: true })]}
        selecionado="19:00"
        onEscolher={() => {}}
      />
    );
    const grupos = screen.getAllByRole("region");
    expect(grupos.map((g) => g.getAttribute("aria-label"))).toEqual(["Manhã", "Noite"]);
    const indisponivel = screen.getByText("09:40");
    expect(indisponivel.className).toContain("disabled:border-dashed");
    expect(screen.getByText("19:00").getAttribute("aria-pressed")).toBe("true");
  });
});

describe("BottomSheet.arrastavel", () => {
  function abrir(arrastavel: boolean, onFechar = vi.fn()) {
    render(
      <BottomSheet aberto onFechar={onFechar} titulo="Entrar" arrastavel={arrastavel}>
        conteúdo
      </BottomSheet>
    );
    return { onFechar, alca: document.querySelector("[data-alca-arrasto]") as HTMLElement | null };
  }

  it("sem a prop, não há alvo de arrasto nem transform inline", () => {
    const { alca } = abrir(false);
    expect(alca).toBeNull();
    expect(screen.getByRole("dialog").getAttribute("style")).toBeNull();
  });

  it(`arrastar mais que ${LIMITE_ARRASTO}px fecha; menos volta, sem transform sobrando`, () => {
    const { alca, onFechar } = abrir(true);
    expect(alca!.style.touchAction).toBe("none");
    fireEvent.pointerDown(alca!, { clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(alca!, { clientY: 150, pointerId: 1 });
    expect(screen.getByRole("dialog").style.transform).toBe("translateY(50px)");
    fireEvent.pointerUp(alca!, { clientY: 150, pointerId: 1 });
    expect(onFechar).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog").style.transform).toBe("");

    fireEvent.pointerDown(alca!, { clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(alca!, { clientY: 100 + LIMITE_ARRASTO + 10, pointerId: 1 });
    fireEvent.pointerUp(alca!, { pointerId: 1 });
    expect(onFechar).toHaveBeenCalledTimes(1);
  });

  it("pointercancel devolve a folha ao lugar", () => {
    const { alca, onFechar } = abrir(true);
    fireEvent.pointerDown(alca!, { clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(alca!, { clientY: 400, pointerId: 1 });
    fireEvent.pointerCancel(alca!, { pointerId: 1 });
    expect(onFechar).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog").style.transform).toBe("");
  });
});

describe("Button", () => {
  it("o canto é o token da forma (fallback = rounded-md) e o override de quem chama vence", () => {
    const { container, rerender } = render(<Button>ok</Button>);
    expect(container.querySelector("button")!.className).toContain("rounded-forma-botao");
    rerender(<Button className="rounded-full">ok</Button>);
    const classe = container.querySelector("button")!.className;
    expect(classe).toContain("rounded-full");
    expect(classe).not.toContain("rounded-forma-botao");
  });
});

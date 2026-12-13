// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { cn } from "./cn.js";
import { SeletorDia, type DiaSelecionavel } from "./seletor-dia.js";
import { SeletorHorario } from "./seletor-horario.js";

/**
 * core/0048 (#226) — o `SeletorDia` ganha o visual novo por prop opcional. Sem a prop, a faixa é a de ANTES, classe a
 * classe: as strings abaixo foram copiadas do componente antes da mudança (D2 da 0047: o painel e o agendar não mudam
 * sem querer).
 */
const ANTES = {
  botao: (ativo: boolean) =>
    cn(
      "flex w-14 shrink-0 flex-col items-center rounded-xl border px-1 py-2 text-center transition-colors disabled:cursor-not-allowed disabled:opacity-40",
      ativo
        ? "border-primaria-500 bg-primaria-500 text-sobre-primaria"
        : "border-gray-200 text-gray-700 hover:border-primaria-400"
    ),
  semana: (ativo: boolean) =>
    cn("text-[11px] capitalize leading-tight", ativo ? "text-sobre-primaria opacity-90" : "text-gray-500"),
  ponto: (marcado: boolean, ativo: boolean) =>
    cn("mt-0.5 h-1 w-1 rounded-full", marcado && !ativo ? "bg-primaria-500" : "bg-transparent")
};

const DIAS: DiaSelecionavel[] = [
  { chave: "2026-11-15", diaSemana: "dom", diaMes: "15", mes: "nov" },
  { chave: "2026-11-16", diaSemana: "seg", diaMes: "16", marcado: true, hoje: true },
  { chave: "2026-11-17", diaSemana: "ter", diaMes: "17", marcado: true },
  { chave: "2026-11-18", diaSemana: "qua", diaMes: "18" }
];

const botao = (chave: string) =>
  screen.getAllByRole("option").find((b) => b.textContent?.includes(chave.slice(-2)))!;

afterEach(cleanup);

describe("SeletorDia — visual atual (padrão)", () => {
  it("as classes são as de antes, nos estados escolhido, marcado e comum — e o `hoje` é ignorado", () => {
    render(<SeletorDia dias={DIAS} selecionado="2026-11-17" onSelecionar={() => {}} />);
    const escolhido = botao("2026-11-17");
    const marcadoHoje = botao("2026-11-16");
    const comum = botao("2026-11-18");
    expect(escolhido.className).toBe(ANTES.botao(true));
    expect(marcadoHoje.className).toBe(ANTES.botao(false));
    expect(comum.className).toBe(ANTES.botao(false));
    // O "hoje" não aparece no visual atual: o rótulo continua o dia da semana.
    expect(marcadoHoje.textContent).toContain("seg");
    expect(marcadoHoje.textContent).not.toContain("hoje");
    expect(marcadoHoje.hasAttribute("aria-current")).toBe(false);
    // Rótulo da semana e ponto, com as classes de antes.
    expect(escolhido.querySelectorAll("span")[0]!.className).toBe(ANTES.semana(true));
    const spans = marcadoHoje.querySelectorAll("span");
    expect(spans[spans.length - 1]!.className).toBe(ANTES.ponto(true, false));
    expect(escolhido.getAttribute("aria-selected")).toBe("true");
  });
});

describe("SeletorDia — visual novo (#226)", () => {
  function renderNovo(selecionado: string) {
    render(<SeletorDia dias={DIAS} selecionado={selecionado} onSelecionar={() => {}} visual="novo" />);
  }

  it("o dia escolhido fica em tinta escura, com o ponto branco quando marcado", () => {
    renderNovo("2026-11-17");
    const escolhido = botao("2026-11-17");
    expect(escolhido.className).toContain("bg-gray-900");
    expect(escolhido.getAttribute("aria-selected")).toBe("true");
    expect(escolhido.querySelector("[data-ponto-dia]")!.className).toContain("bg-white");
  });

  it("o dia de hoje tem a borda colorida e o rótulo 'hoje'", () => {
    renderNovo("2026-11-18");
    const hoje = botao("2026-11-16");
    expect(hoje.className).toContain("border-primaria-300");
    expect(hoje.textContent).toContain("hoje");
    expect(hoje.textContent).not.toContain("seg");
    expect(hoje.getAttribute("aria-current")).toBe("date");
    expect(hoje.querySelector("[data-ponto-dia]")!.className).toContain("bg-primaria-500");
  });

  it("hoje escolhido: o rótulo fica legível sobre a tinta escura", () => {
    renderNovo("2026-11-16");
    const hoje = botao("2026-11-16");
    const rotulo = [...hoje.querySelectorAll("span")].find((s) => s.textContent === "hoje")!;
    expect(rotulo.className).toContain("text-white/80");
    expect(rotulo.className).not.toContain("text-primaria-700");
  });

  it("o ponto existe sempre (transparente sem marca) e a transição inclui o transform do toque", () => {
    renderNovo("2026-11-17");
    const comum = botao("2026-11-18");
    expect(comum.querySelector("[data-ponto-dia]")!.className).toContain("bg-transparent");
    expect(comum.className).toContain("transition-[color,background-color,border-color,transform]");
    expect(comum.className).toContain("min-h-16");
    expect(comum.getAttribute("aria-selected")).toBe("false");
  });
});

describe("SeletorHorario — visualDia", () => {
  it("sem a prop, a faixa de dias é a de antes; com `novo`, a nova", () => {
    const props = {
      dias: DIAS,
      diaSelecionado: "2026-11-17",
      onSelecionarDia: () => {},
      horarios: [],
      onEscolherHorario: () => {}
    };
    const { unmount } = render(<SeletorHorario {...props} />);
    expect(botao("2026-11-17").className).toBe(ANTES.botao(true));
    unmount();
    render(<SeletorHorario {...props} visualDia="novo" />);
    expect(botao("2026-11-17").className).toContain("bg-gray-900");
  });
});

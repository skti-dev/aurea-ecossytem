// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { Combobox } from "./combobox.js";
import type { OpcaoCombobox } from "./combobox-nav.js";

/**
 * Suíte de COMPONENTE (jsdom, declarado no docblock acima). Cobre o que função pura não alcança:
 * `aria-activedescendant`, foco, e as duas regressões de formulário que o `invariantes-guard`
 * levantou. A lógica de filtro/índice fica em `combobox-nav.spec.ts`, em ambiente `node`.
 */

const OPCOES: OpcaoCombobox[] = [
  { chave: "a", rotulo: "Ana" },
  { chave: "b", rotulo: "Bruno" },
  { chave: "c", rotulo: "Carla" }
];

const TEXTOS = { textoVazio: "Nenhum cadastrado.", textoSemResultado: "Nada encontrado." };

function montar(props: Partial<React.ComponentProps<typeof Combobox>> = {}) {
  const onSelecionar = vi.fn();
  render(
    <Combobox
      opcoes={OPCOES}
      selecionado={null}
      onSelecionar={onSelecionar}
      rotuloAcessivel="Profissional"
      {...TEXTOS}
      {...props}
    />
  );
  return { onSelecionar };
}

const gatilho = () => screen.getByRole("button", { name: "Profissional" });
const campoBusca = () => screen.getByRole("combobox");

afterEach(cleanup);

describe("Combobox — abrir e fechar", () => {
  it("abre no clique e dá foco ao campo de busca", () => {
    montar();
    fireEvent.click(gatilho());
    expect(screen.getByRole("listbox")).toBeTruthy();
    expect(document.activeElement).toBe(campoBusca());
  });

  it("Esc fecha sem escolher e devolve o foco ao gatilho", () => {
    const { onSelecionar } = montar();
    fireEvent.click(gatilho());
    fireEvent.keyDown(campoBusca(), { key: "Escape" });
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(onSelecionar).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(gatilho());
  });
});

describe("Combobox — teclado e aria-activedescendant", () => {
  it("as setas movem o aria-activedescendant", () => {
    montar();
    fireEvent.click(gatilho());
    const busca = campoBusca();
    const idAtivo = () => busca.getAttribute("aria-activedescendant");

    const primeiro = idAtivo();
    expect(primeiro).toBeTruthy();
    expect(screen.getByRole("option", { name: "Ana" }).id).toBe(primeiro);

    fireEvent.keyDown(busca, { key: "ArrowDown" });
    expect(screen.getByRole("option", { name: "Bruno" }).id).toBe(idAtivo());

    fireEvent.keyDown(busca, { key: "End" });
    expect(screen.getByRole("option", { name: "Carla" }).id).toBe(idAtivo());

    // Dá a volta.
    fireEvent.keyDown(busca, { key: "ArrowDown" });
    expect(screen.getByRole("option", { name: "Ana" }).id).toBe(idAtivo());
  });

  it("🔴 Enter escolhe a opção ATIVA, não a primeira da lista", () => {
    // É a regressão do FusoSelect, que fazia `selecionar(filtrados[0])` sempre.
    const { onSelecionar } = montar();
    fireEvent.click(gatilho());
    fireEvent.keyDown(campoBusca(), { key: "ArrowDown" });
    fireEvent.keyDown(campoBusca(), { key: "Enter" });
    expect(onSelecionar).toHaveBeenCalledWith("b");
    expect(onSelecionar).not.toHaveBeenCalledWith("a");
  });
});

describe("Combobox — os dois estados são distintos", () => {
  it("lista sem opção nenhuma anuncia o textoVazio", () => {
    montar({ opcoes: [] });
    fireEvent.click(gatilho());
    expect(screen.getByText("Nenhum cadastrado.")).toBeTruthy();
    expect(screen.queryByText("Nada encontrado.")).toBeNull();
  });

  it("filtro sem resultado anuncia o textoSemResultado — e NÃO o vazio", () => {
    montar();
    fireEvent.click(gatilho());
    fireEvent.change(campoBusca(), { target: { value: "zzz" } });
    expect(screen.getByText("Nada encontrado.")).toBeTruthy();
    expect(screen.queryByText("Nenhum cadastrado.")).toBeNull();
  });

  it("carregando não deixa o textoVazio mentir", () => {
    // `useProfissionais().data` é `undefined` durante a carga ⇒ opcoes: []. Sem esta separação o
    // componente diria "nenhum cadastrado" a quem tem cadastro.
    montar({ opcoes: [], carregando: true });
    fireEvent.click(gatilho());
    expect(screen.queryByText("Nenhum cadastrado.")).toBeNull();
  });
});

describe("Combobox — ARIA estrutural", () => {
  it("a lista é um listbox e as opções são options com aria-selected", () => {
    montar({ selecionado: "b" });
    fireEvent.click(gatilho());
    expect(screen.getByRole("listbox")).toBeTruthy();
    const opcoes = screen.getAllByRole("option");
    expect(opcoes).toHaveLength(3);
    expect(opcoes[1]!.getAttribute("aria-selected")).toBe("true");
    expect(opcoes[0]!.getAttribute("aria-selected")).toBe("false");
  });

  it("o campo de busca aponta a lista por aria-controls", () => {
    montar();
    fireEvent.click(gatilho());
    expect(campoBusca().getAttribute("aria-controls")).toBe(
      screen.getByRole("listbox").id
    );
    expect(campoBusca().getAttribute("aria-autocomplete")).toBe("list");
  });
});

describe("Combobox — não submete formulário (invariantes-guard, invariante 3)", () => {
  it("🔴 gatilho e opções são type=button", () => {
    montar();
    expect(gatilho().getAttribute("type")).toBe("button");
    fireEvent.click(gatilho());
    for (const o of screen.getAllByRole("option")) {
      expect(o.getAttribute("type")).toBe("button");
    }
  });

  it("🔴 clicar no gatilho dentro de um <form> NÃO submete", () => {
    const onSubmit = vi.fn((e: React.FormEvent) => e.preventDefault());
    render(
      <form onSubmit={onSubmit}>
        <Combobox
          opcoes={OPCOES}
          selecionado={null}
          onSelecionar={() => {}}
          rotuloAcessivel="Profissional"
          {...TEXTOS}
        />
        <button type="submit">Salvar</button>
      </form>
    );
    fireEvent.click(gatilho());
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("🔴 Enter com filtro SEM resultado não submete o form", () => {
    // O FusoSelect só chamava preventDefault quando havia resultado — este é o caminho furado.
    const onSubmit = vi.fn((e: React.FormEvent) => e.preventDefault());
    render(
      <form onSubmit={onSubmit}>
        <Combobox
          opcoes={OPCOES}
          selecionado={null}
          onSelecionar={() => {}}
          rotuloAcessivel="Profissional"
          {...TEXTOS}
        />
        <button type="submit">Salvar</button>
      </form>
    );
    fireEvent.click(gatilho());
    fireEvent.change(campoBusca(), { target: { value: "zzz" } });
    fireEvent.keyDown(campoBusca(), { key: "Enter" });
    expect(onSubmit).not.toHaveBeenCalled();
  });
});

describe("Combobox — escala do #20", () => {
  it("renderiza 418 opções (a lista IANA completa) sem virtualização", () => {
    const muitas: OpcaoCombobox[] = Array.from({ length: 418 }, (_, i) => ({
      chave: `tz-${i}`,
      rotulo: `Zona ${i}`
    }));
    montar({ opcoes: muitas });
    fireEvent.click(gatilho());
    expect(screen.getAllByRole("option")).toHaveLength(418);
  });
});

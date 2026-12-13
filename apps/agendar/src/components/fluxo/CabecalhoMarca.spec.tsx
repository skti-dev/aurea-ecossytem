import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { CabecalhoMarca } from "./CabecalhoMarca";
import { CARTAO } from "./estilo";
import { BOTAO_TEXTO_IOS, BOTAO_TEXTO_IOS_CAPA } from "../VoltarIOS";

/**
 * core/0048 — o cabeçalho do fluxo, extraído do `AgendarPage`. Sem Capa, a marcação é a de antes (as classes abaixo
 * foram copiadas da página antes da extração); na Capa, sobre a faixa, sem cartão branco e sem o bloco da sessão.
 */
const props = {
  logoUrl: "https://img.exemplo/logo.png",
  nome: "Studio Lume",
  olho: "Agende seu horário",
  entrar: <button type="button">Entrar</button>,
  progresso: <div data-progresso="" />
};

describe("CabecalhoMarca", () => {
  it("sem Capa: o cartão de antes, com o bloco da sessão dentro", () => {
    const html = renderToStaticMarkup(
      <CabecalhoMarca capa={false} {...props}>
        <div data-sessao="">Você entrou como</div>
      </CabecalhoMarca>
    );
    expect(html).toContain(`class="${CARTAO} flex flex-col gap-4"`);
    expect(html).toContain('class="h-12 w-12 shrink-0 rounded-forma-md object-contain"');
    expect(html).toContain('class="text-[11px] font-semibold uppercase tracking-wider text-primaria-600"');
    expect(html).toContain('class="truncate font-titulo text-xl font-bold leading-tight text-gray-900"');
    expect(html).toContain("data-sessao");
    expect(html).toContain("Studio Lume");
  });

  it("na Capa: sobre a faixa, texto na cor calculada para o 600, sem cartão branco e sem a sessão", () => {
    const html = renderToStaticMarkup(
      <CabecalhoMarca capa {...props}>
        <div data-sessao="">Você entrou como</div>
      </CabecalhoMarca>
    );
    const header = html.slice(0, html.indexOf(">") + 1);
    expect(header).not.toContain("bg-white");
    expect(header).not.toContain(CARTAO);
    expect(html).not.toContain("data-sessao");
    expect(html).not.toMatch(/text-primaria-600|text-gray-900/);
    expect(html.match(/text-sobre-primaria-600/g)?.length).toBe(2);
    // O logo ganha um fundo branco (a faixa é colorida).
    expect(html).toContain("bg-white object-contain p-1");
  });

  it("sem nome: o texto de agendar vira o título e o olho some (como antes)", () => {
    for (const capa of [false, true]) {
      const html = renderToStaticMarkup(<CabecalhoMarca capa={capa} {...props} nome="" />);
      expect(html.match(/Agende seu horário/g)?.length).toBe(1);
      expect(html).toContain("<h1");
    }
  });
});

describe("BOTAO_TEXTO_IOS_CAPA", () => {
  it("as mesmas classes do botão de texto, só com a cor trocada", () => {
    expect(BOTAO_TEXTO_IOS_CAPA).not.toContain("text-primaria-");
    expect(BOTAO_TEXTO_IOS_CAPA.replace("text-sobre-primaria-600", "text-primaria-600")).toBe(BOTAO_TEXTO_IOS);
  });
});

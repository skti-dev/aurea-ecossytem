import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { CampoSenha } from "../components/CampoSenha";
import { AjudaRecolhivel } from "../components/AjudaRecolhivel";
import { ToastProvider } from "../contexts/ToastContext";
import { OnboardingPage } from "./OnboardingPage";
import { VerifiqueEmailPage } from "./VerifiqueEmailPage";

/**
 * core/0052 — repaginação das telas do cadastro. Render estático (sem DOM): prova o que a tela entrega no HTML — o
 * botão do olho acessível, os avisos que continuam lá (recolhidos ou não) e o fim dos emojis.
 */

const registroFalso = { name: "senha", onChange: async () => {}, onBlur: async () => {}, ref: () => {} };

function tag(html: string, nome: string, atributo: string, valor: string): string | null {
  const m = new RegExp(`<${nome}\\b[^>]*\\s${atributo}="${valor}"[^>]*>`).exec(html);
  return m ? m[0] : null;
}

/** Emojis de pictograma (o ✉️ e o ⚠️ que as telas tinham), por faixa de code point. */
function temEmoji(html: string): boolean {
  return [...html].some((c) => {
    const cp = c.codePointAt(0)!;
    return (cp >= 0x2600 && cp <= 0x27bf) || cp >= 0x1f300 || cp === 0xfe0f;
  });
}

describe("CampoSenha", () => {
  const render = (visivel: boolean) =>
    renderToStaticMarkup(
      <CampoSenha
        id="s"
        registro={registroFalso}
        visivel={visivel}
        onAlternar={() => {}}
        autoComplete="new-password"
        descritoPor="s-dica"
      />
    );

  it("oculta: input password e botão 'Mostrar senha' com aria-pressed=false", () => {
    const html = render(false);
    expect(tag(html, "input", "id", "s")).toContain('type="password"');
    const botao = tag(html, "button", "aria-label", "Mostrar senha");
    expect(botao).toContain('type="button"');
    expect(botao).toContain('aria-pressed="false"');
    expect(botao).toContain('aria-controls="s"');
    expect(botao).not.toContain("tabindex");
  });

  it("igual ao da login: só o ícone, sem texto nem tooltip", () => {
    const html = render(false);
    const conteudo = /<button\b[^>]*>([\s\S]*?)<\/button>/.exec(html)![1]!;
    expect(conteudo.replace(/<svg[\s\S]*<\/svg>/, "")).toBe("");
    expect(html).not.toContain("title=");
  });

  it("visível: input text e botão 'Ocultar senha' com aria-pressed=true", () => {
    const html = render(true);
    expect(tag(html, "input", "id", "s")).toContain('type="text"');
    expect(tag(html, "button", "aria-label", "Ocultar senha")).toContain('aria-pressed="true"');
  });

  it("o ícone é decorativo e a dica é ligada ao campo", () => {
    const html = render(false);
    expect(html).toContain('aria-hidden="true"');
    expect(tag(html, "input", "id", "s")).toContain('aria-describedby="s-dica"');
  });
});

describe("AjudaRecolhivel", () => {
  it("é um <details> nativo fechado, com o conteúdo no HTML", () => {
    const html = renderToStaticMarkup(
      <AjudaRecolhivel titulo="Não recebeu o e-mail?">
        <p>texto da ajuda</p>
      </AjudaRecolhivel>
    );
    expect(html).toMatch(/^<details\b/);
    expect(html).not.toMatch(/<details[^>]*\sopen/);
    expect(html).toMatch(/<summary[^>]*>Não recebeu o e-mail\?/);
    expect(html).toContain("texto da ajuda");
  });
});

describe("VerifiqueEmailPage", () => {
  const html = renderToStaticMarkup(
    <ToastProvider>
      <MemoryRouter initialEntries={[{ pathname: "/verifique-email", state: { email: "dentes@felizes.com" } }]}>
        <VerifiqueEmailPage />
      </MemoryRouter>
    </ToastProvider>
  );

  it("sem emoji: o envelope é ícone", () => {
    expect(temEmoji(html)).toBe(false);
    expect(html).toContain("<svg");
  });

  it("o essencial fica à vista, antes da ajuda recolhida", () => {
    const antesDaAjuda = html.slice(0, html.indexOf("<details"));
    expect(antesDaAjuda).toContain("dentes@felizes.com");
    expect(antesDaAjuda).toContain("Reenviar em");
    // vale para quem RECEBEU o e-mail — não pode ficar atrás de "Não recebeu?"
    expect(antesDaAjuda).toContain("Abra o link neste mesmo aparelho");
  });

  it("nenhuma orientação se perdeu: spam, refazer o cadastro e o link anterior estão na ajuda", () => {
    const ajuda = html.slice(html.indexOf("<details"), html.indexOf("</details>"));
    expect(ajuda).toContain("Não recebeu o e-mail?");
    expect(ajuda).toContain("spam");
    expect(ajuda).toContain("promoções");
    expect(ajuda).toContain('href="/onboarding"');
    expect(ajuda).toContain("O link do e-mail anterior continua valendo");
  });

  it("uma só ajuda recolhida, e nenhuma caixa cinza de aviso fora dela", () => {
    expect(html.match(/<details/g)).toHaveLength(1);
    const fora = html.replace(/<details[\s\S]*<\/details>/, "");
    expect(fora).not.toContain("rounded-md bg-gray-50"); // o bg-gray-50 do <main> é o fundo da página
  });
});

describe("OnboardingPage", () => {
  const html = renderToStaticMarkup(
    <ToastProvider>
      <MemoryRouter>
        <OnboardingPage />
      </MemoryRouter>
    </ToastProvider>
  );

  it("o mostrar senha é o botão do olho, não mais o texto embaixo do campo", () => {
    expect(tag(html, "button", "aria-label", "Mostrar senha")).toBeTruthy();
    expect(html).not.toMatch(/>\s*Mostrar\s*(<!-- -->)?\s*senha/);
  });

  it("as duas senhas seguem o mesmo estado (ocultas de início)", () => {
    expect(tag(html, "input", "id", "cadastro-senha")).toContain('type="password"');
    expect(tag(html, "input", "id", "cadastro-senha-confirmacao")).toContain('type="password"');
  });

  it("a dica de tamanho da senha continua, ligada ao campo", () => {
    expect(html).toContain("Uma frase é mais segura que uma palavra.");
    expect(tag(html, "input", "id", "cadastro-senha")).toContain('aria-describedby="cadastro-senha-dica"');
  });

  it("a prévia do link é uma dica de linha, não mais a caixa cinza", () => {
    expect(html).not.toContain("bg-gray-50 px-3 py-2");
    expect(html).toContain("O nome vira o seu link público de agendamento.");
    expect(tag(html, "input", "id", "cadastro-estabelecimento")).toContain(
      'aria-describedby="cadastro-estabelecimento-link"'
    );
  });

  it("o honeypot continua lá", () => {
    expect(html).toMatch(/<input[^>]*name="website"/);
  });
});

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Combobox } from "@aurea/ui";
import { Campo } from "./campos";

/** Atributo de um elemento do HTML gerado, pelo seletor simples `tag[attr]`. */
function atributo(html: string, tag: string, nome: string): string | null {
  const m = new RegExp(`<${tag}\\b[^>]*\\s${nome}="([^"]*)"`).exec(html);
  return m ? m[1]! : null;
}

const render = (el: JSX.Element) => renderToStaticMarkup(el);

describe("Campo — rótulo ligado ao controle (core/0042, #68)", () => {
  it("input simples: o `for` do rótulo é o `id` do input", () => {
    const html = render(
      <Campo label="Nome">
        <input />
      </Campo>
    );
    const id = atributo(html, "input", "id");
    expect(id).toBeTruthy();
    expect(atributo(html, "label", "for")).toBe(id);
    expect(html).not.toContain('role="group"');
  });

  it("o `id` que o controle já tem é preservado", () => {
    const html = render(
      <Campo label="Nome">
        <input id="meu-nome" />
      </Campo>
    );
    expect(atributo(html, "input", "id")).toBe("meu-nome");
    expect(atributo(html, "label", "for")).toBe("meu-nome");
  });

  it("input dentro de um `div` com sufixo e um `<p>` de ajuda (a Configuração) fica em modo controle", () => {
    const html = render(
      <Campo label="Antecedência mínima">
        <div className="flex">
          <input type="number" />
          <span>horas</span>
        </div>
        <p>Com quanto tempo de sobra o cliente precisa marcar.</p>
      </Campo>
    );
    const id = atributo(html, "input", "id");
    expect(id).toBeTruthy();
    expect(atributo(html, "label", "for")).toBe(id);
  });

  it("erro: `aria-invalid` e `aria-describedby` apontando para o texto do erro", () => {
    const html = render(
      <Campo label="Nome" erro="Informe o nome.">
        <input aria-describedby="dica-extra" />
      </Campo>
    );
    const idErro = atributo(html, "p", "id");
    expect(idErro).toBeTruthy();
    expect(atributo(html, "input", "aria-invalid")).toBe("true");
    expect(atributo(html, "input", "aria-describedby")).toBe(`dica-extra ${idErro}`);
  });

  it("`select` e `textarea` também são controles", () => {
    for (const controle of [<select key="s" />, <textarea key="t" />]) {
      const html = render(<Campo label="X">{controle}</Campo>);
      expect(html).toMatch(/<label[^>]* for="/);
    }
  });

  it("o Combobox recebe o `id` no gatilho, e o erro também", () => {
    const html = render(
      <Campo label="Profissional" erro="Escolha um.">
        <Combobox
          opcoes={[]}
          selecionado={null}
          onSelecionar={() => undefined}
          textoVazio="Nenhum"
          textoSemResultado="Nada encontrado"
        />
      </Campo>
    );
    const id = atributo(html, "button", "id");
    expect(id).toBeTruthy();
    expect(atributo(html, "label", "for")).toBe(id);
    expect(atributo(html, "button", "aria-invalid")).toBe("true");
  });

  it("`input type=hidden` não conta como controle", () => {
    const html = render(
      <Campo label="Cor">
        <input type="hidden" />
        <input type="color" />
      </Campo>
    );
    expect(atributo(html, "label", "for")).toBeTruthy();
  });

  it("grupo (dois controles ou botões): `role=group` rotulado pelo texto, sem `<label>` órfão", () => {
    const html = render(
      <Campo label="Dias" erro="Escolha ao menos um.">
        <div>
          <input type="checkbox" />
          <input type="checkbox" />
        </div>
      </Campo>
    );
    expect(html).not.toContain("<label");
    const idRotulo = atributo(html, "span", "id");
    expect(html).toContain(`role="group" aria-labelledby="${idRotulo}"`);
    expect(html).toContain(`aria-describedby="${atributo(html, "p", "id")}"`);
  });

  it("botões sem controle de formulário também viram grupo", () => {
    const html = render(
      <Campo label="Gênero das palavras">
        <div>
          <button type="button">Masculino</button>
          <button type="button">Feminino</button>
        </div>
      </Campo>
    );
    expect(html).toContain('role="group"');
  });
});

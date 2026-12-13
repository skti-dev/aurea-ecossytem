import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Guardas estruturais da repaginação do fluxo (core/0047). O agendar não tem teste de componente; o que a crítica da
 * spec achou de perigoso no desenho vira regra lida no fonte.
 */
const semComentarios = (fonte: string) =>
  fonte.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\{\/\*[\s\S]*?\*\/\}/g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
const ler = (caminho: string) => semComentarios(readFileSync(join(__dirname, caminho), "utf8"));
const PRESET = readFileSync(join(__dirname, "..", "..", "..", "packages", "config", "tailwind", "preset.js"), "utf8");

describe("fluxo do agendar (core/0047)", () => {
  it("G1: o confirmar é o ÚNICO submit da tela, dentro do formulário de dados", () => {
    const pagina = ler("pages/AgendarPage.tsx");
    const submits = pagina.match(/type="submit"/g) ?? [];
    expect(submits).toHaveLength(1);
    const form = pagina.indexOf("<form noValidate onSubmit={enviarDados}");
    const fimForm = pagina.indexOf("</form>", form);
    const submit = pagina.indexOf('type="submit"');
    expect(form).toBeGreaterThan(-1);
    expect(submit).toBeGreaterThan(form);
    expect(submit).toBeLessThan(fimForm);
  });

  it("G2: animação de entrada nunca segura o último quadro (transform sobrando prende os filhos fixed)", () => {
    for (const nome of ["entra-frente", "entra-tras", "sobe", "brota", "pulso", "treme"]) {
      const linha = new RegExp(`"?${nome}"?:\\s*"${nome} [^"]*"`).exec(PRESET)?.[0];
      expect(linha, nome).toBeDefined();
      expect(linha, nome).not.toMatch(/\b(forwards|both)\b/);
    }
  });

  it("G3: a barra do carrinho fica FORA da transição de passo", () => {
    const pagina = ler("pages/AgendarPage.tsx");
    const fimTransicao = pagina.lastIndexOf("</TransicaoPasso>");
    const barra = pagina.indexOf("<BarraCarrinho");
    expect(fimTransicao).toBeGreaterThan(-1);
    expect(barra).toBeGreaterThan(fimTransicao);
    expect(pagina.match(/<BarraCarrinho/g)).toHaveLength(1);
  });

  it("G4: o tema só escreve a forma pelo mapa fixo (nada da rede chega cru ao CSS)", () => {
    const tema = ler("components/TemaTenant.tsx");
    expect(tema).toContain("varsDaForma(forma)");
    expect(tema).not.toMatch(/setProperty\(\s*["'`]--raio/);
    expect(tema).not.toMatch(/style=\{\{[^}]*borderRadius/);
  });
});

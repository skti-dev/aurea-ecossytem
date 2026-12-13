import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * Guarda estrutural do nome do estabelecimento no painel (core/0016).
 *
 * O `tenant` do `AuthContext` só é preenchido no login e fica `null` depois de um F5 — lido como
 * fonte do nome, ele fazia as mensagens de WhatsApp saírem sem o nome, sem erro nenhum. A fonte
 * passou a ser `useEstabelecimento()`. Este guarda impede que o atalho volte por cópia.
 */
const RAIZ_SRC = dirname(fileURLToPath(import.meta.url));

function semComentarios(fonte: string): string {
  return fonte.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
}

function fontes(raiz: string): Array<{ caminho: string; conteudo: string }> {
  const saida: Array<{ caminho: string; conteudo: string }> = [];
  for (const entrada of readdirSync(raiz, { withFileTypes: true })) {
    const caminho = join(raiz, entrada.name);
    if (entrada.isDirectory()) {
      saida.push(...fontes(caminho));
    } else if (
      (entrada.name.endsWith(".ts") || entrada.name.endsWith(".tsx")) &&
      !entrada.name.includes(".spec.")
    ) {
      saida.push({ caminho, conteudo: semComentarios(readFileSync(caminho, "utf8")) });
    }
  }
  return saida;
}

const curto = (caminho: string) => relative(RAIZ_SRC, caminho).split("\\").join("/");

describe("a fonte do nome do estabelecimento", () => {
  it("ninguém lê `tenant.nome` do AuthContext (fica null depois de um F5)", () => {
    const culpados = fontes(RAIZ_SRC)
      .filter(({ conteudo }) => /\btenant\??\.nome\b/.test(conteudo))
      .map(({ caminho }) => curto(caminho));
    expect(culpados).toEqual([]);
  });

  it("as mensagens de WhatsApp da reserva usam `useEstabelecimento`", () => {
    const arquivo = fontes(RAIZ_SRC).find(
      ({ caminho }) => curto(caminho) === "components/ReservaDetalheSheet.tsx"
    );
    expect(arquivo).toBeDefined();
    expect(arquivo!.conteudo).toMatch(/useEstabelecimento\(\)/);
    expect(arquivo!.conteudo).toMatch(/mensagensDaReserva\(reserva, estabelecimento\?\.nome\)/);
  });
});

describe("o nome do estabelecimento fora do paywall (core/0040, #78)", () => {
  const renderizaCard = /<CardEstabelecimento\b/;

  it("o card é renderizado pela tela Conta, e só por ela", () => {
    const quem = fontes(RAIZ_SRC)
      .filter(({ conteudo }) => renderizaCard.test(conteudo))
      .map(({ caminho }) => curto(caminho));
    // A Personalização fica atrás do `ExigeAssinatura`: o card voltar para lá trancaria o nome de quem venceu.
    expect(quem).toEqual(["pages/ContaPage.tsx"]);
  });

  it("o histórico só é montado pelo card, e só para o dono", () => {
    const card = fontes(RAIZ_SRC).find(({ caminho }) => curto(caminho) === "components/CardEstabelecimento.tsx");
    expect(card).toBeDefined();
    expect(card!.conteudo).toMatch(/\{podeEditar && \(\s*<div[^>]*>\s*<HistoricoNome \/>/);
    const quem = fontes(RAIZ_SRC)
      .filter(({ conteudo }) => /<HistoricoNome\b/.test(conteudo))
      .map(({ caminho }) => curto(caminho));
    expect(quem).toEqual(["components/CardEstabelecimento.tsx"]);
  });
});

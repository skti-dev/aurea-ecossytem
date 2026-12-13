import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it, expect } from "vitest";

/**
 * TESTE ESTRUTURAL do `Combobox` — no padrão dos `*.gate.spec.ts` da casa
 * (`apps/api/src/core/admin/routes.gate.spec.ts`, `apps/admin/src/guardas.gate.spec.ts`).
 *
 * Ele não exercita comportamento: lê o **próprio código-fonte** e afirma o que nenhum teste de
 * unidade alcança.
 *
 * ## Por que existe
 *
 * A spec **core/0012** decidiu que o `Combobox` **não pode** ganhar busca no servidor ("digite para
 * buscar"). É aí que um seletor deixa de ser apresentação e vira consulta — e consulta precisa de
 * dono, porque o Aurea isola por tenant.
 *
 * O `invariantes-guard` da 0012 mostrou que dizer "está travado pela assinatura do componente" era
 * **circular**: a assinatura é justamente o que se quer proteger, e acrescentar `onBuscar?` a uma
 * interface TypeScript opcional é **uma linha** que não quebra typecheck de consumidor nenhum e não
 * reprova teste nenhum. Não há `eslint-plugin-jsx-a11y`, não há regra custom, e não há CI. A regra
 * era **prosa**.
 *
 * ⚠️ E a pressão já está agendada no roadmap: o **#67** (lista completa de países) e o **#20** (418
 * fusos) apontam para esta superfície, e a saída comercialmente óbvia para uma lista grande é
 * "digite para buscar". Quem fizer o #20 não vai ler o `plan.md` de uma spec fechada meses antes.
 *
 * ## As duas metades
 *
 * 1. **Sem rede.** Padrões proibidos no fonte.
 * 2. **Lista congelada de props** — e esta é a metade que importa. Uma lista de nomes *proibidos*
 *    não pegaria nada: o próximo nome não vai ser `onBuscar`, vai ser `carregarOpcoes`. Congelar o
 *    conjunto faz prop nova reprovar **por adição**, obrigando quem acrescenta a vir aqui e
 *    decidir conscientemente.
 */

const __dirname = dirname(fileURLToPath(import.meta.url));

/** Remove comentários antes de casar — senão o próprio docstring acima reprovaria o teste. */
function semComentarios(fonte: string): string {
  return fonte.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
}

const ler = (arquivo: string) =>
  semComentarios(readFileSync(join(__dirname, arquivo), "utf8"));

const FONTES = {
  "combobox.tsx": ler("combobox.tsx"),
  "combobox-nav.ts": ler("combobox-nav.ts")
};

/**
 * O conjunto de props do `Combobox`. **Mexer aqui é decisão de spec, não refatoração.**
 * Acrescentar uma prop de busca no servidor (`onBuscar`, `carregarOpcoes`, `buscarOpcoes`…) faz
 * este teste reprovar, e é exatamente o ponto.
 */
const PROPS_CONGELADAS = [
  "opcoes",
  "selecionado",
  "onSelecionar",
  "id",
  "className",
  "placeholder",
  "desabilitado",
  "carregando",
  "variante",
  "rotuloAcessivel",
  "textoVazio",
  "textoSemResultado"
].sort();

describe("gate do Combobox — a regra negativa da core/0012", () => {
  it("não fala com a rede", () => {
    const proibidos = [
      "fetch",
      "XMLHttpRequest",
      "useQuery",
      "axios",
      "navigator.sendBeacon",
      "EventSource",
      "WebSocket"
    ];
    for (const [arquivo, fonte] of Object.entries(FONTES)) {
      for (const p of proibidos) {
        expect(fonte, `${arquivo} não pode conter "${p}"`).not.toContain(p);
      }
    }
  });

  it("não é assíncrono — nada de Promise, async ou await", () => {
    for (const [arquivo, fonte] of Object.entries(FONTES)) {
      expect(fonte, `${arquivo}: sem "async"`).not.toMatch(/\basync\b/);
      expect(fonte, `${arquivo}: sem "await"`).not.toMatch(/\bawait\b/);
      expect(fonte, `${arquivo}: sem "Promise"`).not.toMatch(/\bPromise\b/);
    }
  });

  it("🔴 as props do Combobox batem com a lista congelada (prop nova reprova por ADIÇÃO)", () => {
    const fonte = FONTES["combobox.tsx"];

    // O bloco de tipo da assinatura: do `}: {` que fecha a desestruturação até o `}) {` do corpo.
    const bloco = fonte.match(/\}:\s*\{([\s\S]*?)\n\}\)\s*\{/);
    expect(bloco, "não achei o bloco de tipo das props em combobox.tsx").toBeTruthy();

    const encontradas = [
      ...bloco![1]!.matchAll(/^\s{2}(\w+)\??:/gm)
    ].map((m) => m[1]!);

    expect(encontradas.sort()).toEqual(PROPS_CONGELADAS);
  });

  it("o miolo puro não importa React nem toca no DOM", () => {
    const nav = FONTES["combobox-nav.ts"];
    expect(nav).not.toMatch(/from "react"/);
    expect(nav).not.toMatch(/\bdocument\b/);
    expect(nav).not.toMatch(/\bwindow\b/);
  });

  it("🔴 o gatilho e as opções declaram type=\"button\"", () => {
    // Sem o atributo a spec HTML manda `submit`, e o componente vive dentro de formulários reais.
    // A suíte de comportamento também cobre isto; aqui é a trava estrutural contra a refatoração
    // futura que "limpa" o atributo por achá-lo redundante.
    const ocorrencias = FONTES["combobox.tsx"].match(/type="button"/g) ?? [];
    expect(ocorrencias.length).toBeGreaterThanOrEqual(2);
  });
});

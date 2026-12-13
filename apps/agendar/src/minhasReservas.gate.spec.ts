import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * TESTE ESTRUTURAL de "Minhas reservas" (0024), no padrão de `reservaToken.gate.spec.ts` — o
 * `agendar` não tem testing-library, e o que importa aqui é a FORMA do código que carrega as
 * decisões da crítica:
 * - o link na faixa só aparece sem carrinho e sem hold (sair da página os desfaria — G2);
 * - a página trata o 402 com a tela de indisponível ANTES do "Entre para ver" (G1, C13);
 * - a lista tem o dono na chave e sai do cache no Sair, no Entrar e no 401 (G3, C10);
 * - cancelar invalida a lista (C6).
 */

const __dirname = dirname(fileURLToPath(import.meta.url));

/** Remove comentários antes de casar — os comentários desta feature CITAM o que ela exige. */
function semComentarios(fonte: string): string {
  return fonte.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
}

const ler = (caminho: string) => semComentarios(readFileSync(join(__dirname, caminho), "utf8"));

/** O corpo de `export function <nome>` até o próximo `export function`. */
function funcao(fonte: string, nome: string): string {
  const corpo = fonte.slice(fonte.indexOf(`export function ${nome}`));
  const fim = corpo.indexOf("\nexport function", 1);
  return fim === -1 ? corpo : corpo.slice(0, fim);
}

describe("Minhas reservas — a forma que carrega as decisões (0024)", () => {
  it("o link da faixa só aparece sem carrinho e sem hold", () => {
    const pagina = ler("pages/AgendarPage.tsx");
    expect(pagina).toMatch(/podeIrParaMinhasReservas\s*=\s*itens\.length\s*===\s*0\s*&&\s*!hold/);
    const link = pagina.indexOf("/minhas-reservas");
    const guarda = pagina.lastIndexOf("podeIrParaMinhasReservas &&", link);
    expect(link).toBeGreaterThan(-1);
    expect(guarda).toBeGreaterThan(-1);
    // Nenhum outro caminho para a lista na página.
    expect(pagina.indexOf("/minhas-reservas", link + 1)).toBe(-1);
  });

  it("o Sair confirma antes (encerra todos os aparelhos), nas duas telas", () => {
    expect(ler("pages/AgendarPage.tsx")).toMatch(/await confirmarSair\([^)]*\)\) sair\.mutate\(\)/);
    expect(ler("pages/MinhasReservasPage.tsx")).toMatch(/await confirmarSair\([^)]*\)\) sair\.mutate\(\)/);
    expect(ler("lib/sairTodos.ts")).toContain("Sair em todos os aparelhos?");
  });

  it("a página trata o 402 (indisponível) ANTES do estado 'Entre para ver'", () => {
    const pagina = ler("pages/MinhasReservasPage.tsx");
    const indisponivel = pagina.indexOf('"ENTITLEMENT_REQUIRED"');
    const tela = pagina.indexOf("<AgendamentoIndisponivel");
    const entre = pagina.indexOf("Entre para ver suas reservas.");
    const erroSessao = pagina.indexOf("sessao.isError");
    expect(indisponivel).toBeGreaterThan(-1);
    expect(tela).toBeGreaterThan(indisponivel);
    expect(entre).toBeGreaterThan(tela);
    // Erro de rede/5xx da sessão vira "Tentar novamente", também antes do "Entre".
    expect(erroSessao).toBeGreaterThan(-1);
    expect(erroSessao).toBeLessThan(entre);
  });

  it("a chave da lista tem o dono (e-mail) e a query só roda com sessão", () => {
    const hook = funcao(ler("hooks/useConsumidor.ts"), "useMinhasReservas");
    expect(hook).toMatch(/queryKey:\s*\["minhasReservas",\s*slug,\s*email,\s*secao\]/);
    expect(hook).toMatch(/enabled:\s*!!email/);
    expect(hook).toMatch(/initialPageParam:\s*1/);
    expect(hook).toContain("seSemSessao(");
  });

  it("Sair e o 401 limpam pela função única; Entrar esquece as reservas do anterior", () => {
    const fonte = ler("hooks/useConsumidor.ts");
    const limpar = funcao(fonte, "limparDadosDoConsumidor");
    expect(limpar).toContain("esquecerReservasDoConsumidor(qc, slug)");
    expect(fonte).toMatch(/removeQueries\(\{\s*queryKey:\s*\["minhasReservas",\s*slug\]\s*\}\)/);
    expect(fonte).toMatch(/removeQueries\(\{\s*queryKey:\s*\["reserva",\s*slug\]\s*\}\)/);
    expect(funcao(fonte, "useSair")).toContain("limparDadosDoConsumidor(qc, slug)");
    expect(funcao(fonte, "useEntrar")).toContain("esquecerReservasDoConsumidor(qc, slug)");
    expect(fonte).toMatch(/"CONSUMIDOR_SEM_SESSAO"\)\s*limparDadosDoConsumidor\(qc, slug\)/);
  });

  it("cancelar pela tela da reserva invalida a lista", () => {
    const hook = funcao(ler("hooks/useAgendamento.ts"), "useCancelarReserva");
    expect(hook).toMatch(/invalidateQueries\(\{\s*queryKey:\s*\["minhasReservas",\s*slug\]\s*\}\)/);
  });

  it("abrir marca a origem, e a tela da reserva oferece voltar para a lista só com a marca", () => {
    const hook = funcao(ler("hooks/useConsumidor.ts"), "useAbrirMinhaReserva");
    expect(hook).toMatch(/state:\s*ORIGEM_MINHAS_RESERVAS/);
    const pagina = ler("pages/ReservaTokenPage.tsx");
    expect(pagina).toMatch(/veioDeMinhasReservas\(useLocation\(\)\.state\)/);
    expect(pagina).toMatch(/deMinhasReservas &&/);
    // A tela da reserva continua sem ler a sessão (carve-out: /consumidor/sessao daria 402).
    expect(pagina).not.toContain("useSessaoConsumidor");
  });

  it("0041: excluir confirma antes (destrutivo) e diz que as reservas ficam", () => {
    expect(ler("pages/MinhasReservasPage.tsx")).toMatch(
      /await confirmarExcluirConta\([^)]*\)\) excluir\.mutate\(\)/
    );
    const modal = ler("lib/excluirConta.ts");
    expect(modal).toContain("Excluir sua conta neste estabelecimento?");
    expect(modal).toContain("Suas reservas continuam valendo");
    expect(modal).toMatch(/perigo:\s*true/);
  });

  it("0041: excluir limpa SÓ no sucesso (e no 401), marcando a tela antes de limpar", () => {
    const hook = funcao(ler("hooks/useConsumidor.ts"), "useExcluirConta");
    expect(hook).toMatch(/onSuccess:\s*\(\)\s*=>\s*\{\s*aoExcluir\(\);\s*limparDadosDoConsumidor\(qc, slug\);/);
    // No erro, só o 401 limpa: a conta ainda existe nos outros casos.
    expect(hook).toMatch(/onError:[\s\S]*"CONSUMIDOR_SEM_SESSAO"\)\s*limparDadosDoConsumidor\(qc, slug\)/);
    expect(hook).not.toMatch(/onError:\s*esquecer/);
  });

  it("0041: a tela de conta excluída vem ANTES de todos os outros estados", () => {
    const pagina = ler("pages/MinhasReservasPage.tsx");
    const excluida = pagina.indexOf("if (contaExcluida)");
    expect(excluida).toBeGreaterThan(-1);
    expect(excluida).toBeLessThan(pagina.indexOf('"ENTITLEMENT_REQUIRED"'));
    expect(excluida).toBeLessThan(pagina.indexOf("Entre para ver suas reservas."));
    expect(pagina).toContain("Sua conta foi excluída.");
  });

  it("a mensagem do 401 está no mapa", () => {
    expect(ler("lib/format.ts")).toMatch(/CONSUMIDOR_SEM_SESSAO:\s*"Entre para ver suas reservas\."/);
  });
});

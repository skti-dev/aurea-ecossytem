import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * TESTE ESTRUTURAL do pagamento online no `agendar` (agendamento/0029, T15), no padrão de
 * `reservaToken.gate.spec.ts` — o app não tem testing-library. As REGRAS estão em `lib/pagamento.spec.ts`
 * e `lib/pagamentoPendente.spec.ts`; este gate trava a FORMA que as liga às telas.
 */

const __dirname = dirname(fileURLToPath(import.meta.url));

/** Remove comentários antes de casar — os comentários desta feature CITAM o que ela exige. */
function semComentarios(fonte: string): string {
  return fonte.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
}

const ler = (caminho: string) => semComentarios(readFileSync(join(__dirname, caminho), "utf8"));

describe("pagamento online — a forma que carrega as decisões (0029)", () => {
  it("a rota de retorno mora DENTRO do TemaTenant (marca do estabelecimento e guard do 404)", () => {
    const app = ler("App.tsx");
    const rota = app.indexOf('path="/:tenantSlug/pagamento/:reservaId"');
    expect(rota).toBeGreaterThan(-1);
    const elemento = app.slice(rota, app.indexOf("/>", app.indexOf("</TemaTenant>", rota)));
    expect(elemento).toMatch(/<TemaTenant>\s*<RetornoPagamentoPage \/>\s*<\/TemaTenant>/);
  });

  it("a situação é uma query que não pergunta com a aba em segundo plano e usa a política pura", () => {
    const hook = ler("hooks/useAgendamento.ts");
    const corpo = hook.slice(hook.indexOf("export function useSituacaoPagamento"));
    expect(corpo).toMatch(/refetchIntervalInBackground:\s*false/);
    expect(corpo).toMatch(/refetchInterval:\s*\(query\)\s*=>\s*intervalo\(/);
    // O segredo é a prova de posse: não vai para a chave do cache.
    expect(corpo).toMatch(/queryKey:\s*\["situacaoPagamento",\s*slug,\s*reservaId\]/);
    expect(ler("pages/RetornoPagamentoPage.tsx")).toContain("intervaloPolling(");
  });

  it("pagar grava o pendente, troca a entrada do histórico e só então sai para o pagamento", () => {
    const pagina = ler("pages/AgendarPage.tsx");
    const corpo = pagina.slice(pagina.indexOf("async function pagar("));
    const grava = corpo.indexOf("gravarPendente(");
    const troca = corpo.search(/navigate\(caminhoRetorno\([^)]*\),\s*\{\s*replace:\s*true\s*\}\)/);
    const sai = corpo.indexOf("window.location.assign(");
    expect(grava).toBeGreaterThan(-1);
    expect(troca).toBeGreaterThan(grava);
    expect(sai).toBeGreaterThan(troca);
  });

  it("a tela de retorno confere o uuid e o pendente antes de perguntar", () => {
    const pagina = ler("pages/RetornoPagamentoPage.tsx");
    expect(pagina).toMatch(/Uuid\.safeParse\(reservaId\)\.success\s*&&\s*pendente\?\.reservaId\s*===\s*reservaId/);
    expect(pagina).toContain("<SemStorage");
  });

  it("todo estado final apaga o pendente, e a confirmada vai ao token com replace", () => {
    const pagina = ler("pages/RetornoPagamentoPage.tsx");
    const efeito = pagina.slice(pagina.indexOf("if (!final) return;"));
    const bloco = efeito.slice(0, efeito.indexOf("}, ["));
    expect(bloco).toContain("apagarPendente(slug)");
    // core/0047: a marca do check de sucesso (`RECEM_CONFIRMADA`, uma constante sem dado) é o ÚNICO acréscimo aceito.
    expect(bloco).toMatch(
      /navigate\(`\/\$\{slug\}\/reserva\/\$\{token\}`,\s*\{\s*replace:\s*true(,\s*state:\s*RECEM_CONFIRMADA)?\s*\}\)/
    );
  });

  it("nenhum dado pessoal vai para o storage: o pendente só recebe reserva e segredo", () => {
    for (const arquivo of ["pages/AgendarPage.tsx", "pages/RetornoPagamentoPage.tsx"]) {
      const chamadas = [...ler(arquivo).matchAll(/gravarPendente\([^,]+,\s*(\{[^}]*\})/g)].map((m) => m[1]!);
      expect(chamadas.length).toBeGreaterThan(0);
      for (const objeto of chamadas) {
        expect(objeto.replace(/\s+/g, " ")).toMatch(/^\{ reservaId(: [\w.]+)?, segredoHold(: [\w.]+)? \}$/);
      }
    }
    // E nada de `localStorage` no fluxo de pagamento.
    expect(ler("lib/pagamentoPendente.ts")).not.toContain("localStorage");
  });

  it("0030: reserva paga cancela só com a PRÉVIA do servidor, e o valor mostrado vai junto", () => {
    const pagina = ler("pages/ReservaTokenPage.tsx");
    // A decisão de mostrar o botão passa pela prévia (`cancelamento`), não só pelo pagamento.
    expect(pagina).toMatch(
      /podeCancelar\s*=\s*clientePodeCancelar\(r\.status,\s*pagamento,\s*r\.cancelamento \?\? null,\s*r\.jaComecou\)/
    );
    expect(pagina).toMatch(/\{podeCancelar && \(\s*<Button/);
    // O diálogo usa o texto da prévia, e o mutate leva o valor da PRÉVIA (nunca um número montado na tela).
    expect(pagina).toContain("textoPreviaCancelamento(previa");
    expect(pagina).toMatch(/cancelar\.mutate\(previa \? \{ reembolsoEsperadoCentavos: previa\.reembolsoCentavos \} : \{\}\)/);
    // Sem prévia (api antiga, pagamento em andamento), continua mandando falar com o estabelecimento.
    expect(pagina).toContain("MENSAGEM_CANCELAR_RESERVA_PAGA");
  });

  it("0039: reserva que já começou não oferece cancelar, e o 409 relê a reserva no hook", () => {
    const pagina = ler("pages/ReservaTokenPage.tsx");
    expect(pagina).toContain("MENSAGEM_RESERVA_JA_COMECOU");
    const hook = ler("hooks/useAgendamento.ts");
    const bloco = hook.slice(hook.indexOf("export function useCancelarReserva"));
    expect(bloco.slice(0, bloco.indexOf("\n}\n"))).toMatch(
      /RESERVA_JA_COMECOU[\s\S]*invalidateQueries\(\{ queryKey: \["reserva", slug, token\] \}\)/
    );
  });

  it("0030: o 409 de condição mudada relê a reserva (no hook, onde um gate alcança)", () => {
    const hook = ler("hooks/useAgendamento.ts");
    const bloco = hook.slice(hook.indexOf("export function useCancelarReserva"));
    expect(bloco.slice(0, bloco.indexOf("\n}\n"))).toMatch(
      /CONDICAO_DE_REEMBOLSO_MUDOU[\s\S]*invalidateQueries\(\{ queryKey: \["reserva", slug, token\] \}\)/
    );
  });
});

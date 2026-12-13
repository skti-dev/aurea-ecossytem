import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * GUARDA ESTRUTURAL: notificação pós-commit sempre com prazo (core/0025, D6).
 *
 * A conexão da fila de notificações tem `maxRetriesPerRequest: null` (exigência do BullMQ) e espera o Redis voltar —
 * um `await` direto deixaria a resposta da mutação, já gravada, pendurada durante a queda inteira. Toda chamada da
 * fachada (`notificacoes.aoConfirmar/aoCancelar/aoCancelarPeloCliente/aoReagendar`) nos serviços passa pelo
 * `comPrazo(…, PRAZO_ENFILEIRAR_POS_COMMIT_MS, aviso)`.
 *
 * Fora dela, de propósito: o `ReconciliarPagamentosService` (worker — `fila.agendar` direto do e-mail de reembolso, sem
 * resposta esperando).
 */

const RAIZ_API = join(__dirname, "..", "..", "..", "..");
const SERVICOS = join(RAIZ_API, "src", "modules", "agendamento", "services");

/** Quem chama a fachada hoje — afirmado, para o gate nunca ficar verde por não achar nada. */
const ESPERADOS = [
  "src/modules/agendamento/services/pagamentos/FinalizarPagamentoService.ts",
  "src/modules/agendamento/services/reservas/CancelarReservaPainelService.ts",
  "src/modules/agendamento/services/reservas/CancelarReservaPorTokenService.ts",
  "src/modules/agendamento/services/reservas/ReagendarItemService.ts",
  "src/modules/agendamento/services/reservas/confirmarReservaDoHold.ts"
].sort();

/** Uma chamada da fachada: `notificacoes.aoX(` ou `this.notificacoes.aoX(`. */
const CHAMADA = /\bnotificacoes\.ao\w+\s*\(/g;
/** A mesma chamada, como 1º argumento do `comPrazo(` (pode quebrar linha). */
const COM_PRAZO = /\bcomPrazo\(\s*(?:this\.)?notificacoes\.ao\w+\s*\(/g;

function semComentarios(fonte: string): string {
  return fonte.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
}

/** Quantas chamadas da fachada ficaram SEM o `comPrazo`. */
function semPrazo(fonte: string): number {
  const limpa = semComentarios(fonte);
  return (limpa.match(CHAMADA) ?? []).length - (limpa.match(COM_PRAZO) ?? []).length;
}

function fontes(raiz: string): Array<{ caminho: string; conteudo: string }> {
  const saida: Array<{ caminho: string; conteudo: string }> = [];
  for (const entrada of readdirSync(raiz, { withFileTypes: true })) {
    const caminho = join(raiz, entrada.name);
    if (entrada.isDirectory()) saida.push(...fontes(caminho));
    else if (entrada.name.endsWith(".ts") && !entrada.name.includes(".spec.")) {
      saida.push({ caminho, conteudo: readFileSync(caminho, "utf8") });
    }
  }
  return saida;
}

function relativo(caminho: string): string {
  return relative(RAIZ_API, caminho).split("\\").join("/");
}

describe("[core/0025] notificação pós-commit com prazo", () => {
  const TODAS = fontes(SERVICOS);

  it("quem chama a fachada é a lista esperada (nada de verde vazio)", () => {
    const chamadores = TODAS.filter(({ conteudo }) => semComentarios(conteudo).match(CHAMADA))
      .map(({ caminho }) => relativo(caminho))
      .sort();
    expect(chamadores).toEqual(ESPERADOS);
  });

  it("toda chamada da fachada passa pelo comPrazo", () => {
    const faltando = TODAS.filter(({ conteudo }) => semPrazo(conteudo) !== 0).map(({ caminho }) => relativo(caminho));
    expect(faltando).toEqual([]);
  });

  it("o padrão reprova a chamada direta e aceita o molde em várias linhas", () => {
    expect(semPrazo(`await this.notificacoes.aoCancelar(tenantId, reservaId);`)).toBe(1);
    expect(
      semPrazo(`await comPrazo(\n  this.notificacoes.aoCancelar(tenantId, id),\n  PRAZO_ENFILEIRAR_POS_COMMIT_MS,\n  aviso\n);`)
    ).toBe(0);
    expect(semPrazo(`await comPrazo(notificacoes.aoConfirmar(t, r), PRAZO, aviso);`)).toBe(0);
    expect(semPrazo(`// await this.notificacoes.aoCancelar(t, r);`)).toBe(0);
  });
});

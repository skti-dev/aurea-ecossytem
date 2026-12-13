import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * GUARDA ESTRUTURAL: trava de negócio nasce pelo `comTrava` (agendamento/0033).
 *
 * Uma trava `SET NX PX` de prazo fixo cai inteira num salto de relógio do Redis (~31 s no dev), e outro processo
 * entra no meio do corpo. A correção mora num lugar só (`comTrava.ts`, renovada) — e um `tentarSegurar` novo, direto
 * num serviço, voltaria em silêncio ao prazo fixo. Esta lista fechada é o que impede.
 *
 * Os outros usos de `tentarSegurar` NÃO são travas de corpo, e por isso ficam de fora do helper:
 * - o hold do horário (5 min, prazo de checkout; o banco decide a ocupação pelo `expiraEm`);
 * - a re-trava do hold por NX no pagamento (o mesmo hold);
 * - as marcas das notificações (`notif:enviado`, pausa do aviso), que são prazos, não exclusão de corpo.
 *
 * ⚠️ Se este teste quebrou porque nasceu um `tentarSegurar`: se é trava de um trecho de código, use o `comTrava`;
 * se é prazo de verdade (hold, marca), acrescente o arquivo à lista dizendo por quê.
 */

const RAIZ_API = join(__dirname, "..", "..", "..", "..");
const RAIZES = [join(RAIZ_API, "src"), join(RAIZ_API, "scripts")];

/** Quem chama `.tentarSegurar(` direto. Caminhos relativos a `apps/api`, com `/`. */
const CHAMADORES = [
  /** O helper da trava renovada. */
  "src/shared/infra/contadores/comTrava.ts",
  /** O hold do horário (0003): prazo de checkout. */
  "src/modules/agendamento/services/reservas/CriarHoldService.ts",
  /** A re-trava do mesmo hold por NX quando a prova vem pelo hash (0029). */
  "src/modules/agendamento/services/pagamentos/IniciarPagamentoService.ts",
  /** Marca "já enviado" e pausa do aviso (0032, #157). */
  "src/modules/agendamento/services/notificacoes/ProcessarNotificacaoService.ts"
].sort();

function semComentarios(fonte: string): string {
  return fonte.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
}

function fontes(raiz: string): Array<{ caminho: string; conteudo: string }> {
  if (!existsSync(raiz)) return [];
  const saida: Array<{ caminho: string; conteudo: string }> = [];
  for (const entrada of readdirSync(raiz, { withFileTypes: true })) {
    const caminho = join(raiz, entrada.name);
    if (entrada.isDirectory()) {
      if (entrada.name === "node_modules" || entrada.name === "dist") continue;
      saida.push(...fontes(caminho));
    } else if (/\.(?:ts|mjs|js)$/.test(entrada.name) && !entrada.name.includes(".spec.")) {
      saida.push({ caminho, conteudo: semComentarios(readFileSync(caminho, "utf8")) });
    }
  }
  return saida;
}

function relativo(caminho: string): string {
  return relative(RAIZ_API, caminho).split("\\").join("/");
}

/** A CHAMADA (`holds.tentarSegurar(`), não a definição do método nas implementações do `HoldStore`. */
const CHAMA_TENTAR_SEGURAR = /\.tentarSegurar\s*\(/;
/** As constantes de prazo fixo que a 0033 aposentou. */
const PRAZO_FIXO_ANTIGO = /\b(?:TRAVA_PAGAMENTO_MS|TRAVA_TARDIA_MS|LOCK_TTL_MS)\b/;

const TODAS = RAIZES.flatMap(fontes);

describe("[agendamento/0033] travas de negócio pelo comTrava", () => {
  it("a lista de quem chama tentarSegurar direto é FECHADA", () => {
    const encontrados = TODAS.filter(({ conteudo }) => CHAMA_TENTAR_SEGURAR.test(conteudo))
      .map(({ caminho }) => relativo(caminho))
      .sort();
    expect(encontrados).toEqual(CHAMADORES);
  });

  it("nenhum prazo fixo de trava sobrou", () => {
    const comPrazo = TODAS.filter(({ conteudo }) => PRAZO_FIXO_ANTIGO.test(conteudo)).map(({ caminho }) =>
      relativo(caminho)
    );
    expect(comPrazo).toEqual([]);
  });

  it("as travas migradas usam o comTrava", () => {
    // 0034: o `FinalizarPagamentoService.ts` saiu desta lista — a trava "horario-tardio" deu lugar à trava da
    // ocupação no banco (`ocupacao.ts`); a dele agora é só a `pagamento:<id>`, que a `travaPagamento.ts` (aqui) faz
    // pelo `comTrava`. O reagendar segue com a trava da reserva (0027).
    for (const arquivo of [
      "src/modules/agendamento/services/pagamentos/travaPagamento.ts",
      "src/modules/agendamento/services/reservas/ReagendarItemService.ts"
    ]) {
      const fonte = TODAS.find(({ caminho }) => relativo(caminho) === arquivo);
      expect(fonte, `${arquivo} existe`).toBeDefined();
      expect(fonte!.conteudo).toMatch(/\bcomTrava\(/);
    }
  });
});

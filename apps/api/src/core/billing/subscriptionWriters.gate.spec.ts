import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * GUARDA ESTRUTURAL: quem pode escrever em `Subscription` (0013).
 *
 * ## O vão que este arquivo fecha — e que existia ANTES desta spec
 *
 * A 0008 afirma que "o admin não escreve em `Subscription`" e trava isso por regex. Só que a
 * varredura dela roda sobre `fontes(RAIZ_ADMIN)` — **apenas `src/core/admin/`**. O escopo largo
 * (`src/` + `scripts/`) é usado lá exclusivamente para o append-only de `AuditoriaAdmin`.
 * Resultado: fora do admin, **nada** dizia quem escreve o estado de cobrança.
 *
 * Isso não incomodava enquanto havia um escritor e ele estava atrás de uma superfície com
 * assinatura criptográfica. A 0013 acrescenta três — e dois deles rodam **fora do HTTP**, sem
 * `withTenant`, sem sessão, sem nada que um revisor reconheça como fronteira. É o momento certo
 * de nomear a lista.
 *
 * ⚠️ `scripts/` entra na varredura, e o comentário da 0008 é a profecia literal disto:
 * *"um script de 'limpar auditoria antiga' é uma ideia plausível de operação, e ele nasceria
 * fora de `src/`, onde nenhuma asserção olharia."* Troque por "ressincronizar assinatura" e é
 * esta feature.
 *
 * Forma herdada de `admin/routes.gate.spec.ts`: allowlist nomeada + varredura de fonte sem
 * comentários. Nome e padrão são os da casa de propósito — inventar um terceiro formato para o
 * mesmo problema é como padrões divergem.
 *
 * ⚠️ **Se este teste quebrou, a resposta quase nunca é acrescentar o arquivo à lista.** É
 * perguntar por que um caminho novo está escrevendo cobrança, e se ele não deveria delegar a
 * `AplicarAssinaturaStripeService` — que é o ponto inteiro da extração da 0013: uma assinatura,
 * um caminho de escrita.
 */

const RAIZ_SRC = join(__dirname, "..", "..");
const RAIZ_SCRIPTS = join(__dirname, "..", "..", "..", "scripts");

/**
 * Os escritores legítimos de `Subscription`, e por que cada um é legítimo.
 *
 * ⚠️ Caminhos relativos à raiz de `apps/api`, com `/` — a normalização existe para o guarda não
 * passar verde no Windows por acaso de separador.
 */
const ESCRITORES = [
  /** O caminho de escrita ÚNICO do estado vindo do gateway (0013). */
  "src/core/billing/services/AplicarAssinaturaStripeService.ts",
  /** A trilha da FATURA, independente da assinatura por decisão da 0005. */
  "src/core/billing/services/ProcessarEventoStripeService.ts",
  /** O aviso de cobrança na ressincronização — mesma trilha da fatura, ver o docstring de lá. */
  "src/core/billing/services/RessincronizarAssinaturaService.ts",
  /**
   * ⚠️ Estes dois escrevem **só `reconciliadoEm`** — o carimbo de cooldown, que não é estado de
   * cobrança: não muda `status`, `planoKey`, `fimDoPeriodo` nem `pagamentoPendente`. Entram na
   * lista porque a regex é (e deve ser) grossa: ela pergunta "quem toca a tabela", não "quem
   * toca o dinheiro", e afinar a pergunta abriria a porta para um escritor de verdade passar
   * por "ah, esse só carimba".
   *
   * O carimbo é escrito ANTES da chamada ao Stripe nos dois — é o compromisso de não tentar de
   * novo tão cedo, e ele tem de valer mesmo quando a chamada falha.
   */
  "src/core/subscriptions/services/ObterAssinaturaService.ts",
  "src/core/subscriptions/services/ReconciliarAssinaturasService.ts",
  /**
   * Nascimento da assinatura: é aqui que o trial começa, dentro da transação que cria o tenant
   * (0006 — o cadastro só vira estabelecimento depois do e-mail confirmado).
   */
  "src/core/onboarding/services/ConfirmarCadastroService.ts",
  /** Dados de desenvolvimento. */
  "prisma/seed.ts",
  /** Ferramenta de DESENVOLVIMENTO: fabrica estado para testar a tela sem esperar 14 dias. */
  "scripts/assinatura.ts"
].sort();

/**
 * Escritas do Prisma no modelo, e SQL cru que alcance a tabela.
 *
 * O SQL cru entra porque a allowlist seria teatro sem ele: `$executeRaw` sobre `subscriptions`
 * faz exatamente a mesma coisa que um `update`, e não casaria com o primeiro padrão.
 */
const PADRAO_ESCRITA =
  /\.subscription\.(update|updateMany|create|createMany|upsert|delete|deleteMany)\b/;
const PADRAO_SQL_CRU = /\$(?:execute|query)Raw[\s\S]{0,200}?subscriptions/i;

/**
 * Remove comentários antes de procurar os padrões.
 *
 * ⚠️ Não é asseio — sem isto o guarda dá falso positivo em si mesmo e nos docstrings desta
 * feature, que CITAM as chamadas para explicar quem pode fazê-las. Um guarda que acusa a
 * própria documentação é um guarda que alguém desliga na primeira semana.
 */
function semComentarios(fonte: string): string {
  return fonte.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
}

function fontes(raiz: string): Array<{ caminho: string; conteudo: string }> {
  const saida: Array<{ caminho: string; conteudo: string }> = [];
  for (const entrada of readdirSync(raiz, { withFileTypes: true })) {
    const caminho = join(raiz, entrada.name);
    if (entrada.isDirectory()) {
      if (entrada.name === "node_modules" || entrada.name === "dist") continue;
      saida.push(...fontes(caminho));
    } else if (entrada.name.endsWith(".ts") && !entrada.name.includes(".spec.")) {
      saida.push({ caminho, conteudo: semComentarios(readFileSync(caminho, "utf8")) });
    }
  }
  return saida;
}

/** Caminho relativo à raiz de `apps/api`, sempre com `/`. */
function relativo(caminho: string): string {
  return relative(join(__dirname, "..", "..", ".."), caminho).split("\\").join("/");
}

const TODAS = [
  ...fontes(RAIZ_SRC),
  ...fontes(RAIZ_SCRIPTS),
  // O seed não mora em `src/` nem em `scripts/`, e escreve `Subscription` no onboarding de
  // desenvolvimento. Fora da varredura ele seria um escritor invisível.
  {
    caminho: join(__dirname, "..", "..", "..", "prisma", "seed.ts"),
    conteudo: semComentarios(
      readFileSync(join(__dirname, "..", "..", "..", "prisma", "seed.ts"), "utf8")
    )
  }
];

describe("[0013] quem escreve em `Subscription`", () => {
  it("a lista de escritores é FECHADA", () => {
    const encontrados = TODAS.filter(
      ({ conteudo }) => PADRAO_ESCRITA.test(conteudo) || PADRAO_SQL_CRU.test(conteudo)
    )
      .map(({ caminho }) => relativo(caminho))
      .sort();

    expect(encontrados).toEqual(ESCRITORES);
  });

  /**
   * A varredura precisa mesmo alcançar `scripts/` — senão a asserção acima é verdadeira por
   * não ter olhado. Este teste prova o alcance a partir de um arquivo que SABEMOS estar lá.
   */
  it("a varredura alcança `scripts/` (e não só `src/`)", () => {
    const caminhos = TODAS.map(({ caminho }) => relativo(caminho));

    expect(caminhos).toContain("scripts/assinatura.ts");
    expect(caminhos).toContain("scripts/ressincronizar.ts");
    expect(caminhos).toContain("prisma/seed.ts");
  });

  /**
   * ⚠️ O script de OPERAÇÃO não escreve direto — ele delega ao serviço.
   *
   * É a diferença entre "uma ferramenta que a operação roda em produção" e "um `UPDATE` à mão
   * com outro nome". Se algum dia ele passar a escrever, a asserção de cima quebra, e é para
   * quebrar: o conserto não é acrescentá-lo à lista, é devolvê-lo ao serviço.
   */
  it("`scripts/ressincronizar.ts` NÃO escreve direto — delega ao serviço", () => {
    const script = TODAS.find(({ caminho }) => relativo(caminho) === "scripts/ressincronizar.ts");

    expect(script).toBeDefined();
    expect(PADRAO_ESCRITA.test(script!.conteudo)).toBe(false);
    expect(script!.conteudo).toContain("RessincronizarAssinaturaService");
  });

  /**
   * A guarda da 0008 continua valendo, e agora de dentro de um arquivo que olha o sistema
   * inteiro: nenhum escritor está sob `core/admin/`. A 0008 travava isso olhando só para lá —
   * o que é suficiente, mas só enquanto ninguém move o arquivo.
   */
  it("nenhum escritor está na área administrativa", () => {
    expect(ESCRITORES.filter((c) => c.includes("core/admin/"))).toEqual([]);
  });
});

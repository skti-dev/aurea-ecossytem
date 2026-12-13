import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * GUARDAS ESTRUTURAIS das rotas anônimas que respondem antes do trabalho (core/0029, D6).
 *
 * A suíte funcional não enxerga tempo: um `await` de volta antes do `disparar` (ou uma chamada sem `await` que já
 * consulta o banco) passa em todo teste de resposta e reabre o oráculo do #198/#199. E um freio que descarta pela
 * OCUPAÇÃO (vagas presas, fila cheia) reabre o canal do canário que o `invariantes-guard` da 0029 derrubou três vezes.
 * Por isso a forma do código é travada aqui, sobre a fonte SEM comentários:
 *
 * - **Lista fechada** de quem usa o mecanismo: os dois de forma igual (reenvio e esqueci-senha) e, desde a core/0033
 *   (#205), o cadastro — com uma forma própria do `execute`, porque o 409 (E27 da 0006) é a única leitura sancionada
 *   antes da resposta. Também lista de permitidos, comando a comando.
 * - **`execute`** — assinatura `async execute(<id>: string)` sem valor padrão; o corpo é EXATAMENTE a normalização e o
 *   `disparar` com os argumentos presos (eles são avaliados de forma síncrona). Lista de permitidos, não de proibidos.
 * - **Construtor** só com propriedades de parâmetro e corpo vazio (ele roda no `container.resolve`, antes do `execute`).
 * - **Rotas** — o `await …execute(input.email)` seguido imediatamente do `res.status(202).json({})`.
 * - **Mecanismo** — o descarte lê só o contador de chegadas; `entrar`/`comecar` com forma fixa; a fila sem teto.
 */
const RAIZ_API = join(__dirname, "..", "..");
const RAIZ_SRC = join(RAIZ_API, "src");

const MECANISMO = "src/shared/infra/posResposta/tarefasPosResposta.ts";
const CADASTRO = "src/core/onboarding/services/IniciarCadastroService.ts";

const SERVICOS = [
  {
    arquivo: "src/core/auth/services/SolicitarRedefinicaoSenhaService.ts",
    classe: "SolicitarRedefinicaoSenhaService",
    rotas: "src/core/auth/routes.ts",
    tarefas: "tarefasRedefinicao"
  },
  {
    arquivo: "src/core/onboarding/services/ReenviarConfirmacaoService.ts",
    classe: "ReenviarConfirmacaoService",
    rotas: "src/core/onboarding/routes.ts",
    tarefas: "tarefasReenvio"
  }
];

function semComentarios(fonte: string): string {
  return fonte.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
}

const ler = (rel: string) => semComentarios(readFileSync(join(RAIZ_API, rel), "utf8"));
const relativo = (caminho: string) => relative(RAIZ_API, caminho).split("\\").join("/");

function fontes(raiz: string): Array<{ caminho: string; conteudo: string }> {
  const saida: Array<{ caminho: string; conteudo: string }> = [];
  for (const entrada of readdirSync(raiz, { withFileTypes: true })) {
    const caminho = join(raiz, entrada.name);
    if (entrada.isDirectory()) {
      if (entrada.name === "node_modules" || entrada.name === "dist") continue;
      saida.push(...fontes(caminho));
    } else if (entrada.name.endsWith(".ts") && !entrada.name.includes(".spec.")) {
      saida.push({ caminho: relativo(caminho), conteudo: semComentarios(readFileSync(caminho, "utf8")) });
    }
  }
  return saida;
}

/** Espaços normalizados e vírgula final antes de `)` removida — o formatador quebra linhas. */
const normalizar = (s: string) => s.replace(/\s+/g, " ").replace(/,\s*\)/g, ")").trim();

/** O corpo (entre as chaves) do primeiro bloco depois do casamento de `inicio`, casando chaves aninhadas. */
function corpo(fonte: string, inicio: RegExp): string {
  const m = inicio.exec(fonte);
  if (!m) return "";
  const abre = fonte.indexOf("{", m.index + m[0].length);
  let profundidade = 0;
  for (let i = abre; i < fonte.length; i++) {
    if (fonte[i] === "{") profundidade++;
    else if (fonte[i] === "}" && --profundidade === 0) return fonte.slice(abre + 1, i);
  }
  return "";
}

/** Comandos no nível zero de parênteses/chaves, separados por `;`. */
function comandos(bloco: string): string[] {
  const saida: string[] = [];
  let profundidade = 0;
  let atual = "";
  for (const c of bloco) {
    if (c === "(" || c === "{" || c === "[") profundidade++;
    else if (c === ")" || c === "}" || c === "]") profundidade--;
    if (c === ";" && profundidade === 0) {
      saida.push(normalizar(atual));
      atual = "";
    } else atual += c;
  }
  if (normalizar(atual)) saida.push(normalizar(atual));
  return saida.filter(Boolean);
}

describe("[core/0029] lista fechada de quem usa o mecanismo de depois da resposta", () => {
  it("são exatamente os três serviços (os dois de forma igual + o cadastro, core/0033)", () => {
    const usam = fontes(RAIZ_SRC)
      .filter((f) => f.caminho !== MECANISMO && /posResposta\/tarefasPosResposta/.test(f.conteudo))
      .map((f) => f.caminho)
      .sort();
    expect(usam).toEqual([...SERVICOS.map((s) => s.arquivo), CADASTRO].sort());
  });
});

describe.each(SERVICOS)("[core/0029] $classe — nada antes do disparar", ({ arquivo, tarefas }) => {
  const fonte = ler(arquivo);

  it("assinatura `async execute(<id>: string)`, sem valor padrão", () => {
    expect(fonte).toMatch(/\basync\s+execute\s*\(\s*\w+\s*:\s*string\s*\)\s*:\s*Promise<void>\s*\{/);
    expect([...fonte.matchAll(/\basync\s+execute\s*\(/g)]).toHaveLength(1);
  });

  it("o corpo do execute é EXATAMENTE a normalização e o disparar, com os argumentos presos", () => {
    const linhas = comandos(corpo(fonte, /\basync\s+execute\s*\(/));
    expect(linhas).toHaveLength(2);
    const [normalizacao, disparo] = linhas as [string, string];
    const m = /^const (\w+) = (\w+)\.trim\(\)\.toLowerCase\(\)$/.exec(normalizacao);
    expect(m, normalizacao).not.toBeNull();
    const id = m![1]!;
    expect(disparo).toBe(`${tarefas}.disparar(() => this.processar(${id}), (e) => semDestino(e, ${id}))`);
  });

  it("construtor só com propriedades de parâmetro e corpo vazio", () => {
    conferirConstrutor(fonte);
  });

  it("nenhum setImmediate no serviço — só o mecanismo agenda", () => {
    expect(fonte).not.toMatch(/setImmediate/);
  });
});

/** O construtor roda no `container.resolve`, antes do `execute`: só propriedades de parâmetro e corpo vazio. */
function conferirConstrutor(fonte: string): void {
  const inicio = fonte.indexOf("constructor(");
  expect(inicio).toBeGreaterThan(-1);
  // Parâmetros até o parêntese que fecha o `constructor(` — o `@inject("…")` tem parênteses próprios.
  let profundidade = 0;
  let fim = inicio + "constructor".length;
  for (; fim < fonte.length; fim++) {
    if (fonte[fim] === "(") profundidade++;
    else if (fonte[fim] === ")" && --profundidade === 0) break;
  }
  expect(fonte.slice(fim + 1)).toMatch(/^\s*\{\s*\}/);
  const parametros = fonte
    .slice(inicio + "constructor(".length, fim)
    .replace(/@inject\([^)]*\)/g, "")
    .split(",")
    .map((p) => normalizar(p))
    .filter(Boolean);
  expect(parametros.length).toBeGreaterThan(0);
  for (const p of parametros) expect(p).toMatch(/^private readonly \w+: \w+$/);
}

describe("[core/0033] IniciarCadastroService — só o 409 antes do disparar (#205)", () => {
  const fonte = ler(CADASTRO);
  const ASSINATURA = /\basync\s+execute\s*\(\s*entrada\s*:\s*Entrada\s*\)\s*:\s*Promise<\{\s*email:\s*string\s*\}>/;

  it("uma assinatura `async execute(entrada: Entrada): Promise<{ email: string }>`", () => {
    expect(fonte).toMatch(ASSINATURA);
    expect([...fonte.matchAll(/\basync\s+execute\s*\(/g)]).toHaveLength(1);
  });

  it("o corpo é EXATAMENTE: normalizar, ler o User, o 409 e o disparar, devolver — lista de permitidos", () => {
    // O corpo ancorado DEPOIS do tipo de retorno: a primeira chave depois do `execute(` é a do `{ email: string }` (A1).
    expect(comandos(corpo(fonte, ASSINATURA))).toEqual([
      "const emailNormalizado = entrada.email.trim().toLowerCase()",
      "const jaCadastrado = await this.prisma.user.findUnique({ where: { email: emailNormalizado }, select: { id: true } })",
      'if (jaCadastrado) { throw new AppError("Este e-mail já está em uso.", 409, "EMAIL_IN_USE"); } ' +
        "tarefasCadastro.disparar(() => this.processar(emailNormalizado, entrada), (e) => semDestino(e, emailNormalizado))",
      "return { email: emailNormalizado }"
    ]);
  });

  it("admissão abaixo da vazão garantida ao fundo do pool: `2 * TAMANHO_POOL_SENHA`, não os 50/s do reenvio (G1)", () => {
    const n = normalizar(fonte);
    expect(n).toContain("export const ADMISSOES_CADASTRO_POR_SEGUNDO = 2 * TAMANHO_POOL_SENHA;");
    expect(n).toContain(
      'export const tarefasCadastro = new TarefasPosResposta({ admissoesPorSegundo: ADMISSOES_CADASTRO_POR_SEGUNDO, concorrencia: CONCORRENCIA_POS_RESPOSTA, rotulo: "cadastro:inicio" });'
    );
    expect(fonte).not.toMatch(/\bADMISSOES_POR_SEGUNDO\b/);
  });

  it("construtor só com propriedades de parâmetro e corpo vazio; nenhum setImmediate nem freio próprio", () => {
    conferirConstrutor(fonte);
    expect(fonte).not.toMatch(/setImmediate|emVoo|MAX_CADASTROS_EM_ANDAMENTO/);
  });

  it("a rota passa o objeto exato, campo a campo, e responde logo depois (A10)", () => {
    expect(normalizar(ler("src/core/onboarding/routes.ts"))).toContain(
      "const out = await container.resolve(IniciarCadastroService).execute({ nomeEstabelecimento: input.nomeEstabelecimento, nome: input.nome, email: input.email, senha: input.senha }); res.status(202).json(out);"
    );
  });
});

describe.each(SERVICOS)("[core/0029] rota de $classe — responde logo depois do execute", ({ classe, rotas }) => {
  it("`await container.resolve(…).execute(input.email);` seguido de `res.status(202).json({});`", () => {
    const fonte = normalizar(ler(rotas));
    expect(fonte).toContain(`await container.resolve(${classe}).execute(input.email); res.status(202).json({});`);
  });
});

describe("[core/0029] mecanismo — o descarte depende só das chegadas", () => {
  const fonte = ler(MECANISMO);
  const disparar = corpo(fonte, /\n\s*disparar\s*\(/);
  const entrar = corpo(fonte, /\n\s*private\s+entrar\s*\(/);
  const comecar = corpo(fonte, /\n\s*private\s+comecar\s*\(/);

  it("anti-vacuidade: os corpos foram achados", () => {
    expect(disparar).toContain("chegadas");
    expect(entrar).toContain("comecar");
    expect(comecar).toContain("setImmediate");
  });

  it("`descartar()` é chamado uma vez, no disparar, sob `this.chegadas > this.o.admissoesPorSegundo`", () => {
    expect([...fonte.matchAll(/this\.descartar\(/g)]).toHaveLength(1);
    expect(normalizar(disparar)).toContain(
      "if (this.chegadas > this.o.admissoesPorSegundo) return this.descartar();"
    );
  });

  it("o disparar não lê ocupação nenhuma", () => {
    expect(disparar).not.toMatch(/emAndamento|fila|estado|naFila|\.size|\.length/);
  });

  it("entrar tem forma fixa: vaga ⇒ começa, senão fila — nunca descarta", () => {
    expect(normalizar(entrar)).toBe(
      "if (this.emAndamento.size < this.o.concorrencia) this.comecar(t); else this.fila.push(t);"
    );
  });

  it("comecar sempre roda o trabalho, depois de um setImmediate, dentro de Promise.resolve()", () => {
    expect(comecar).not.toMatch(/\breturn\b/);
    expect(normalizar(comecar)).toMatch(/setImmediate\(\(\) => \{ void Promise\.resolve\(\) \.then\(t\.trabalho\)/);
  });

  it("a fila não tem teto: fora de estado/aguardar/reiniciar, só `push` e `shift`", () => {
    let resto = fonte;
    for (const nome of ["estado", "aguardarParaTestes", "reiniciarParaTestes"]) {
      const bloco = corpo(resto, new RegExp(`\\n\\s*(async\\s+)?${nome}\\s*\\(`));
      expect(bloco, nome).not.toBe("");
      resto = resto.replace(bloco, "");
    }
    const usos = [...resto.matchAll(/this\.fila(\.\w+)?/g)].map((m) => m[1]);
    expect(usos.length).toBeGreaterThan(0);
    for (const uso of usos) expect([".push", ".shift"]).toContain(uso);
  });
});

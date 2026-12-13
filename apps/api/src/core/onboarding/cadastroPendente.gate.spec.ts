import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * GUARDAS ESTRUTURAIS do cadastro pendente (core/0027, #186).
 *
 * O que estes testes travam é o princípio da 0027: **a conta só nasce quando a mesma requisição traz o token (a posse
 * da caixa) e a senha gravada no pendente — e nada que o sistema mande àquela caixa carrega texto escolhido por quem
 * gravou o pendente.** Os testes HTTP (`cadastroPendente.tomada.http.spec.ts`) provam o comportamento; estes provam a
 * forma, para que uma refatoração não desmonte a garantia com o caminho feliz verde.
 *
 * - **G1 — lista FECHADA de quem menciona `cadastroPendente`** (o modelo do Prisma ou a tabela) em `src/`, `scripts/` e
 *   `prisma/seed.ts`. Por menção, e não por regex de escrita (achado G4 do `invariantes-guard`): alias, colchete
 *   (`prisma["cadastroPendente"]`), `data` montado numa variável e SQL cru escapariam de uma regex de escrita. Arquivo
 *   novo que mencione o modelo quebra aqui e obriga a decidir: ele pode trocar a senha de um pendente vivo?
 * - **G2 — a confirmação confere a senha ANTES da transação**, e o MESMO identificador que vai a `senhas.conferir` (core/0033) é a
 *   condição do `deleteMany` e o `senhaHash` do `user.create`. Sem isso, um `compare` com o resultado descartado ou um
 *   `senhaHash: undefined` no `where` (que o Prisma IGNORA) passariam.
 * - **G3 — reenvio e descarte não mencionam `senhaHash`**: nenhum dos dois pode trocar a senha de um pendente.
 * - **G4 — o e-mail de confirmação não recebe `nome` nem `nomeEstabelecimento`** (achado G1 do guard): era por ali que um
 *   atacante mandava, do nosso domínio, "sua senha provisória é X".
 *
 * Forma herdada do `senhaAlterada.gate.spec.ts` (G1): allowlist nomeada + varredura de fonte sem comentários.
 */
const RAIZ_API = join(__dirname, "..", "..", "..");

const MENCIONAM = [
  /** Grava o pendente (cria ou sobrescreve) e o desfaz quando o e-mail não sai. */
  "src/core/onboarding/services/IniciarCadastroService.ts",
  /** Rotaciona SÓ o token (G3). */
  "src/core/onboarding/services/ReenviarConfirmacaoService.ts",
  /** Lê, confere a senha e consome o pendente na transação que cria o tenant (G2). */
  "src/core/onboarding/services/ConfirmarCadastroService.ts",
  /** Apaga pelo token, sem senha (G3). */
  "src/core/onboarding/services/DescartarCadastroService.ts",
  /** Apaga os VENCIDOS de 6 em 6 h, por `expiraEm` e só por ele (core/0037, G5). */
  "src/core/limpeza/LimparExpiradosService.ts"
].sort();

function semComentarios(fonte: string): string {
  return fonte.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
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

const rel = (caminho: string) => relative(RAIZ_API, caminho).split("\\").join("/");
const ler = (caminho: string) => semComentarios(readFileSync(join(RAIZ_API, caminho), "utf8"));

describe("[core/0027] G1 — quem menciona o cadastro pendente", () => {
  it("é exatamente a lista fechada", () => {
    const todas = [
      ...fontes(join(RAIZ_API, "src")),
      ...fontes(join(RAIZ_API, "scripts")),
      { caminho: join(RAIZ_API, "prisma", "seed.ts"), conteudo: ler("prisma/seed.ts") }
    ];
    const mencionam = todas
      .filter(({ conteudo }) => /\bcadastroPendente\b|cadastros_pendentes/.test(conteudo))
      .map(({ caminho }) => rel(caminho))
      .sort();

    expect(mencionam).toEqual(MENCIONAM);
  });
});

describe("[core/0027] G2 — a conta só nasce com a senha conferida", () => {
  const fonte = ler("src/core/onboarding/services/ConfirmarCadastroService.ts");

  /** O identificador do hash que vai ao `compare` — `senhas.conferir(senha, X)`. */
  const conferido = /senhas\.conferir\(\s*[\w$]+\s*,\s*([\w$]+)\s*\)/.exec(fonte)?.[1];

  /** O trecho de uma chamada a partir de `marca`, até o primeiro `});` — os objetos daqui não aninham `});`. */
  function chamada(marca: string, depoisDe = 0): string {
    const i = fonte.indexOf(marca, depoisDe);
    expect(i, marca).toBeGreaterThanOrEqual(0);
    return fonte.slice(i, fonte.indexOf("});", i));
  }

  it("compara a senha contra um hash nomeado, e antes de abrir a transação", () => {
    expect(conferido).toBeTruthy();
    const compare = fonte.indexOf("senhas.conferir(");
    const transacao = fonte.indexOf("$transaction(");
    expect(compare).toBeGreaterThanOrEqual(0);
    expect(transacao).toBeGreaterThan(compare);
    // O resultado do `compare` decide: ele está numa condição, não solto numa linha.
    expect(fonte).toMatch(/if\s*\(\s*!\s*\(\s*await\s+senhas\.conferir\(/);
  });

  it("o deleteMany da transação é condicionado ao MESMO hash", () => {
    const transacao = fonte.indexOf("$transaction(");
    const consumo = chamada("tx.cadastroPendente.deleteMany(", transacao);
    expect(consumo).toMatch(new RegExp(`senhaHash:\\s*${conferido}\\b`));
  });

  it("o User nasce com o MESMO hash", () => {
    const transacao = fonte.indexOf("$transaction(");
    const criacao = chamada("tx.user.create(", transacao);
    expect(criacao).toMatch(new RegExp(`senhaHash:\\s*${conferido}\\b`));
    // E não com o hash relido do pendente por outro caminho.
    expect(criacao).not.toMatch(/senhaHash:\s*pendente\./);
  });
});

describe("[core/0027] G3 — reenvio e descarte nunca trocam a senha do pendente", () => {
  it.each([
    "src/core/onboarding/services/ReenviarConfirmacaoService.ts",
    "src/core/onboarding/services/DescartarCadastroService.ts"
  ])("%s não menciona senhaHash", (caminho) => {
    expect(ler(caminho)).not.toMatch(/senhaHash/);
  });
});

describe("[core/0027] G4 — o e-mail de confirmação não carrega texto de quem fez o cadastro", () => {
  it("o render não conhece nome nem estabelecimento", () => {
    expect(ler("src/core/onboarding/emails/montarEmailConfirmacao.ts")).not.toMatch(/\bnome\b|nomeEstabelecimento/);
  });

  it.each([
    "src/core/onboarding/services/IniciarCadastroService.ts",
    "src/core/onboarding/services/ReenviarConfirmacaoService.ts"
  ])("%s chama o render só com o link", (caminho) => {
    const fonte = ler(caminho);
    const chamadas = [...fonte.matchAll(/montarEmailConfirmacao\(\{([\s\S]*?)\}\)/g)].map((m) => m[1]!);
    expect(chamadas.length).toBeGreaterThan(0);
    for (const argumentos of chamadas) {
      expect(argumentos).toMatch(/^\s*link:/);
      expect(argumentos).not.toMatch(/nome/);
    }
  });
});

describe("[core/0037] G5 — a limpeza periódica só apaga vencidos", () => {
  const fonte = ler("src/core/limpeza/LimparExpiradosService.ts");

  it("não menciona `senhaHash`: não lê nem troca a senha de pendente nenhum", () => {
    expect(fonte).not.toMatch(/\bsenhaHash\b/);
  });

  it("a única operação sobre o cadastro pendente é `deleteMany` por `expiraEm` vencido", () => {
    const ops = [...fonte.matchAll(/cadastroPendente\.(\w+)\(/g)].map((m) => m[1]);
    expect(ops).toEqual(["deleteMany"]);
    expect(fonte).toMatch(/cadastroPendente\.deleteMany\(\{\s*where:\s*\{\s*expiraEm:\s*\{\s*lt:\s*agora\s*\}\s*\}\s*\}\)/);
  });
});

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * GUARDAS ESTRUTURAIS do reenvio e do cadastro (core/0032, #194, #208), sobre a fonte SEM comentários. Irmão do
 * `core/auth/redefinicaoTeto.gate.spec.ts` (0031).
 *
 * A suíte HTTP usa mocks: ela prova que as condições estão no `where` e que o `envios` volta só com o destino não gasto,
 * mas não vê a forma. Refatorações plausíveis que passariam nela e reabririam o que a 0032 fechou:
 *
 * - **O `upsert`** (ou uma escrita sem o teto e o intervalo no `where`): o desfazer de um pedido devolve o token antigo,
 *   e um pedido que leu antes o acha de volta e passa (o ABA do #194).
 * - **O `tokenHash` fora do `select`**: chega `undefined` ao `where` e o Prisma IGNORA filtro `undefined`.
 * - **`ultimoEnvioEm: { lte: agora }`**: tem a forma certa e não segura nada.
 * - **O decremento incondicional** no desfazer (o #208 de volta) ou **a criação mantida com o destino gasto** (o C1 do
 *   guard da 0032: pendente travado 24 h sem link).
 * - **A senha fora do desfazer da sobrescrita**: o token antigo voltaria sem a senha que casa com ele (0027).
 * - **Aguardar o envio** no `processar` do reenvio ou do cadastro (G1 da 0031; o cadastro desde a core/0033, #205):
 *   prende a vaga pelo SMTP só com pendente elegível.
 * - **O hash do cadastro fora do primeiro passo** (core/0033, E11): a tarefa passaria a custar diferente com e sem
 *   pendente nos limites.
 *
 * Os gates `core/posResposta.gate.spec.ts` e `core/onboarding/cadastroPendente.gate.spec.ts` travam o resto.
 */
const SERVICOS = join(__dirname, "services");

function semComentarios(fonte: string): string {
  return fonte.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
}

const normalizar = (s: string) => s.replace(/\s+/g, " ").replace(/,\s*([)}\]])/g, " $1").trim();

/** O trecho entre o delimitador que abre logo depois de `inicio` e o que o fecha, casando aninhados. */
function bloco(fonte: string, inicio: number, abre: "{" | "("): string {
  const fecha = abre === "{" ? "}" : ")";
  const i = fonte.indexOf(abre, inicio);
  if (inicio < 0 || i < 0) return "";
  let profundidade = 0;
  for (let j = i; j < fonte.length; j++) {
    if (fonte[j] === abre) profundidade++;
    else if (fonte[j] === fecha && --profundidade === 0) return fonte.slice(i + 1, j);
  }
  return "";
}

/** Os argumentos de cada chamada `<prefixo>(` dentro de `trecho`, normalizados. */
function chamadas(trecho: string, prefixo: string): string[] {
  const saida: string[] = [];
  let i = trecho.indexOf(prefixo);
  while (i > -1) {
    saida.push(normalizar(bloco(trecho, i + prefixo.length - 1, "(")));
    i = trecho.indexOf(prefixo, i + 1);
  }
  return saida;
}

/** O objeto (normalizado) que segue `chave:` dentro de `trecho`. */
const objeto = (trecho: string, chave: string) => normalizar(bloco(trecho, trecho.indexOf(`${chave}:`), "{"));

/** O corpo do método `nome`: a chave que abre depois do `): Promise<void>` (o cadastro desestrutura os parâmetros). */
function corpoDoMetodo(fonte: string, nome: string): string {
  const m = new RegExp(`\\n\\s*private\\s+async\\s+${nome}\\s*\\([\\s\\S]*?\\)\\s*:\\s*Promise<void>\\s*\\{`).exec(fonte);
  return m ? bloco(fonte, m.index + m[0].length - 1, "{") : "";
}

function ler(arquivo: string) {
  const fonte = semComentarios(readFileSync(join(SERVICOS, arquivo), "utf8"));
  return { fonte, processar: corpoDoMetodo(fonte, "processar"), desfazer: corpoDoMetodo(fonte, "desfazer") };
}

/** O intervalo amarrado ao valor: `agora − SEGUNDOS_ENTRE_ENVIOS * 1000`, não só a forma `{ lte: … }`. */
const INTERVALO = /ultimoEnvioEm: \{ lte: new Date\(agora\.getTime\(\) - SEGUNDOS_ENTRE_ENVIOS \* 1000\) \}/;
const DECREMENTO_CONDICIONAL = "...(destinoGasto ? {} : { envios: { decrement: 1 } })";

describe.each([
  { arquivo: "ReenviarConfirmacaoService.ts", lido: "pendente", tokenLido: "antes.tokenHash" },
  { arquivo: "IniciarCadastroService.ts", lido: "existente", tokenLido: "existente.tokenHash" }
])("[core/0032] $arquivo — limites na escrita e desfazer gasto/não gasto", ({ arquivo, lido, tokenLido }) => {
  const { fonte, processar, desfazer } = ler(arquivo);

  it("anti-vacuidade: os corpos foram achados", () => {
    expect(processar).toContain("cadastroPendente");
    expect(desfazer).toContain("cadastroPendente");
  });

  it("nenhum `upsert` no serviço", () => {
    expect(fonte).not.toMatch(/\.upsert\s*\(/);
  });

  it("uma leitura do pendente, com `tokenHash` no `select`", () => {
    const leituras = chamadas(processar, "cadastroPendente.findUnique(");
    expect(leituras).toHaveLength(1);
    expect(leituras[0]).toMatch(/select: \{[^}]*\btokenHash: true\b/);
  });

  it("a escrita condicional: `id` e token lidos, teto e intervalo (pelo valor) no `where`; `count: 0` ⇒ sai", () => {
    const escritas = chamadas(processar, "cadastroPendente.updateMany(");
    expect(escritas).toHaveLength(1);
    const where = objeto(escritas[0]!, "where");
    expect(where).toContain(`id: ${lido}.id`);
    expect(where).toContain(`tokenHash: ${tokenLido}`);
    expect(where).toContain("envios: { lt: MAX_ENVIOS_CONFIRMACAO }");
    expect(where).toMatch(INTERVALO);
    expect(normalizar(processar)).toMatch(/if \((count|rotacionou) === 0\) return;/);
  });

  it("o desfazer só pega a linha pelo `id` e pelo token NOVO, e só por `updateMany`/`deleteMany`", () => {
    const escritas = [
      ...chamadas(desfazer, "cadastroPendente.updateMany("),
      ...chamadas(desfazer, "cadastroPendente.deleteMany(")
    ];
    expect(escritas.length).toBeGreaterThan(0);
    for (const e of escritas) expect(e).toContain("where: { id, tokenHash: tokenHashNovo }");
    expect(desfazer).not.toMatch(/cadastroPendente\.(create|update|delete|upsert)\s*\(/);
  });

  it("o `envios` só volta com o destino NÃO gasto (#208)", () => {
    const normal = normalizar(desfazer);
    expect(normal).toContain(DECREMENTO_CONDICIONAL);
    expect([...normal.matchAll(/decrement/g)]).toHaveLength(1);
    // Fora do desfazer, nenhum decremento.
    expect(normalizar(fonte.replace(desfazer, ""))).not.toContain("decrement");
  });

  it("a classificação: `throttle` ⇒ não gasto; erro ⇒ gasto salvo `RedisIndisponivel`; nunca `true` literal", () => {
    const chamadasDoDesfazer = chamadas(processar, "this.desfazer(");
    expect(chamadasDoDesfazer).toHaveLength(2);
    const destinos = chamadasDoDesfazer.map((c) => c.split(",").at(-1)!.trim());
    expect(destinos.sort()).toEqual(["!(e instanceof RedisIndisponivel)", "false"].sort());
    // `throttle` ⇒ `false`: a chamada com `false` está no ramo do `"throttle"`.
    const n = normalizar(processar);
    expect(n).toMatch(/"throttle" \? this\.desfazer\([^)]*false\)|"throttle"\) await this\.desfazer\([^)]*false\)/);
  });
});

describe.each([
  { rotulo: "reenvio", arquivo: "ReenviarConfirmacaoService.ts", tarefas: "tarefasReenvio" },
  { rotulo: "cadastro", arquivo: "IniciarCadastroService.ts", tarefas: "tarefasCadastro" }
])("[core/0032 → 0033] $rotulo — o envio e o desfazer só no `acompanhar` (G1 da 0031)", ({ arquivo, tarefas }) => {
  const { processar } = ler(arquivo);

  it("nunca aguardados no `processar`", () => {
    expect(processar).not.toMatch(/await\s+this\.email\b/);
    expect(processar).not.toMatch(new RegExp(`await\\s+${tarefas}\\b`));

    const inicio = processar.indexOf(`${tarefas}.acompanhar(`);
    expect(inicio).toBeGreaterThan(-1);
    const acompanhado = bloco(processar, inicio + `${tarefas}.acompanhar`.length, "(");
    const fora = processar.replace(acompanhado, "");

    expect([...processar.matchAll(/this\.email\.execute\(/g)]).toHaveLength(1);
    expect(acompanhado).toContain("this.email.execute(");
    expect(acompanhado).toContain("this.desfazer(");
    expect(fora).not.toMatch(/this\.email\b/);
    expect(fora).not.toMatch(/this\.desfazer\b/);
  });
});

describe("[core/0032] reenvio — a rotação", () => {
  const { processar } = ler("ReenviarConfirmacaoService.ts");

  it("a rotação também confere o prazo", () => {
    const [rotacao] = chamadas(processar, "cadastroPendente.updateMany(");
    expect(objeto(rotacao!, "where")).toContain("expiraEm: { gt: agora }");
  });
});

describe("[core/0032] cadastro — criação e desfazer da sobrescrita", () => {
  const { fonte, processar, desfazer } = ler("IniciarCadastroService.ts");

  it("core/0033 (E11): o PRIMEIRO comando do `processar` é o hash de fundo — em todo ramo, antes de qualquer banco", () => {
    expect(processar.trimStart().split(";")[0]!.trim()).toBe('const senhaHash = await senhas.gerarHash(senha, "fundo")');
    expect([...processar.matchAll(/senhas\.gerarHash\(/g)]).toHaveLength(1);
  });

  it("a criação grava o `ultimoEnvioEm` do relógio da api (G4)", () => {
    const criacoes = chamadas(processar, "cadastroPendente.create(");
    expect(criacoes).toHaveLength(1);
    expect(criacoes[0]).toContain("ultimoEnvioEm: agora");
  });

  it("`P2002` reconhecido pelo código e pelo alvo `email`, sem `instanceof` do Prisma", () => {
    expect(fonte).not.toMatch(/instanceof\s+Prisma\./);
    expect(processar).toMatch(/if\s*\(\s*ehPendenteJaCriado\(e\)\s*\)\s*return\s*;/);
    const detector = bloco(fonte, fonte.search(/\nfunction\s+ehPendenteJaCriado\s*\(/), "{");
    expect(detector).toContain('"P2002"');
    expect(detector).toContain('includes("email")');
  });

  it("a sobrescrita desfeita devolve a senha JUNTO do token (0027)", () => {
    const [restaura] = chamadas(desfazer, "cadastroPendente.updateMany(");
    const data = objeto(restaura!, "data");
    for (const campo of ["nomeEstabelecimento", "nome", "senhaHash", "tokenHash", "expiraEm"]) {
      expect(data).toContain(`${campo}: antes.${campo}`);
    }
  });

  it("a linha CRIADA é apagada sempre — o `deleteMany` não depende de `destinoGasto` (C1 do guard)", () => {
    expect(chamadas(desfazer, "cadastroPendente.deleteMany(")).toHaveLength(1);
    const n = normalizar(desfazer);
    // Forma única: `if (antes) { …updateMany… } else { …deleteMany… }`, sem condição sobre o destino no `else`.
    expect(n).toMatch(/\} else \{ await this\.prisma\.cadastroPendente\.deleteMany\(/);
    expect(n).not.toMatch(/else if/);
    const ramoDelete = n.slice(n.indexOf("} else {"));
    expect(ramoDelete).not.toContain("destinoGasto");
  });
});

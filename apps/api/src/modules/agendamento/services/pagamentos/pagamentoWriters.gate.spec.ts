import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * GUARDA: quem escreve em `PagamentoReserva`, `SessaoPagamento` e, desde a 0030, `ContestacaoPagamento`
 * (agendamento/0029, plan T2 / tarefa A6).
 *
 * No molde do `contaRecebimentoWriters.gate.spec.ts` da core/0020: a allowlist tem UM arquivo, para as DUAS
 * tabelas. Um gate por arquivo libera qualquer escrita no arquivo liberado; por isso a fronteira de escrita
 * de dinheiro mora num lugar só (`EscritorPagamentoReserva`), e é esse lugar que se revisa.
 *
 * Segunda trava (achado 9 do guard): nada em `services/pagamentos/` LÊ `.metadata` nem
 * `.client_reference_id`. A sessão de Checkout nasce com os dois preenchidos SÓ para o lojista achar a
 * reserva no dashboard dele; se algum dia a finalização resolvesse reserva ou tenant por eles, o dono do
 * dinheiro sairia do corpo do Stripe, não do nosso banco.
 *
 * ## A regra de "leitura" (e por que a escrita no create passa)
 *
 * O `IniciarPagamentoService` ESCREVE os dois campos no objeto literal de params do `sessions.create`:
 * `client_reference_id: …` e `metadata: { … }` — chave de objeto, seguida de `:`. Isso é permitido. O que
 * conta como LEITURA:
 * - acesso a propriedade: `x.metadata`, `x?.metadata`, `x.client_reference_id` (com ou sem `?.`);
 * - acesso por colchete: `x["metadata"]`, `x['client_reference_id']`;
 * - desestruturação: `const { metadata } = sessao`, `let { client_reference_id: ref } = …`.
 * Uma chave de objeto literal (`metadata: {…}`, `{ client_reference_id }` fora de desestruturação) não casa
 * nenhum dos três. Comentários são removidos antes (os docstrings CITAM os campos para explicar a regra).
 */
const RAIZ_API = join(__dirname, "..", "..", "..", "..", "..");
const RAIZ_SRC = join(RAIZ_API, "src");
const RAIZ_SCRIPTS = join(RAIZ_API, "scripts");
const RAIZ_PAGAMENTOS = join(RAIZ_SRC, "modules", "agendamento", "services", "pagamentos");

const ESCRITORES = ["src/modules/agendamento/services/pagamentos/EscritorPagamentoReserva.ts"];

const PADRAO_ESCRITA =
  /\.(?:pagamentoReserva|sessaoPagamento|contestacaoPagamento)\s*\.\s*(?:update|updateMany|create|createMany|createManyAndReturn|upsert|delete|deleteMany)\b/;
const PADRAO_SQL_CRU =
  /\$(?:execute|query)Raw(?:Unsafe)?[\s\S]{0,300}?\b(?:agendamento_pagamentos|agendamento_sessoes_pagamento|agendamento_contestacoes_pagamento)\b/i;

const CAMPOS_PROIBIDOS = "(?:metadata|client_reference_id)";
/** `x.metadata`, `x?.metadata`, `x.client_reference_id`. */
const LEITURA_PONTO = new RegExp(`\\??\\.\\s*${CAMPOS_PROIBIDOS}\\b`);
/** `x["metadata"]`, `x['client_reference_id']`, `` x[`metadata`] ``. */
const LEITURA_COLCHETE = new RegExp(`\\[\\s*["'\`]${CAMPOS_PROIBIDOS}["'\`]\\s*\\]`);
/** `const { metadata } = …`, `let { a, client_reference_id: r } = …`. */
const LEITURA_DESESTRUTURACAO = new RegExp(
  `\\b(?:const|let|var)\\s*\\{[^}]*\\b${CAMPOS_PROIBIDOS}\\b[^}]*\\}\\s*=`
);

function le(conteudo: string): boolean {
  return (
    LEITURA_PONTO.test(conteudo) || LEITURA_COLCHETE.test(conteudo) || LEITURA_DESESTRUTURACAO.test(conteudo)
  );
}

/** Sem comentários: os docstrings CITAM as chamadas para explicar quem pode fazê-las. */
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

function relativo(caminho: string): string {
  return relative(RAIZ_API, caminho).split("\\").join("/");
}

const escreve = (conteudo: string) => PADRAO_ESCRITA.test(conteudo) || PADRAO_SQL_CRU.test(conteudo);

const SEED = join(RAIZ_API, "prisma", "seed.ts");
const TODAS = [
  ...fontes(RAIZ_SRC),
  ...fontes(RAIZ_SCRIPTS),
  { caminho: SEED, conteudo: semComentarios(readFileSync(SEED, "utf8")) }
];

describe("[agendamento/0029] quem escreve em `PagamentoReserva` e `SessaoPagamento`", () => {
  it("a lista de escritores é FECHADA — um arquivo só, para as duas tabelas", () => {
    const encontrados = TODAS.filter(({ conteudo }) => escreve(conteudo))
      .map(({ caminho }) => relativo(caminho))
      .sort();

    expect(encontrados).toEqual(ESCRITORES);
  });

  it("o escritor escreve de fato nas DUAS tabelas (a allowlist não é de enfeite)", () => {
    const escritor = TODAS.find(({ caminho }) => relativo(caminho) === ESCRITORES[0])!.conteudo;
    expect(/\.pagamentoReserva\.(?:create|updateMany)\b/.test(escritor)).toBe(true);
    expect(/\.sessaoPagamento\.(?:create|updateMany)\b/.test(escritor)).toBe(true);
    // 0030: e na terceira (contestação).
    expect(/\.contestacaoPagamento\.(?:create|updateMany)\b/.test(escritor)).toBe(true);
  });

  it("a varredura alcança `src/`, `scripts/` e o seed (não passa por não ter olhado)", () => {
    const caminhos = TODAS.map(({ caminho }) => relativo(caminho));
    expect(caminhos).toContain(ESCRITORES[0]);
    expect(caminhos).toContain("src/modules/agendamento/services/pagamentos/IniciarPagamentoService.ts");
    expect(caminhos).toContain("src/modules/agendamento/services/reservas/CancelarReservaPainelService.ts");
    expect(caminhos).toContain("scripts/pagamentos-fumaca.ts");
    expect(caminhos).toContain("prisma/seed.ts");
  });

  it("o detector PEGA uma escrita plantada em qualquer forma (não passa por vacuidade)", () => {
    expect(escreve("await prisma.pagamentoReserva.update({ where: { id } })")).toBe(true);
    expect(escreve("await tx.sessaoPagamento.updateMany({ where: { id, tenantId } })")).toBe(true);
    expect(escreve("await this.prisma.sessaoPagamento.create({ data })")).toBe(true);
    expect(escreve("await prisma.pagamentoReserva.upsert({})")).toBe(true);
    expect(escreve("await prisma.sessaoPagamento.deleteMany({})")).toBe(true);
    expect(escreve("await prisma.pagamentoReserva\n  .delete({ where: { id } })")).toBe(true);
    expect(escreve('await prisma.$executeRaw`UPDATE agendamento_pagamentos SET status = 1`')).toBe(true);
    expect(escreve('await prisma.$executeRawUnsafe("DELETE FROM agendamento_sessoes_pagamento")')).toBe(true);
    expect(escreve('await prisma.$queryRaw`UPDATE "agendamento_sessoes_pagamento" SET x = 1`')).toBe(true);
  });

  it("e NÃO confunde leitura com escrita", () => {
    expect(escreve("await prisma.pagamentoReserva.findFirst({ where: { reservaId, tenantId } })")).toBe(false);
    expect(escreve("await prisma.sessaoPagamento.count({ where })")).toBe(false);
    expect(escreve("await prisma.sessaoPagamento.findMany({ where })")).toBe(false);
  });
});

describe("[agendamento/0029] `metadata` e `client_reference_id` nunca são LIDOS em services/pagamentos", () => {
  it("nenhuma leitura em `modules/agendamento/services/pagamentos/`", () => {
    const leitores = fontes(RAIZ_PAGAMENTOS)
      .filter(({ conteudo }) => le(conteudo))
      .map(({ caminho }) => relativo(caminho));

    expect(leitores).toEqual([]);
  });

  it("a varredura olha o arquivo que ESCREVE os dois campos (o create do Checkout)", () => {
    const iniciar = fontes(RAIZ_PAGAMENTOS).find(({ caminho }) =>
      caminho.endsWith("IniciarPagamentoService.ts")
    )!;
    expect(iniciar.conteudo).toMatch(/client_reference_id\s*:/);
    expect(iniciar.conteudo).toMatch(/metadata\s*:\s*\{/);
    expect(le(iniciar.conteudo)).toBe(false);
  });

  it("o detector pega leituras plantadas, nas três formas", () => {
    expect(le("const r = sessao.metadata.reservaId;")).toBe(true);
    expect(le("const t = evento.data.object?.metadata?.tenantId;")).toBe(true);
    expect(le("if (sessao.client_reference_id === reservaId) {}")).toBe(true);
    expect(le("const x = s?.client_reference_id;")).toBe(true);
    expect(le('const t = sessao["metadata"];')).toBe(true);
    expect(le("const r = sessao['client_reference_id'];")).toBe(true);
    expect(le("const { metadata } = sessao;")).toBe(true);
    expect(le("let { id, client_reference_id: ref } = criada;")).toBe(true);
  });

  it("e não confunde a ESCRITA no objeto de params (`metadata: {…}`, `client_reference_id: …`)", () => {
    expect(le("const params = { mode: 'payment', metadata: { reservaId, tenantId } };")).toBe(false);
    expect(le("{ client_reference_id: pagamento.reservaId, customer_email: email }")).toBe(false);
    expect(le("return { metadata, client_reference_id };")).toBe(false);
  });
});

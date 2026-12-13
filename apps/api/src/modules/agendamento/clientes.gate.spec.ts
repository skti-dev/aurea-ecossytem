import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * GATE de fonte da ÁREA DE CLIENTES (agendamento/0042, D5 do plano; G2/G3 do invariantes-guard; A10 da crítica).
 *
 * 1. **LGPD (D1):** a área deriva SÓ das reservas. Nenhum serviço dela toca o cadastro do consumidor, nem pelo
 *    Prisma (acessor) nem pelo SQL cru (nome de tabela): o que a exclusão da conta (0041) apaga não pode voltar
 *    aqui por um caminho lateral.
 * 2. **Isolamento:** o SQL filtra o `tenantId` na reserva (`r`) E no item (`i`); só fragmentos parametrizados
 *    (`Prisma.sql`), nunca `$queryRawUnsafe` nem `Prisma.raw`.
 * 3. **Quem executa:** no máximo um `$queryRaw` por serviço, e nenhum no arquivo do SQL — junto do nome da tabela,
 *    o `ocupacao.gate.spec.ts` (G1) o classificaria como escritor da agenda (A3).
 * 4. **Anotações (agendamento/0045):** a regra 1 vale também para `services/anotacoes/` — as notas são presas à chave
 *    do cliente, nunca ao cadastro do consumidor.
 * 5. **Ações e exportação (agendamento/0047):** a busca pela nota entra no MESMO `HAVING` (chaves como parâmetro
 *    `text[]`, nunca no CTE); o CSV é puro (sem Prisma, sem anotações); a rota de exportar é só do dono, com o teto,
 *    numa declaração exata; o log da exportação não leva dado de pessoa (A1/A4 da crítica).
 * 6. **Juntar clientes (agendamento/0048):** o vínculo entra no CTE por `LEFT JOIN` com o tenant no próprio `ON`; o
 *    agrupamento é pelo GRUPO (`"grupoTipo", "grupoValor"`); o filtro do grupo do detalhe fica antes do `GROUP BY`. A
 *    regra 1 (LGPD) vale também para `services/juncao/`.
 */

const DIR = join(__dirname, "services", "clientes");
const DIR_ANOTACOES = join(__dirname, "services", "anotacoes");
const DIR_JUNCAO = join(__dirname, "services", "juncao");
const ARQ_SQL = "consultaClientes.ts";

function semComentarios(fonte: string): string {
  return fonte.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
}

const fontes = readdirSync(DIR)
  .filter((f) => f.endsWith(".ts") && !f.endsWith(".spec.ts"))
  .map((f) => ({ arquivo: f, codigo: semComentarios(readFileSync(join(DIR, f), "utf8")) }));

const fontesAnotacoes = readdirSync(DIR_ANOTACOES)
  .filter((f) => f.endsWith(".ts") && !f.endsWith(".spec.ts"))
  .map((f) => ({ arquivo: f, codigo: semComentarios(readFileSync(join(DIR_ANOTACOES, f), "utf8")) }));

const fontesJuncao = readdirSync(DIR_JUNCAO)
  .filter((f) => f.endsWith(".ts") && !f.endsWith(".spec.ts"))
  .map((f) => ({ arquivo: f, codigo: semComentarios(readFileSync(join(DIR_JUNCAO, f), "utf8")) }));

const ACESSOR_CADASTRO = /\b(?:prisma|tx|db|this\.prisma)\s*\.\s*(?:consumidor|sessaoConsumidor|codigoAcessoConsumidor)\b/;
const TABELA_CADASTRO = /\b(?:agendamento_consumidores|agendamento_sessoes_consumidor|agendamento_codigos_acesso)\b/i;

describe("gate da área de clientes (0042)", () => {
  it("os arquivos esperados existem (o gate não passa por estar olhando para o vazio)", () => {
    expect(fontes.map((f) => f.arquivo).sort()).toEqual(
      [
        "ConsultarClienteService.ts",
        "ListarClientesService.ts",
        ARQ_SQL,
        // 0047
        "ClienteDaReservaService.ts",
        "ExportarClientesService.ts",
        "csvClientes.ts",
        // 0048: a trava por cliente saiu de services/anotacoes (juntar, separar, nota e eliminação a tomam).
        "travaCliente.ts"
      ].sort()
    );
  });

  it("os padrões pegam o que devem e não o que não devem (positivo e negativo plantados)", () => {
    expect(ACESSOR_CADASTRO.test("await this.prisma.consumidor.findMany()")).toBe(true);
    expect(ACESSOR_CADASTRO.test("tx . sessaoConsumidor.deleteMany")).toBe(true);
    expect(ACESSOR_CADASTRO.test("JOIN agendamento_consumidores c")).toBe(false);
    expect(TABELA_CADASTRO.test("JOIN agendamento_consumidores c ON")).toBe(true);
    expect(TABELA_CADASTRO.test("FROM AGENDAMENTO_CODIGOS_ACESSO")).toBe(true);
    // O que a área faz de legítimo não dispara.
    expect(ACESSOR_CADASTRO.test("r.consumidor.nome; reserva.consumidorEmail")).toBe(false);
    expect(TABELA_CADASTRO.test("FROM agendamento_reservas r JOIN agendamento_reserva_servicos i")).toBe(false);
  });

  it("LGPD (D1): nenhum serviço da área toca o cadastro do consumidor (Prisma ou SQL)", () => {
    for (const { arquivo, codigo } of fontes) {
      expect(ACESSOR_CADASTRO.test(codigo), arquivo).toBe(false);
      expect(TABELA_CADASTRO.test(codigo), arquivo).toBe(false);
    }
  });

  it("LGPD (0045): nenhum serviço das anotações toca o cadastro do consumidor (Prisma ou SQL)", () => {
    expect(fontesAnotacoes.length).toBeGreaterThanOrEqual(5);
    for (const { arquivo, codigo } of fontesAnotacoes) {
      expect(ACESSOR_CADASTRO.test(codigo), arquivo).toBe(false);
      expect(TABELA_CADASTRO.test(codigo), arquivo).toBe(false);
    }
  });

  it("LGPD (0048): nenhum serviço da junção toca o cadastro do consumidor (Prisma ou SQL)", () => {
    expect(fontesJuncao.map((f) => f.arquivo)).toEqual(expect.arrayContaining(["grupoDoCliente.ts"]));
    expect(fontesJuncao.length).toBeGreaterThanOrEqual(4);
    for (const { arquivo, codigo } of fontesJuncao) {
      expect(ACESSOR_CADASTRO.test(codigo), arquivo).toBe(false);
      expect(TABELA_CADASTRO.test(codigo), arquivo).toBe(false);
    }
  });

  it("isolamento: o SQL filtra o tenant na reserva, no item E no vínculo (0048), só com parâmetros", () => {
    const sql = fontes.find((f) => f.arquivo === ARQ_SQL)!.codigo;
    expect(sql).toContain('i."tenantId" = ${tenantId}');
    expect(sql).toContain('r."tenantId" = ${tenantId}');
    // O item entra pelo JOIN com o tenant no próprio ON.
    expect(sql).toMatch(/JOIN agendamento_reserva_servicos i\s+ON i\."reservaId" = r\.id AND i\."tenantId" = \$\{tenantId\}/);
    // 0048: o vínculo entra por LEFT JOIN com o tenant no próprio ON (no WHERE, o LEFT JOIN viraria INNER; fora dele,
    // uma chave juntada em OUTRO tenant mudaria o grupo da reserva).
    expect(sql).toMatch(/LEFT JOIN agendamento_vinculos_cliente v\s+ON v\."tenantId" = \$\{tenantId\}\s+AND /);
    expect(sql.match(/agendamento_vinculos_cliente/g)).toHaveLength(1);
    for (const { arquivo, codigo } of fontes) {
      expect(codigo, arquivo).not.toMatch(/\$(?:query|execute)RawUnsafe|Prisma\.raw\b/);
    }
  });

  it("busca (0043): filtra os GRUPOS, depois do agrupamento — nunca as reservas do CTE preso ao tenant", () => {
    const sql = fontes.find((f) => f.arquivo === ARQ_SQL)!.codigo;
    const cte = sql.slice(sql.indexOf("WITH reservas AS ("), sql.indexOf("GROUP BY r.id"));
    expect(cte.length).toBeGreaterThan(0);
    expect(cte).not.toMatch(/busca/i);
    expect(cte).not.toMatch(/= ANY\(/);
    // 0048: o agrupamento é pelo GRUPO (a principal do vínculo, ou a própria chave).
    const posGroup = sql.indexOf('GROUP BY "grupoTipo", "grupoValor"');
    // 0047 (A2 da crítica): a assinatura ganhou as chaves achadas pela nota; a POSIÇÃO continua travada.
    const posFiltro = sql.search(/\$\{filtroDaBusca\(busca(?:, chavesDaBusca)?\)\}/);
    const posOrder = sql.indexOf("ORDER BY MIN(");
    expect(posGroup).toBeGreaterThan(0);
    expect(posFiltro).toBeGreaterThan(posGroup);
    expect(posOrder).toBeGreaterThan(posFiltro);
    // 0048: o filtro do grupo do detalhe é um WHERE fora do CTE, ANTES do GROUP BY (não um HAVING) — e o CTE só
    // recebe o pré-filtro das chaves (fragmentos fixos, sem `= ANY`, provado acima).
    const posFiltroGrupo = sql.indexOf("${filtroDoGrupo(grupo)}");
    expect(posFiltroGrupo).toBeGreaterThan(sql.indexOf("FROM reservas"));
    expect(posGroup).toBeGreaterThan(posFiltroGrupo);
    expect(cte).toContain("${filtroDasChaves(grupo)}");
    // O fragmento é um HAVING com o termo só como parâmetro (os padrões já escapados), nunca o texto cru da busca.
    expect(sql).toMatch(/Prisma\.sql`HAVING bool_or\(/);
    expect(sql).not.toMatch(/\$\{busca\}/);
    expect(sql).toMatch(/ESCAPE '!'/);
  });

  it("quem executa: um `$queryRaw` por serviço no máximo, nenhum no arquivo do SQL (A3)", () => {
    for (const { arquivo, codigo } of fontes) {
      const execucoes = codigo.match(/\$queryRaw\b/g)?.length ?? 0;
      if (arquivo === ARQ_SQL) expect(execucoes, arquivo).toBe(0);
      else expect(execucoes, arquivo).toBeLessThanOrEqual(1);
      expect(codigo, arquivo).not.toMatch(/\$executeRaw/);
    }
  });
});

const ROTAS = semComentarios(readFileSync(join(__dirname, "routes.ts"), "utf8"));
const IMPORTA_PRISMA_OU_NOTAS = /from\s+["'](?:@prisma\/client|[^"']*anotacoes\/[^"']*)["']/;
const DECLARACAO_EXPORTAR =
  /agendamentoRoutes\.post\(\s*"\/clientes\/exportar",\s*ensurePapel\("owner"\),\s*rateLimitExportacao,/g;
/** O log da exportação: só tenant, autor e quantidade — nada que identifique a pessoa (A1 da crítica). */
const LOG_COM_DADO = /console\.(?:info|log|warn|error)\([^)]*\b(?:chave|email|telefone|nome|linhas\[)/;

describe("gate das ações e da exportação (0047)", () => {
  it("busca pela nota: as chaves entram no HAVING como `= ANY(${…}::text[])`, depois do `bool_or(`", () => {
    const sql = fontes.find((f) => f.arquivo === ARQ_SQL)!.codigo;
    const posBoolOr = sql.indexOf("Prisma.sql`HAVING bool_or(");
    // Os fragmentos são interpolados no MESMO template do `HAVING`, depois do `bool_or(…)` (a ordem no SQL gerado é
    // provada em `clientesAcoes.spec.ts`).
    expect(posBoolOr).toBeGreaterThan(0);
    expect(sql.indexOf("${porEmail}")).toBeGreaterThan(posBoolOr);
    expect(sql.indexOf("${porTelefone}")).toBeGreaterThan(sql.indexOf("${porEmail}"));
    expect(sql).toMatch(/= ANY\(\$\{chavesDaBusca\.emails\}::text\[\]\)/);
    expect(sql).toMatch(/= ANY\(\$\{chavesDaBusca\.telefones\}::text\[\]\)/);
  });

  it("o CSV é puro: sem Prisma, sem anotações, sem SQL", () => {
    const csv = fontes.find((f) => f.arquivo === "csvClientes.ts")!.codigo;
    expect(csv).not.toMatch(IMPORTA_PRISMA_OU_NOTAS);
    expect(csv).not.toMatch(/\$queryRaw|Prisma\.sql/);
  });

  it("a exportação não importa anotações; a rota é do dono, com o teto, numa declaração exata depois do `use`", () => {
    const exportar = fontes.find((f) => f.arquivo === "ExportarClientesService.ts")!.codigo;
    expect(exportar).not.toMatch(/anotacoes\//);
    const declaracoes = ROTAS.match(DECLARACAO_EXPORTAR) ?? [];
    expect(declaracoes).toHaveLength(1);
    expect(ROTAS.split('"/clientes/exportar"')).toHaveLength(2);
    expect(ROTAS.indexOf('agendamentoRoutes.post(\n  "/clientes/exportar"')).toBe(-1);
    expect(ROTAS.search(DECLARACAO_EXPORTAR)).toBeGreaterThan(ROTAS.indexOf("agendamentoRoutes.use("));
  });

  it("o log da exportação não leva dado de pessoa", () => {
    const exportar = fontes.find((f) => f.arquivo === "ExportarClientesService.ts")!.codigo;
    expect(exportar).toMatch(/console\.info\(/);
    expect(exportar).not.toMatch(LOG_COM_DADO);
  });

  it("o verificador verifica: declarações e logs plantados reprovam", () => {
    const re = new RegExp(DECLARACAO_EXPORTAR.source);
    expect(re.test('agendamentoRoutes.post("/clientes/exportar", ensurePapel("owner"), rateLimitExportacao, async')).toBe(
      true
    );
    expect(re.test('agendamentoRoutes.post("/clientes/exportar", rateLimitExportacao, async')).toBe(false);
    expect(re.test('agendamentoRoutes.post("/clientes/exportar", ensurePapel("owner", "admin"), rateLimitExportacao,')).toBe(
      false
    );
    expect(LOG_COM_DADO.test("console.info(`[x] email=${l.email}`)")).toBe(true);
    expect(LOG_COM_DADO.test("console.info(`[x] nome=${linhas[0].nome}`)")).toBe(true);
    expect(LOG_COM_DADO.test("console.info(`[x] tenant=${tenantId} quantidade=${n}`)")).toBe(false);
    expect(IMPORTA_PRISMA_OU_NOTAS.test('import type { PrismaClient } from "@prisma/client";')).toBe(true);
    expect(IMPORTA_PRISMA_OU_NOTAS.test('import { contarAnotacoes } from "../anotacoes/anotacoesDosClientes";')).toBe(true);
    expect(IMPORTA_PRISMA_OU_NOTAS.test('import { COLUNAS_CSV_CLIENTES } from "@aurea/contracts";')).toBe(false);
  });
});

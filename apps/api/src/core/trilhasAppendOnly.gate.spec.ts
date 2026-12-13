import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * As trilhas append-only no BANCO (core/0034, #50; agendamento/0046).
 *
 * Cada trilha recusa UPDATE, DELETE e TRUNCATE por trigger, criado na migration que a declara. O Prisma não modela
 * trigger: um trigger que some numa migration posterior não acusa drift nenhum. As trilhas:
 *
 * - `auditoria_admin` (0008) e `historico_nome_estabelecimento` (0016), na migration `*_0034_trilhas_append_only`;
 * - `agendamento_eliminacoes_cliente` (agendamento/0046, o registro de que os dados de um cliente foram eliminados), na
 *   migration `*_0046_eliminacao_cliente`, com função PRÓPRIA (o G2 da 0034 proíbe mencionar a função dela depois).
 *
 * Por trilha, este gate prende:
 *
 * - **G1:** a migration dela cria a função e os triggers (cada tabela × por linha / TRUNCATE).
 * - **G2:** nenhuma migration POSTERIOR desliga ou derruba o mecanismo — DROP/DISABLE/ENABLE REPLICA|
 *   ALWAYS TRIGGER, qualquer menção à função (pega CREATE OR REPLACE, ALTER e DROP FUNCTION) ou DROP
 *   TABLE / RENAME das tabelas (o Prisma gera drop+create em certas mudanças de modelo, e o trigger
 *   sumiria junto). Comentários SQL (`--` e `/* *\/`) são ignorados; o código SQL real, não.
 *
 * Mudar isso de propósito (correção ou anonimização — R-6 da core/0034) é possível, mas à vista: exige mudar
 * este gate no mesmo diff. O que o trigger NÃO cobre — a credencial de dono — é o R-50.
 */

const RAIZ_MIGRATIONS = join(__dirname, "..", "..", "prisma", "migrations");

interface Trilha {
  /** Quem declarou. */
  origem: string;
  /** Sufixo da pasta da migration que cria os triggers. */
  sufixo: string;
  tabelas: readonly string[];
  funcao: string;
}

const TRILHAS: readonly Trilha[] = [
  {
    origem: "core/0034",
    sufixo: "_0034_trilhas_append_only",
    tabelas: ["auditoria_admin", "historico_nome_estabelecimento"],
    funcao: "aurea_recusa_alteracao_append_only"
  },
  {
    origem: "agendamento/0046",
    sufixo: "_0046_eliminacao_cliente",
    tabelas: ["agendamento_eliminacoes_cliente"],
    funcao: "agendamento_recusa_alteracao_eliminacao"
  }
];

/**
 * Os comentários SQL: `/* ... *\/` (pode cruzar linhas) e `-- ...` até o fim da linha, em LF ou CRLF (no checkout do
 * Windows a migration chega com `\r\n`, e o `.` do JS não casa `\r` — era assim que o comentário da 0046 escapava).
 * Numa só passada, da esquerda para a direita: o que abre primeiro manda, então um `/*` dentro de `--` não engole o
 * código real das linhas seguintes. Um `/*` sem fechamento não casa e fica como código — erra para o lado de
 * reprovar, nunca de afrouxar.
 */
const COMENTARIO_SQL = /\/\*[\s\S]*?\*\/|--[^\r\n]*/g;

/** O SQL sem comentários e com espaços normalizados, em minúsculas. */
function normalizado(sql: string): string {
  return sql.replace(COMENTARIO_SQL, " ").replace(/\s+/g, " ").toLowerCase();
}

const pastas = readdirSync(RAIZ_MIGRATIONS, { withFileTypes: true })
  .filter((e) => e.isDirectory())
  .map((e) => e.name)
  .sort();
const ler = (pasta: string): string => readFileSync(join(RAIZ_MIGRATIONS, pasta, "migration.sql"), "utf8");

/** Os padrões que desfazem a trilha numa migration posterior. */
function proibidosDe(trilha: Trilha): Array<[string, RegExp]> {
  return [
    ["DROP TRIGGER", /\bdrop\s+trigger\b/],
    ["DISABLE TRIGGER", /\bdisable\s+trigger\b/],
    ["ENABLE REPLICA/ALWAYS TRIGGER", /\benable\s+(replica|always)\s+trigger\b/],
    ["menção à função", new RegExp(`\\b${trilha.funcao}\\b`)],
    ...trilha.tabelas.flatMap((t): Array<[string, RegExp]> => [
      [`DROP TABLE ${t}`, new RegExp(`\\bdrop\\s+table\\s+(if\\s+exists\\s+)?"?${t}"?`)],
      [`RENAME de ${t}`, new RegExp(`\\balter\\s+table\\s+(if\\s+exists\\s+)?"?${t}"?\\s+rename\\b`)]
    ])
  ];
}

describe.each(TRILHAS.map((t) => [t.origem, t] as const))("trilha append-only da %s", (_origem, trilha) => {
  const indice = pastas.findIndex((p) => p.endsWith(trilha.sufixo));

  describe("G1 — a migration dela cria a função e os triggers", () => {
    it("existe exatamente uma", () => {
      expect(pastas.filter((p) => p.endsWith(trilha.sufixo))).toHaveLength(1);
    });

    const sql = indice >= 0 ? normalizado(ler(pastas[indice]!)) : "";

    it("cria a função que lança erro", () => {
      expect(sql).toContain(`create function ${trilha.funcao}() returns trigger`);
      expect(sql).toContain("raise exception");
    });

    it.each([...trilha.tabelas])("%s: UPDATE OR DELETE por linha e TRUNCATE por instrução", (tabela) => {
      expect(sql).toContain(
        `before update or delete on "${tabela}" for each row execute function ${trilha.funcao}()`
      );
      expect(sql).toContain(`before truncate on "${tabela}" for each statement execute function ${trilha.funcao}()`);
    });
  });

  describe("G2 — nenhuma migration posterior desfaz o mecanismo", () => {
    const posteriores = indice >= 0 ? pastas.slice(indice + 1) : [];
    const proibidos = proibidosDe(trilha);

    it("o varredor acha a migration (não passa por vacuidade)", () => {
      expect(indice).toBeGreaterThan(0);
    });

    it("nenhuma ocorrência", () => {
      const violacoes = posteriores.flatMap((pasta) => {
        const sql = normalizado(ler(pasta));
        return proibidos.filter(([, re]) => re.test(sql)).map(([nome]) => `${pasta}: ${nome}`);
      });
      expect(violacoes).toEqual([]);
    });
  });
});

describe("G2 — os padrões pegam o que devem (autoteste)", () => {
  it("core/0034", () => {
    const proibidos = proibidosDe(TRILHAS[0]!);
    const amostras = [
      'DROP TRIGGER auditoria_admin_sem_alteracao ON "auditoria_admin";',
      'ALTER TABLE "auditoria_admin" DISABLE TRIGGER ALL;',
      "alter table historico_nome_estabelecimento enable replica trigger x;",
      `CREATE OR REPLACE FUNCTION ${TRILHAS[0]!.funcao}() RETURNS trigger AS $$ BEGIN RETURN NEW; END $$;`,
      'DROP TABLE "auditoria_admin";',
      'ALTER TABLE "historico_nome_estabelecimento" RENAME TO velho;'
    ];
    for (const amostra of amostras) {
      expect(proibidos.some(([, re]) => re.test(normalizado(amostra))), amostra).toBe(true);
    }
    expect(proibidos.some(([, re]) => re.test(normalizado("-- drop trigger num comentario")))).toBe(false);
  });

  describe("comentários SQL são ignorados; o código real, não", () => {
    const proibidos = proibidosDe(TRILHAS[0]!);
    const reprova = (sql: string): boolean => proibidos.some(([, re]) => re.test(normalizado(sql)));
    const real = 'DROP TRIGGER auditoria_admin_sem_alteracao ON "auditoria_admin";';

    it.each([
      ["LF", "\n"],
      ["CRLF", "\r\n"]
    ])("%s: DROP TRIGGER real reprova; o mesmo texto em `--` ou `/* */` passa", (_nome, eol) => {
      expect(reprova(["-- AlterTable", real, ""].join(eol))).toBe(true);
      expect(reprova(["SELECT 1;", `-- ${real}`, "SELECT 2;"].join(eol))).toBe(false);
      expect(reprova(["SELECT 1;", `/* ${real} */`, "SELECT 2;"].join(eol))).toBe(false);
      expect(reprova(["/*", real, "  ALTER TABLE x DISABLE TRIGGER ALL;", "*/", "SELECT 1;"].join(eol))).toBe(false);
      // Comentário no fim de uma linha com código real: o código continua valendo.
      expect(reprova(`${real} -- comentário${eol}`)).toBe(true);
      // Bloco fechado antes do código real: o código continua valendo.
      expect(reprova(`/* nota */ ${real}`)).toBe(true);
      // Um `/*` dentro de `--` não abre bloco: a linha seguinte é código.
      expect(reprova(["-- nota /* solta", real, "-- */"].join(eol))).toBe(true);
      // `/*` sem fechamento fica como código (reprova em vez de afrouxar).
      expect(reprova(`/* ${real}`)).toBe(true);
    });

    it("a linha da 0046 que disparava o G2 (comentário com DROP/DISABLE TRIGGER, em CRLF) passa", () => {
      const linha =
        "-- ⚠️ Como na 0034, NÃO resiste à credencial de dono do banco (`DROP TRIGGER`/`DISABLE TRIGGER`): o segundo papel de\r\n";
      expect(reprova(linha)).toBe(false);
    });
  });

  it("agendamento/0046", () => {
    const proibidos = proibidosDe(TRILHAS[1]!);
    const amostras = [
      'ALTER TABLE "agendamento_eliminacoes_cliente" DISABLE TRIGGER ALL;',
      `DROP FUNCTION ${TRILHAS[1]!.funcao}() CASCADE;`,
      'DROP TABLE IF EXISTS "agendamento_eliminacoes_cliente";',
      'ALTER TABLE "agendamento_eliminacoes_cliente" RENAME TO velho;'
    ];
    for (const amostra of amostras) {
      expect(proibidos.some(([, re]) => re.test(normalizado(amostra))), amostra).toBe(true);
    }
    // Uma mudança aditiva na tabela (coluna nova) não é proibida.
    expect(
      proibidos.some(([, re]) => re.test(normalizado('ALTER TABLE "agendamento_eliminacoes_cliente" ADD COLUMN "x" INT;')))
    ).toBe(false);
  });
});

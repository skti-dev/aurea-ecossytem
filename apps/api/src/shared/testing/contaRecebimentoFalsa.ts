import { vi } from "vitest";

/**
 * `prisma.contaRecebimento` EM MEMÓRIA para os testes HTTP da core/0020.
 *
 * Por que um falso e não `mockResolvedValue`: os fluxos de cadastro e reconexão releem a linha
 * depois de escrever (P2002 do clique duplo, reconexão concorrente, marca de sem acesso que se
 * desfaz). Com respostas fixas, cada teste teria que roteirizar a sequência exata de leituras — e
 * passaria a testar o roteiro, não o comportamento.
 *
 * O casamento de `where` cobre o que o escritor usa: igualdade, `null`, `{ not: null }`,
 * `{ lt }`/`{ lte }` e `OR`. Os métodos são `vi.fn` para os testes afirmarem o `where` de cada
 * chamada (isolamento).
 */
type Linha = Record<string, unknown>;

function casaCampo(valor: unknown, condicao: unknown): boolean {
  if (condicao === null) return valor === null || valor === undefined;
  if (condicao instanceof Date) return valor instanceof Date && valor.getTime() === condicao.getTime();
  if (typeof condicao === "object") {
    const c = condicao as { not?: unknown; lt?: Date; lte?: Date; gt?: Date };
    if ("not" in c) return c.not === null ? valor !== null && valor !== undefined : valor !== c.not;
    const v = valor as Date | null;
    if (c.lt) return v !== null && v !== undefined && v.getTime() < c.lt.getTime();
    if (c.lte) return v !== null && v !== undefined && v.getTime() <= c.lte.getTime();
    if (c.gt) return v !== null && v !== undefined && v.getTime() > c.gt.getTime();
    return false;
  }
  return valor === condicao;
}

function casa(linha: Linha, where: Record<string, unknown>): boolean {
  return Object.entries(where).every(([campo, condicao]) =>
    campo === "OR"
      ? (condicao as Record<string, unknown>[]).some((alt) => casa(linha, alt))
      : casaCampo(linha[campo], condicao)
  );
}

export function linhaPadrao(tenantId: string, stripeContaId: string): Linha {
  return {
    tenantId,
    stripeContaId,
    cadastroEnviado: false,
    cobrancasHabilitadas: false,
    repassesHabilitados: false,
    pixAtivo: false,
    recusada: false,
    pendenciasAbertas: 0,
    prazoPendencias: null,
    desconectadaEm: null,
    semAcessoDesde: null,
    carimboStripeEm: null,
    sincronizadoEm: null,
    verificadoEm: null,
    // core/0041
    origem: "criada",
    cobrancasHabilitadasDesde: null,
    vinculadaEm: null,
    criadoEm: new Date("2026-09-01T00:00:00.000Z"),
    atualizadoEm: new Date("2026-09-01T00:00:00.000Z")
  };
}

export function criarContaRecebimentoFalsa() {
  const linhas = new Map<string, Linha>();

  const acharPor = (where: Record<string, unknown>) =>
    [...linhas.values()].find((l) => casa(l, where)) ?? null;

  const falsa = {
    linhas,
    /** Semeia uma linha (estado inicial do teste). */
    semear(tenantId: string, stripeContaId: string, over: Linha = {}) {
      linhas.set(tenantId, { ...linhaPadrao(tenantId, stripeContaId), ...over });
    },
    findUnique: vi.fn(async ({ where }: { where: Record<string, unknown> }) => {
      const achada = acharPor(where);
      return achada ? { ...achada } : null;
    }),
    findFirst: vi.fn(async ({ where }: { where: Record<string, unknown> }) => {
      const achada = acharPor(where);
      return achada ? { ...achada } : null;
    }),
    create: vi.fn(async ({ data }: { data: { tenantId: string; stripeContaId: string } & Linha }) => {
      // `meta.target` como o Prisma: o campo do índice único que colidiu (core/0041 distingue os dois).
      if (linhas.has(data.tenantId)) {
        throw Object.assign(new Error("Unique constraint failed"), { code: "P2002", meta: { target: ["tenantId"] } });
      }
      if ([...linhas.values()].some((l) => l.stripeContaId === data.stripeContaId)) {
        throw Object.assign(new Error("Unique constraint failed"), {
          code: "P2002",
          meta: { target: ["stripeContaId"] }
        });
      }
      const nova = { ...linhaPadrao(data.tenantId, data.stripeContaId), ...data };
      linhas.set(data.tenantId, nova);
      return { ...nova };
    }),
    updateMany: vi.fn(async ({ where, data }: { where: Record<string, unknown>; data: Linha }) => {
      let count = 0;
      for (const [chave, linha] of linhas) {
        if (casa(linha, where)) {
          // O `@unique` do `stripeContaId` também vale na troca de conta.
          const nova = data.stripeContaId;
          if (
            nova !== undefined &&
            [...linhas.entries()].some(([outra, l]) => outra !== chave && l.stripeContaId === nova)
          ) {
            throw Object.assign(new Error("Unique constraint failed"), {
              code: "P2002",
              meta: { target: ["stripeContaId"] }
            });
          }
          linhas.set(chave, { ...linha, ...data });
          count += 1;
        }
      }
      return { count };
    })
  };
  return falsa;
}

/**
 * `prisma.estadoOAuthRecebimento` EM MEMÓRIA (core/0041): `upsert` por `tenantId` e `deleteMany` condicional — o
 * consumo de uso único do `state` é exatamente o que os testes HTTP precisam exercitar.
 */
export function criarEstadosOAuthFalsos() {
  const linhas = new Map<string, Linha>();
  return {
    linhas,
    upsert: vi.fn(
      async ({ where, create, update }: { where: { tenantId: string }; create: Linha; update: Linha }) => {
        const atual = linhas.get(where.tenantId);
        const nova = atual ? { ...atual, ...update } : { ...create };
        linhas.set(where.tenantId, nova);
        return { ...nova };
      }
    ),
    deleteMany: vi.fn(async ({ where }: { where: Record<string, unknown> }) => {
      let count = 0;
      for (const [chave, linha] of [...linhas.entries()]) {
        if (casa(linha, where)) {
          linhas.delete(chave);
          count += 1;
        }
      }
      return { count };
    })
  };
}

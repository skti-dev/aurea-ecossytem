import { randomUUID } from "node:crypto";

/**
 * Prisma FALSO, em memória, só com os três modelos do acesso do consumidor (0023) — para testes.
 *
 * Existe para exercitar CORRIDAS de verdade: cada operação é atômica (roda sem `await` interno), e
 * as requisições simultâneas se intercalam nos `await` entre operações, como no banco. Um mock com
 * `vi.fn().mockResolvedValue` responderia sempre a mesma coisa e aprovaria um serviço que não
 * reserva a tentativa antes de comparar.
 *
 * Implementa só o subconjunto de `where`/`data` que os serviços usam; um filtro não suportado LANÇA,
 * para um teste não passar por um filtro ignorado.
 */

interface Codigo {
  id: string;
  tenantId: string;
  email: string;
  codigoHash: string;
  expiraEm: Date;
  tentativas: number;
  ultimoEnvioEm: Date;
}
interface Consumidor {
  id: string;
  tenantId: string;
  email: string;
  nome: string | null;
  telefone: string | null;
  criadoEm: Date;
}
interface Sessao {
  id: string;
  tenantId: string;
  consumidorId: string;
  tokenHash: string;
  expiraEm: Date;
  renovadaEm: Date;
  criadoEm: Date;
}

type Where = Record<string, unknown>;

const CHAVES_CONHECIDAS = new Set([
  "id",
  "tenantId",
  "email",
  "codigoHash",
  "tokenHash",
  "consumidorId",
  "expiraEm",
  "tentativas"
]);

function casa(linha: Record<string, unknown>, where: Where): boolean {
  for (const [campo, cond] of Object.entries(where)) {
    if (campo === "tenantId_email") {
      const { tenantId, email } = cond as { tenantId: string; email: string };
      if (linha.tenantId !== tenantId || linha.email !== email) return false;
      continue;
    }
    if (!CHAVES_CONHECIDAS.has(campo)) throw new Error(`fake: filtro não suportado: ${campo}`);
    const valor = linha[campo];
    if (cond !== null && typeof cond === "object" && !(cond instanceof Date)) {
      const op = cond as { lt?: unknown; gte?: unknown };
      if (op.lt !== undefined && !((valor as number | Date) < (op.lt as number | Date))) return false;
      if (op.gte !== undefined && !((valor as number | Date) >= (op.gte as number | Date))) return false;
      continue;
    }
    if (valor instanceof Date && cond instanceof Date) {
      if (valor.getTime() !== cond.getTime()) return false;
    } else if (valor !== cond) return false;
  }
  return true;
}

function aplicar<T extends Record<string, unknown>>(linha: T, data: Record<string, unknown>): void {
  for (const [campo, v] of Object.entries(data)) {
    if (v !== null && typeof v === "object" && "increment" in (v as object)) {
      (linha as Record<string, unknown>)[campo] =
        (linha[campo] as number) + (v as { increment: number }).increment;
    } else {
      (linha as Record<string, unknown>)[campo] = v;
    }
  }
}

function selecionar<T extends Record<string, unknown>>(linha: T, select?: Record<string, unknown>) {
  if (!select) return { ...linha };
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(select)) out[k] = linha[k];
  return out;
}

export function criarPrismaConsumidorFake() {
  const codigos: Codigo[] = [];
  const consumidores: Consumidor[] = [];
  const sessoes: Sessao[] = [];
  /** Conta chamadas por operação, para afirmar "não tocou no banco". */
  const chamadas: string[] = [];

  function tabela<T extends Record<string, unknown>>(nome: string, linhas: T[]) {
    return {
      async findUnique({ where, select }: { where: Where; select?: Record<string, unknown> }) {
        chamadas.push(`${nome}.findUnique`);
        const linha = linhas.find((l) => casa(l, where));
        return linha ? selecionar(linha, select) : null;
      },
      async updateMany({ where, data }: { where: Where; data: Record<string, unknown> }) {
        chamadas.push(`${nome}.updateMany`);
        const alvo = linhas.filter((l) => casa(l, where));
        for (const l of alvo) aplicar(l, data);
        return { count: alvo.length };
      },
      async deleteMany({ where }: { where: Where }) {
        chamadas.push(`${nome}.deleteMany`);
        let count = 0;
        for (let i = linhas.length - 1; i >= 0; i--) {
          if (casa(linhas[i]!, where)) {
            linhas.splice(i, 1);
            count++;
          }
        }
        return { count };
      },
      async upsert({
        where,
        create,
        update,
        select
      }: {
        where: Where;
        create: Record<string, unknown>;
        update: Record<string, unknown>;
        select?: Record<string, unknown>;
      }) {
        chamadas.push(`${nome}.upsert`);
        const linha = linhas.find((l) => casa(l, where));
        if (linha) {
          aplicar(linha, update);
          return selecionar(linha, select);
        }
        const nova = { id: randomUUID(), ...padroes(nome), ...create } as unknown as T;
        linhas.push(nova);
        return selecionar(nova, select);
      },
      async create({ data }: { data: Record<string, unknown> }) {
        chamadas.push(`${nome}.create`);
        const nova = { id: randomUUID(), ...padroes(nome), ...data } as unknown as T;
        linhas.push(nova);
        return { ...nova };
      }
    };
  }

  function padroes(nome: string): Record<string, unknown> {
    const agora = new Date();
    if (nome === "codigoAcessoConsumidor") return { tentativas: 0, ultimoEnvioEm: agora };
    if (nome === "consumidor") return { nome: null, telefone: null, criadoEm: agora };
    return { renovadaEm: agora, criadoEm: agora };
  }

  const tSessao = tabela("sessaoConsumidor", sessoes as unknown as Record<string, unknown>[]);

  const prisma = {
    codigoAcessoConsumidor: tabela("codigoAcessoConsumidor", codigos as unknown as Record<string, unknown>[]),
    consumidor: tabela("consumidor", consumidores as unknown as Record<string, unknown>[]),
    sessaoConsumidor: {
      ...tSessao,
      // `findUnique` com `select.consumidor` aninhado (o que o `LerSessaoConsumidorService` usa).
      async findUnique({ where, select }: { where: Where; select?: Record<string, unknown> }) {
        chamadas.push("sessaoConsumidor.findUnique");
        const s = sessoes.find((l) => casa(l as unknown as Record<string, unknown>, where));
        if (!s) return null;
        const out = selecionar(s as unknown as Record<string, unknown>, select);
        if (select && "consumidor" in select) {
          const c = consumidores.find((x) => x.id === s.consumidorId)!;
          out.consumidor = { ...c };
        }
        return out;
      }
    },
    /**
     * Transação interativa. Sem isolamento real — mas o que os serviços dependem dela é a
     * deleção CONDICIONAL lá dentro, que é uma operação atômica aqui e no banco. Erro lançado
     * propaga, como no Prisma. (Não desfaz o que já foi escrito: os serviços só escrevem depois
     * da deleção condicional, e é ela que decide.)
     *
     * 0041 (B2 da crítica): também a forma em ARRAY, que a exclusão da conta usa. As operações já
     * rodaram quando chegam aqui (o fake não é preguiçoso como a `PrismaPromise`); só as aguarda.
     */
    async $transaction<R>(arg: ((tx: unknown) => Promise<R>) | Promise<unknown>[]): Promise<R> {
      if (Array.isArray(arg)) return (await Promise.all(arg)) as R;
      return arg(prisma);
    }
  };

  return { prisma, codigos, consumidores, sessoes, chamadas };
}

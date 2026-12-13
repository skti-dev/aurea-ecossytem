import { randomUUID } from "node:crypto";

/**
 * Prisma FALSO, em memória, só com o que "Minhas reservas" (agendamento/0024) lê: `reserva`
 * (`findMany`/`findFirst`), `servico.findMany` e `profissional.findMany` — para testes.
 *
 * FILTRA DE VERDADE (não um `vi.fn` que devolve sempre o mesmo): o teste de "outro tenant com o
 * mesmo e-mail fica de fora" só vale se o `where` for aplicado. Implementa só o subconjunto que os
 * serviços usam; um filtro, ordenação ou operador não suportado LANÇA, para um teste não passar por
 * um filtro ignorado.
 *
 * ⚠️ Não implementa `orderBy` por `status` de propósito (S7 do invariantes-guard): no Postgres o
 * enum ordena pela declaração e aqui ordenaria por texto. O serviço faz duas leituras explícitas.
 */

export interface ItemFake {
  tenantId: string;
  reservaId: string;
  servicoId: string;
  profissionalId: string;
  inicio: Date;
  fim: Date;
  duracaoMin: number;
  valorCentavos: number;
  ordem: number;
  /** 0052: a coluna JSON `escolhas` (a cópia congelada). `[]` por padrão. */
  escolhas: unknown;
}
export interface ReservaFake {
  id: string;
  tenantId: string;
  status: "hold" | "confirmada" | "cancelada";
  consumidorNome: string | null;
  consumidorTelefone: string | null;
  consumidorEmail: string | null;
  token: string;
  expiraEm: Date | null;
  createdAt: Date;
  updatedAt: Date;
  itens: ItemFake[];
}
interface Nomeado {
  id: string;
  tenantId: string;
  nome: string;
}

type Where = Record<string, unknown>;

function lanca(o: string): never {
  throw new Error(`fake de reservas: não suportado: ${o}`);
}

function casaData(valor: Date, cond: unknown): boolean {
  if (cond instanceof Date) return valor.getTime() === cond.getTime();
  const op = cond as Record<string, Date>;
  for (const k of Object.keys(op)) if (!["gt", "lte"].includes(k)) lanca(`operador de data ${k}`);
  if (op.gt !== undefined && !(valor.getTime() > op.gt.getTime())) return false;
  if (op.lte !== undefined && !(valor.getTime() <= op.lte.getTime())) return false;
  return true;
}

function casaItem(item: ItemFake, where: Where): boolean {
  for (const [campo, cond] of Object.entries(where)) {
    if (campo === "tenantId") {
      if (item.tenantId !== cond) return false;
    } else if (campo === "fim" || campo === "inicio") {
      if (!casaData(item[campo], cond)) return false;
    } else lanca(`filtro de item ${campo}`);
  }
  return true;
}

function casaReserva(r: ReservaFake, where: Where): boolean {
  for (const [campo, cond] of Object.entries(where)) {
    switch (campo) {
      case "id":
      case "tenantId":
      case "consumidorEmail":
      case "token":
        if (r[campo] !== cond) return false;
        break;
      case "status":
        if (typeof cond === "string") {
          if (r.status !== cond) return false;
        } else {
          const op = cond as { in?: string[] };
          if (!op.in) lanca("operador de status");
          if (!op.in.includes(r.status)) return false;
        }
        break;
      case "itens": {
        const op = cond as { some?: Where; every?: Where };
        for (const k of Object.keys(op)) if (!["some", "every"].includes(k)) lanca(`itens.${k}`);
        if (op.some && !r.itens.some((i) => casaItem(i, op.some!))) return false;
        if (op.every && !r.itens.every((i) => casaItem(i, op.every!))) return false;
        break;
      }
      case "AND":
        if (!(cond as Where[]).every((w) => casaReserva(r, w))) return false;
        break;
      default:
        lanca(`filtro de reserva ${campo}`);
    }
  }
  return true;
}

function ordenar(linhas: ReservaFake[], orderBy: unknown): ReservaFake[] {
  const regras = (Array.isArray(orderBy) ? orderBy : orderBy ? [orderBy] : []) as Record<
    string,
    "asc" | "desc"
  >[];
  const out = [...linhas];
  out.sort((a, b) => {
    for (const regra of regras) {
      const [campo, dir] = Object.entries(regra)[0]!;
      if (campo !== "createdAt" && campo !== "id") lanca(`orderBy ${campo}`);
      const va = campo === "createdAt" ? a.createdAt.getTime() : a.id;
      const vb = campo === "createdAt" ? b.createdAt.getTime() : b.id;
      if (va < vb) return dir === "asc" ? -1 : 1;
      if (va > vb) return dir === "asc" ? 1 : -1;
    }
    return 0;
  });
  return out;
}

function projetar(r: ReservaFake, args: { include?: unknown; select?: Record<string, boolean> }) {
  if (args.select) {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(args.select)) out[k] = (r as unknown as Record<string, unknown>)[k];
    return out;
  }
  const { itens, ...resto } = r;
  return args.include ? { ...resto, itens: itens.map((i) => ({ ...i })) } : { ...resto };
}

function nomeados(nome: string, linhas: Nomeado[], chamadas: string[]) {
  return {
    async findMany({ where, select }: { where: Where; select?: Record<string, boolean> }) {
      chamadas.push(`${nome}.findMany`);
      for (const k of Object.keys(where)) if (!["id", "tenantId"].includes(k)) lanca(`${nome}.${k}`);
      const ids = (where.id as { in: string[] }).in;
      return linhas
        .filter((l) => ids.includes(l.id) && l.tenantId === where.tenantId)
        .map((l) => (select ? { id: l.id, nome: l.nome } : { ...l }));
    }
  };
}

export function criarPrismaReservasFake() {
  const reservas: ReservaFake[] = [];
  const servicos: Nomeado[] = [];
  const profissionais: Nomeado[] = [];
  /** `where` de cada leitura de reserva, para afirmar o que a consulta levou. */
  const wheres: Where[] = [];
  const chamadas: string[] = [];
  const wheresPagamento: Where[] = [];

  const prisma = {
    reserva: {
      async findMany(args: {
        where: Where;
        include?: unknown;
        orderBy?: unknown;
        take?: number;
      }) {
        chamadas.push("reserva.findMany");
        wheres.push(args.where);
        const filtradas = reservas.filter((r) => casaReserva(r, args.where));
        const ordenadas = ordenar(filtradas, args.orderBy);
        const cortadas = args.take !== undefined ? ordenadas.slice(0, args.take) : ordenadas;
        return cortadas.map((r) => projetar(r, args));
      },
      async findFirst(args: { where: Where; include?: unknown; select?: Record<string, boolean> }) {
        chamadas.push("reserva.findFirst");
        wheres.push(args.where);
        const r = reservas.find((x) => casaReserva(x, args.where));
        return r ? projetar(r, args) : null;
      }
    },
    servico: nomeados("servico", servicos, chamadas),
    profissional: nomeados("profissional", profissionais, chamadas),
    // 0029: "Minhas reservas" lê o pagamento online de cada item (visão do cliente). Sem pagamentos no fake.
    pagamentoReserva: {
      async findFirst(args: { where: Where }) {
        chamadas.push("pagamentoReserva.findFirst");
        // Isolamento do pagamento: por `{ reservaId, tenantId }` (a reserva já foi filtrada por e-mail).
        // Guardado à parte: `wheres` são as leituras de RESERVA, que levam tenant E e-mail.
        wheresPagamento.push(args.where);
        return null;
      }
    }
  };

  let seq = 0;
  /**
   * Cria uma reserva com itens. `itens` em minutos a partir de `base`: `[inicioMin, duracaoMin]`.
   * `criadaEm` ordena a "ordem de criação" (o `take` corta pelas mais recentes).
   */
  function reserva(opcoes: {
    tenantId: string;
    email: string | null;
    status?: ReservaFake["status"];
    base: Date;
    itens?: {
      inicioMin: number;
      duracaoMin: number;
      servicoId?: string;
      profissionalId?: string;
      valor?: number;
      escolhas?: unknown;
    }[];
    criadaEm?: Date;
  }): ReservaFake {
    const id = randomUUID();
    seq++;
    const itens = (opcoes.itens ?? [{ inicioMin: 0, duracaoMin: 60 }]).map((i, ordem) => {
      const inicio = new Date(opcoes.base.getTime() + i.inicioMin * 60_000);
      return {
        tenantId: opcoes.tenantId,
        reservaId: id,
        servicoId: i.servicoId ?? "srv-corte",
        profissionalId: i.profissionalId ?? "pro-ze",
        inicio,
        fim: new Date(inicio.getTime() + i.duracaoMin * 60_000),
        duracaoMin: i.duracaoMin,
        valorCentavos: i.valor ?? 5000,
        ordem,
        escolhas: i.escolhas ?? []
      };
    });
    const r: ReservaFake = {
      id,
      tenantId: opcoes.tenantId,
      status: opcoes.status ?? "confirmada",
      consumidorNome: "Ana Souza",
      consumidorTelefone: "+5511999998888",
      consumidorEmail: opcoes.email,
      token: `tok${String(seq).padStart(29, "0")}`,
      expiraEm: null,
      createdAt: opcoes.criadaEm ?? new Date(Date.UTC(2026, 0, 1) + seq * 1000),
      updatedAt: new Date(),
      itens
    };
    reservas.push(r);
    return r;
  }

  return { prisma, reservas, servicos, profissionais, wheres, wheresPagamento, chamadas, reserva };
}

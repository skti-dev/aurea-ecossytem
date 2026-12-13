/**
 * Banco EM MEMÓRIA para provar a corrida da ocupação (agendamento/0034, `ocupacao.corrida.spec.ts`). Só para testes.
 *
 * O que ele imita do Postgres, e só isso:
 * - transação interativa: as linhas escritas ficam na transação e só ficam visíveis aos outros no commit; erro ⇒
 *   descarta;
 * - READ COMMITTED: toda leitura vê o que está commitado AGORA, mais as linhas que a própria transação escreveu;
 * - `pg_try_advisory_xact_lock`: um dono por chave, sem espera, solto no fim da transação (com ou sem erro), DEPOIS do
 *   commit;
 * - o cliente de transação não tem `$transaction` (como o do Prisma).
 *
 * A semântica real do PG foi conferida no banco do dev (notas de implementação da spec). Aqui se prova a ORQUESTRAÇÃO
 * dos serviços sobre ela.
 *
 * ⚠️ Escrito só com literais de objeto: os gates `pagamentoWriters`, `travas` e `ocupacao` varrem `src` atrás de
 * chamadas por ponto. Nada aqui é chamada desse tipo.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Qualquer = any;

export interface ReservaFake {
  id: string;
  tenantId: string;
  status: "hold" | "confirmada" | "cancelada";
  expiraEm: Date | null;
  token: string;
  consumidorNome?: string | null;
  consumidorTelefone?: string | null;
  consumidorEmail?: string | null;
}

export interface ItemFake {
  id: string;
  tenantId: string;
  reservaId: string;
  servicoId: string;
  profissionalId: string;
  inicio: Date;
  fim: Date;
  duracaoMin: number;
  valorCentavos: number;
  ordem: number;
  escolhas?: unknown;
}

interface Tabelas {
  reservas: Map<string, ReservaFake>;
  itens: Map<string, ItemFake>;
}

const vazias = (): Tabelas => ({ reservas: new Map(), itens: new Map() });

/** Avalia o subconjunto de `where` do Prisma que os serviços da ocupação usam. */
function casa(valor: Qualquer, where: Qualquer, reservas: Map<string, ReservaFake>): boolean {
  for (const [campo, cond] of Object.entries(where ?? {})) {
    if (campo === "OR") {
      if (!(cond as Qualquer[]).some((w) => casa(valor, w, reservas))) return false;
      continue;
    }
    if (campo === "reserva") {
      const reserva = reservas.get(valor.reservaId);
      if (!reserva || !casa(reserva, cond, reservas)) return false;
      continue;
    }
    const v = valor[campo];
    const num = (x: Qualquer) => (x instanceof Date ? x.getTime() : x);
    if (cond !== null && typeof cond === "object" && !(cond instanceof Date)) {
      const c = cond as Qualquer;
      if ("lt" in c && !(v !== null && v !== undefined && num(v) < num(c.lt))) return false;
      if ("gt" in c && !(v !== null && v !== undefined && num(v) > num(c.gt))) return false;
      if ("not" in c && num(v) === num(c.not)) return false;
      if ("in" in c && !(c.in as Qualquer[]).includes(v)) return false;
      continue;
    }
    if (num(v) !== num(cond)) return false;
  }
  return true;
}

export interface BancoOcupacaoFake {
  /** O cliente raiz, para injetar como `PrismaClient`. */
  prisma: Qualquer;
  /** Estado commitado (cópias). */
  reservas(): ReservaFake[];
  itens(): ItemFake[];
  /** Semeia direto no estado commitado. */
  semear(reserva: ReservaFake, itens: Omit<ItemFake, "tenantId" | "reservaId">[]): void;
  /** Quantas transações abriram (as repetidas contam). */
  transacoes(): number;
  /** Toma uma trava consultiva "por fora", como uma transação aberta em outro processo. Devolve o soltar. */
  segurarPorFora(chave: bigint): () => void;
}

export function criarBancoOcupacaoFake(opcoes: { duracaoServicoMin?: Record<string, number> } = {}): BancoOcupacaoFake {
  const commitado = vazias();
  const donos = new Map<bigint, string>();
  let seq = 0;
  let abertas = 0;

  function cliente(tx: { id: string; escritas: Tabelas } | null): Qualquer {
    /** Visão de leitura: o commitado de agora + o que esta transação escreveu. */
    const visao = (): Tabelas => {
      if (!tx) return commitado;
      return {
        reservas: new Map([...commitado.reservas, ...tx.escritas.reservas]),
        itens: new Map([...commitado.itens, ...tx.escritas.itens])
      };
    };
    const destino = (): Tabelas => (tx ? tx.escritas : commitado);

    const cli: Qualquer = {
      servico: {
        findFirst: async ({ where }: Qualquer) => ({
          ativo: true,
          duracaoMin: opcoes.duracaoServicoMin?.[where.id] ?? 30,
          valorCentavos: 5000,
          nome: "Serviço",
          tipos: []
        })
      },
      profissional: { findFirst: async () => ({ nome: "Profissional" }) },
      pagamentoReserva: { findFirst: async () => null, updateMany: async () => ({ count: 1 }) },
      sessaoPagamento: { updateMany: async () => ({ count: 1 }) },
      reserva: {
        findFirst: async ({ where, include }: Qualquer) => {
          const v = visao();
          const r = [...v.reservas.values()].find((x) => casa(x, where, v.reservas));
          if (!r) return null;
          if (!include?.itens) return { ...r };
          return { ...r, itens: [...v.itens.values()].filter((i) => i.reservaId === r.id).map((i) => ({ ...i })) };
        },
        create: async ({ data }: Qualquer) => {
          const id = `r${++seq}`;
          const d = destino();
          d.reservas.set(id, { id, tenantId: data.tenantId, status: data.status, expiraEm: data.expiraEm, token: data.token });
          for (const it of data.itens?.create ?? []) {
            const itemId = `i${++seq}`;
            d.itens.set(itemId, { ...it, id: itemId, reservaId: id });
          }
          return { id };
        },
        updateMany: async ({ where, data }: Qualquer) => {
          const v = visao();
          let count = 0;
          for (const r of v.reservas.values()) {
            if (casa(r, where, v.reservas)) {
              destino().reservas.set(r.id, { ...r, ...data });
              count++;
            }
          }
          return { count };
        }
      },
      reservaServico: {
        findFirst: async ({ where }: Qualquer) => {
          const v = visao();
          const i = [...v.itens.values()].find((x) => casa(x, where, v.reservas));
          return i ? { id: i.id } : null;
        },
        findMany: async ({ where }: Qualquer) => {
          const v = visao();
          return [...v.itens.values()].filter((x) => casa(x, where, v.reservas)).map((i) => ({ ...i }));
        },
        updateMany: async ({ where, data }: Qualquer) => {
          const v = visao();
          let count = 0;
          for (const i of v.itens.values()) {
            if (casa(i, where, v.reservas)) {
              destino().itens.set(i.id, { ...i, ...data });
              count++;
            }
          }
          return { count };
        }
      },
      $queryRaw: async (partes: TemplateStringsArray, chave: bigint) => {
        if (!tx) throw new Error("trava consultiva fora de transação (cairia no fim do statement)");
        if (!partes.join("?").includes("pg_try_advisory_xact_lock")) throw new Error("SQL inesperado no fake");
        const dono = donos.get(chave);
        if (dono !== undefined && dono !== tx.id) return [{ ok: false }];
        donos.set(chave, tx.id);
        return [{ ok: true }];
      }
    };

    if (!tx) {
      cli.$transaction = async (corpo: (t: unknown) => Promise<unknown>) => {
        abertas++;
        const atual = { id: `tx${++seq}`, escritas: vazias() };
        const soltar = () => {
          for (const [k, dono] of [...donos]) if (dono === atual.id) donos.delete(k);
        };
        try {
          const r = await corpo(cliente(atual));
          // Commit ANTES de soltar as travas, como o Postgres.
          for (const [id, linha] of atual.escritas.reservas) commitado.reservas.set(id, linha);
          for (const [id, linha] of atual.escritas.itens) commitado.itens.set(id, linha);
          soltar();
          return r;
        } catch (erro) {
          soltar();
          throw erro;
        }
      };
    }
    return cli;
  }

  return {
    prisma: cliente(null),
    reservas: () => [...commitado.reservas.values()].map((r) => ({ ...r })),
    itens: () => [...commitado.itens.values()].map((i) => ({ ...i })),
    semear(reserva, itens) {
      commitado.reservas.set(reserva.id, { ...reserva });
      for (const it of itens) commitado.itens.set(it.id, { ...it, tenantId: reserva.tenantId, reservaId: reserva.id });
    },
    transacoes: () => abertas,
    segurarPorFora(chave) {
      const id = `fora${++seq}`;
      donos.set(chave, id);
      return () => {
        if (donos.get(chave) === id) donos.delete(chave);
      };
    }
  };
}

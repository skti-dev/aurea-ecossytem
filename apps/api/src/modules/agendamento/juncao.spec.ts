import "reflect-metadata";
import { describe, it, expect, beforeEach, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";
import type { ChaveCliente } from "@aurea/contracts";
import { HoldStoreMemoria } from "../../shared/infra/contadores/HoldStoreMemoria";
import { chaveDaTravaDoCliente } from "./services/clientes/travaCliente";
import {
  chavesDoGrupo,
  colunasDaChave,
  colunasDaPrincipal,
  contatosJuntados,
  gruposDasPrincipais,
  resolverPrincipal,
  whereDoGrupo
} from "./services/juncao/grupoDoCliente";
import { apagarVinculosDoGrupo } from "./services/juncao/apagarVinculosDoGrupo";
import { JuntarClientesService } from "./services/juncao/JuntarClientesService";
import { SepararContatoService } from "./services/juncao/SepararContatoService";

/**
 * Juntar e separar clientes (agendamento/0048). O `vinculoCliente` é um banco FALSO em memória que entende o `where` que
 * o código usa (igualdade de colunas e `OR`) — e que RECUSA um `where` sem `tenantId` ou com coluna `undefined` (G1 do
 * invariantes-guard: o Prisma descartaria o filtro e alcançaria os vínculos de outros clientes). Assim os testes provam o
 * comportamento (achatamento, limite, separar) e o isolamento ao mesmo tempo.
 */

type Linha = {
  id: string;
  tenantId: string;
  chaveTipo: string;
  chaveValor: string;
  principalTipo: string;
  principalValor: string;
  autorId: string;
};

const T1 = "t1";
const T2 = "t2";
const A: ChaveCliente = { tipo: "email", email: "ana@x.com" };
const B: ChaveCliente = { tipo: "email", email: "ana.souza@y.com" };
const C: ChaveCliente = { tipo: "telefone", telefone: "+5521999990000" };
const D: ChaveCliente = { tipo: "email", email: "d@x.com" };
const E: ChaveCliente = { tipo: "email", email: "e@x.com" };
const F: ChaveCliente = { tipo: "email", email: "f@x.com" };

let linhas: Linha[] = [];
let clientesExistentes: Set<string>;
let seq = 0;

function casa(l: Linha, where: Record<string, unknown>): boolean {
  for (const [k, v] of Object.entries(where)) {
    if (k === "OR") {
      if (!(v as Record<string, unknown>[]).some((w) => casa(l, w))) return false;
      continue;
    }
    if (v === undefined) throw new Error(`where com ${k} undefined (G1)`);
    if ((l as Record<string, unknown>)[k] !== v) return false;
  }
  return true;
}
function exigirTenantNoWhere(where: Record<string, unknown>) {
  if (!where || typeof where.tenantId !== "string" || !where.tenantId) throw new Error("where sem tenantId");
}

const vinculoCliente = {
  findFirst: vi.fn(async ({ where }: { where: Record<string, unknown> }) => {
    exigirTenantNoWhere(where);
    return linhas.find((l) => casa(l, where)) ?? null;
  }),
  findMany: vi.fn(async ({ where }: { where: Record<string, unknown> }) => {
    exigirTenantNoWhere(where);
    return linhas
      .filter((l) => casa(l, where))
      .sort((a, b) => (a.chaveTipo + a.chaveValor < b.chaveTipo + b.chaveValor ? -1 : 1));
  }),
  updateMany: vi.fn(async ({ where, data }: { where: Record<string, unknown>; data: Partial<Linha> }) => {
    exigirTenantNoWhere(where);
    const alvo = linhas.filter((l) => casa(l, where));
    for (const l of alvo) Object.assign(l, data);
    return { count: alvo.length };
  }),
  create: vi.fn(async ({ data }: { data: Omit<Linha, "id"> }) => {
    if (linhas.some((l) => l.tenantId === data.tenantId && l.chaveTipo === data.chaveTipo && l.chaveValor === data.chaveValor)) {
      throw Object.assign(new Error("Unique constraint failed"), { code: "P2002" });
    }
    const l = { id: `v${++seq}`, ...data };
    linhas.push(l);
    return { id: l.id };
  }),
  deleteMany: vi.fn(async ({ where }: { where: Record<string, unknown> }) => {
    exigirTenantNoWhere(where);
    const antes = linhas.length;
    linhas = linhas.filter((l) => !casa(l, where));
    return { count: antes - linhas.length };
  })
};

const valorDe = (c: ChaveCliente) => (c.tipo === "email" ? c.email : c.telefone);

/** A reserva "existe" se ALGUMA chave do `OR` do grupo é de um cliente existente NO tenant pedido. */
const reserva = {
  findFirst: vi.fn(async ({ where }: { where: { tenantId: string; itens: unknown; AND: [{ OR: Record<string, unknown>[] }] } }) => {
    exigirTenantNoWhere(where);
    expect(where.itens).toEqual({ some: { tenantId: where.tenantId } });
    const achou = where.AND[0].OR.some((w) => {
      const valor = (w.consumidorEmail ?? w.consumidorTelefone) as string;
      return clientesExistentes.has(`${where.tenantId}|${valor}`);
    });
    return achou ? { id: "r1" } : null;
  })
};

const prismaMock = {
  vinculoCliente,
  reserva,
  $transaction: vi.fn(async (fn: (tx: unknown) => unknown) => fn(prismaMock))
};
const prisma = prismaMock as unknown as PrismaClient;
let holds: HoldStoreMemoria;

function vincular(tenantId: string, chave: ChaveCliente, principal: ChaveCliente) {
  linhas.push({
    id: `v${++seq}`,
    tenantId,
    ...colunasDaChave(chave),
    ...colunasDaPrincipal(principal),
    autorId: "u0"
  });
}
function existe(tenantId: string, ...chaves: ChaveCliente[]) {
  for (const c of chaves) clientesExistentes.add(`${tenantId}|${valorDe(c)}`);
}

const juntar = (chave: ChaveCliente, outra: ChaveCliente, tenantId = T1) =>
  new JuntarClientesService(prisma, holds).execute({ tenantId, autorId: "u1", chave, outra });
const separar = (chave: ChaveCliente, contato: ChaveCliente, tenantId = T1) =>
  new SepararContatoService(prisma, holds).execute({ tenantId, chave, contato });

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "info").mockImplementation(() => undefined);
  linhas = [];
  clientesExistentes = new Set();
  holds = new HoldStoreMemoria();
});

describe("grupoDoCliente (0048) — leitura do grupo", () => {
  it("chave sem vínculo é a própria principal; juntada resolve para a principal", async () => {
    vincular(T1, B, A);
    expect(await resolverPrincipal(prisma, T1, A)).toEqual(A);
    expect(await resolverPrincipal(prisma, T1, B)).toEqual(A);
    expect(await chavesDoGrupo(prisma, T1, B)).toEqual({ principal: A, contatos: [B], chaves: [A, B] });
  });

  it("o vínculo de OUTRO tenant não vale aqui (C12)", async () => {
    vincular(T2, B, A);
    expect(await resolverPrincipal(prisma, T1, B)).toEqual(B);
    expect(await contatosJuntados(prisma, T1, A)).toEqual([]);
  });

  it("G1: tenantId ou valor vazio lança ANTES de consultar", async () => {
    await expect(resolverPrincipal(prisma, "", A)).rejects.toThrow();
    await expect(resolverPrincipal(prisma, T1, { tipo: "email", email: "" })).rejects.toThrow();
    await expect(contatosJuntados(prisma, T1, { tipo: "telefone", telefone: undefined as never })).rejects.toThrow();
    await expect(apagarVinculosDoGrupo(prisma as never, T1, { tipo: "email", email: "" })).rejects.toThrow();
    await expect(apagarVinculosDoGrupo(prisma as never, "", A)).rejects.toThrow();
    expect(vinculoCliente.findFirst).not.toHaveBeenCalled();
    expect(vinculoCliente.findMany).not.toHaveBeenCalled();
    expect(vinculoCliente.deleteMany).not.toHaveBeenCalled();
    expect(() => colunasDaChave({ tipo: "email", email: "" })).toThrow();
    expect(() => colunasDaPrincipal({ tipo: "telefone", telefone: "" })).toThrow();
  });

  it("A6: acima do teto de contatos lança (falha fechada) em vez de agir sobre parte", async () => {
    for (const c of [B, C, D, E, F]) vincular(T1, c, A);
    await expect(contatosJuntados(prisma, T1, A)).rejects.toThrow(/teto/);
  });

  it("gruposDasPrincipais: uma consulta, com o tenant; lista vazia não consulta", async () => {
    vincular(T1, B, A);
    vincular(T1, C, A);
    const mapa = await gruposDasPrincipais(prisma, T1, [A, D]);
    expect(mapa.get("email:ana@x.com")).toEqual([A, B, C]);
    expect(mapa.get("email:d@x.com")).toEqual([D]);
    expect(vinculoCliente.findMany).toHaveBeenCalledTimes(1);
    expect((await gruposDasPrincipais(prisma, T1, [])).size).toBe(0);
    expect(vinculoCliente.findMany).toHaveBeenCalledTimes(1);
  });

  it("whereDoGrupo: o OR dentro de um AND (G4); sem chave lança", () => {
    expect(whereDoGrupo([A, C])).toEqual({
      AND: [{ OR: [{ consumidorEmail: "ana@x.com" }, { consumidorEmail: null, consumidorTelefone: "+5521999990000" }] }]
    });
    expect(() => whereDoGrupo([])).toThrow();
  });
});

describe("JuntarClientesService (0048)", () => {
  it("junta B a A: cria o vínculo B → A com o autor e o tenant", async () => {
    existe(T1, A, B);
    await juntar(A, B);
    expect(linhas).toEqual([
      expect.objectContaining({ tenantId: T1, chaveTipo: "email", chaveValor: "ana.souza@y.com", principalValor: "ana@x.com", autorId: "u1" })
    ]);
  });

  it("C5: B que já tinha contatos leva todos para A (sem dois níveis)", async () => {
    existe(T1, A, B, C);
    vincular(T1, C, B);
    await juntar(A, B);
    expect(await chavesDoGrupo(prisma, T1, C)).toEqual({ principal: A, contatos: [B, C], chaves: [A, B, C] });
  });

  it("juntar por uma chave juntada resolve as principais dos dois lados", async () => {
    existe(T1, A, B, D);
    vincular(T1, B, A);
    await juntar(B, D); // B é contato de A ⇒ D entra em A
    expect((await chavesDoGrupo(prisma, T1, D)).principal).toEqual(A);
  });

  it("C4: o mesmo cliente, ou já juntos ⇒ 409 CLIENTES_JA_JUNTOS, nada escrito", async () => {
    existe(T1, A, B);
    await expect(juntar(A, { tipo: "email", email: "ana@x.com" })).rejects.toMatchObject({ statusCode: 409, code: "CLIENTES_JA_JUNTOS" });
    vincular(T1, B, A);
    await expect(juntar(B, A)).rejects.toMatchObject({ code: "CLIENTES_JA_JUNTOS" });
    expect(vinculoCliente.create).not.toHaveBeenCalled();
    expect(vinculoCliente.updateMany).not.toHaveBeenCalled();
  });

  it("C4: passar de 5 contatos ⇒ 409 LIMITE_CONTATOS_CLIENTE, nada escrito", async () => {
    existe(T1, A, B, C, D, E, F);
    vincular(T1, B, A);
    vincular(T1, C, A);
    vincular(T1, D, E); // A tem 3, E tem 2 ⇒ 5 (cabe)
    await juntar(A, E);
    expect((await chavesDoGrupo(prisma, T1, A)).chaves).toHaveLength(5);
    vi.clearAllMocks();
    await expect(juntar(A, F)).rejects.toMatchObject({ statusCode: 409, code: "LIMITE_CONTATOS_CLIENTE" });
    expect(vinculoCliente.create).not.toHaveBeenCalled();
  });

  it("C12: cliente que só existe em OUTRO tenant ⇒ 404, nada escrito", async () => {
    existe(T1, A);
    existe(T2, B);
    await expect(juntar(A, B)).rejects.toMatchObject({ statusCode: 404, code: "CLIENTE_NAO_ENCONTRADO" });
    expect(linhas).toEqual([]);
    // Toda leitura de reserva foi pelo tenant do pedido.
    for (const [arg] of reserva.findFirst.mock.calls) expect(arg.where.tenantId).toBe(T1);
  });

  it("D5: com a trava de um dos clientes tomada ⇒ 409 CLIENTE_EM_ALTERACAO, nada escrito", async () => {
    existe(T1, A, B);
    await holds.tentarSegurar(chaveDaTravaDoCliente(T1, B), "outro", 60_000);
    await expect(juntar(A, B)).rejects.toMatchObject({ statusCode: 409, code: "CLIENTE_EM_ALTERACAO" });
    expect(linhas).toEqual([]);
  });

  it("G3: o único do banco (corrida) vira 409 CLIENTES_JA_JUNTOS, sem o erro cru", async () => {
    existe(T1, A, B);
    vinculoCliente.create.mockRejectedValueOnce(Object.assign(new Error("Unique constraint failed on ana@x.com"), { code: "P2002" }));
    await expect(juntar(A, B)).rejects.toMatchObject({ code: "CLIENTES_JA_JUNTOS" });
    vinculoCliente.create.mockRejectedValueOnce(
      Object.assign(new Error('violates check constraint "x" Failing row contains (ana@x.com)'), {
        name: "PrismaClientUnknownRequestError"
      })
    );
    const erro = await juntar(A, B).catch((e: Error) => e);
    expect(String((erro as Error).message)).not.toContain("ana@x.com");
  });

  it("o log não leva a chave (só tenant, autor e tamanho)", async () => {
    existe(T1, A, B);
    await juntar(A, B);
    const logs = vi.mocked(console.info).mock.calls.map((c) => String(c[0]));
    expect(logs.join("\n")).not.toMatch(/ana@|souza|\+55/);
  });

  it("G1: chave vazia lança antes de qualquer consulta", async () => {
    await expect(juntar(A, { tipo: "email", email: "" })).rejects.toThrow();
    await expect(
      new JuntarClientesService(prisma, holds).execute({ tenantId: "", autorId: "u1", chave: A, outra: B })
    ).rejects.toThrow();
    expect(vinculoCliente.findFirst).not.toHaveBeenCalled();
  });
});

describe("SepararContatoService (0048)", () => {
  it("C7: apaga só o vínculo daquele contato com aquela principal, no tenant", async () => {
    vincular(T1, B, A);
    vincular(T1, C, A);
    vincular(T2, B, A);
    await separar(A, B);
    expect(linhas.map((l) => `${l.tenantId}|${l.chaveValor}`).sort()).toEqual(["t1|+5521999990000", "t2|ana.souza@y.com"]);
    expect(vinculoCliente.deleteMany.mock.calls[0]![0].where).toEqual({
      tenantId: T1,
      chaveTipo: "email",
      chaveValor: "ana.souza@y.com",
      principalTipo: "email",
      principalValor: "ana@x.com"
    });
  });

  it("contato que não está junto deste cliente ⇒ 404 VINCULO_NAO_ENCONTRADO", async () => {
    vincular(T1, B, D);
    await expect(separar(A, B)).rejects.toMatchObject({ statusCode: 404, code: "VINCULO_NAO_ENCONTRADO" });
    expect(linhas).toHaveLength(1);
  });

  it("pela chave de um contato: resolve a principal do grupo", async () => {
    vincular(T1, B, A);
    vincular(T1, C, A);
    await separar(C, B);
    expect(linhas.map((l) => l.chaveValor)).toEqual(["+5521999990000"]);
  });

  it("D5: com a trava da principal tomada ⇒ 409, nada apagado", async () => {
    vincular(T1, B, A);
    await holds.tentarSegurar(chaveDaTravaDoCliente(T1, A), "outro", 60_000);
    await expect(separar(A, B)).rejects.toMatchObject({ code: "CLIENTE_EM_ALTERACAO" });
    expect(linhas).toHaveLength(1);
  });

  it("G1: contato vazio lança antes de consultar", async () => {
    await expect(separar(A, { tipo: "telefone", telefone: "" })).rejects.toThrow();
    expect(vinculoCliente.deleteMany).not.toHaveBeenCalled();
  });
});

describe("apagarVinculosDoGrupo (0048, eliminação)", () => {
  it("apaga os vínculos daquela principal, só no tenant", async () => {
    vincular(T1, B, A);
    vincular(T1, C, A);
    vincular(T1, E, D);
    vincular(T2, B, A);
    expect(await apagarVinculosDoGrupo(prisma as never, T1, A)).toBe(2);
    expect(linhas.map((l) => `${l.tenantId}|${l.chaveValor}`).sort()).toEqual(["t1|e@x.com", "t2|ana.souza@y.com"]);
  });
});

import "reflect-metadata";
import { describe, it, expect, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { chaveDaReserva, chaveParaColunas, whereDaChave } from "./services/clientes/consultaClientes";
import { AUTOR_DESCONHECIDO, montarAnotacoes } from "./services/anotacoes/montarAnotacoes";

/**
 * Peças puras das anotações do cliente (agendamento/0045): a chave da reserva é a MESMA regra do agrupamento da área
 * de clientes (0042), e a montagem lê os autores uma vez, no tenant, sem vazar `tenantId`/`autorId`.
 */

/** O predicado do Prisma aplicado à mão a uma reserva (só os campos que o `whereDaChave` usa). */
function casa(where: Record<string, unknown>, r: { consumidorEmail: string | null; consumidorTelefone: string | null }) {
  return Object.entries(where).every(([campo, valor]) => r[campo as keyof typeof r] === valor);
}

describe("chaveDaReserva (0045) — a regra do agrupamento", () => {
  it("e-mail quando existe; o predicado do detalhe casa a própria reserva", () => {
    const r = { consumidorEmail: "ana@x.com", consumidorTelefone: "+5521999990000" };
    const chave = chaveDaReserva(r)!;
    expect(chave).toEqual({ tipo: "email", email: "ana@x.com" });
    expect(casa(whereDaChave(chave) as Record<string, unknown>, r)).toBe(true);
    expect(chaveParaColunas(chave)).toEqual({ chaveTipo: "email", chaveValor: "ana@x.com" });
  });

  it("telefone na reserva sem e-mail; o predicado exige o e-mail nulo, como o SQL", () => {
    const r = { consumidorEmail: null, consumidorTelefone: "+5521999990000" };
    const chave = chaveDaReserva(r)!;
    expect(chave).toEqual({ tipo: "telefone", telefone: "+5521999990000" });
    expect(casa(whereDaChave(chave) as Record<string, unknown>, r)).toBe(true);
    expect(casa(whereDaChave(chave) as Record<string, unknown>, { ...r, consumidorEmail: "b@x.com" })).toBe(false);
    expect(chaveParaColunas(chave)).toEqual({ chaveTipo: "telefone", chaveValor: "+5521999990000" });
  });

  it("sem e-mail nem telefone (um hold) não tem chave", () => {
    expect(chaveDaReserva({ consumidorEmail: null, consumidorTelefone: null })).toBeNull();
  });
});

describe("montarAnotacoes (0045)", () => {
  const linha = (id: string, autorId: string) => ({
    id,
    texto: "x",
    autorId,
    criadaEm: new Date("2026-11-11T13:00:00Z"),
    editadaEm: null
  });

  it("uma leitura de autores, por { id in, tenantId }, sem repetir ids; instantes no fuso do tenant (não Z)", async () => {
    const findMany = vi.fn().mockResolvedValue([{ id: "u1", nome: "Ju" }]);
    const prisma = { user: { findMany } } as unknown as PrismaClient;

    const out = await montarAnotacoes(prisma, "t1", "America/Sao_Paulo", [
      linha("a", "u1"),
      linha("b", "u1"),
      linha("c", "u9")
    ]);

    expect(findMany).toHaveBeenCalledTimes(1);
    expect(findMany.mock.calls[0]![0].where).toEqual({ id: { in: ["u1", "u9"] }, tenantId: "t1" });
    expect(out.map((a) => a.autorNome)).toEqual(["Ju", "Ju", AUTOR_DESCONHECIDO]);
    expect(out[0]!.criadaEm).toBe("2026-11-11T10:00:00.000-03:00");
    expect(Object.keys(out[0]!).sort()).toEqual(["autorNome", "criadaEm", "editadaEm", "id", "texto"]);
  });

  it("lista vazia não consulta autores", async () => {
    const findMany = vi.fn();
    expect(await montarAnotacoes({ user: { findMany } } as unknown as PrismaClient, "t1", "UTC", [])).toEqual([]);
    expect(findMany).not.toHaveBeenCalled();
  });
});

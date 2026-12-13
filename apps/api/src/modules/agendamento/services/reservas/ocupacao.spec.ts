import { describe, it, expect, vi, afterEach } from "vitest";
import type { PrismaClient } from "@prisma/client";
import {
  OcupacaoEmDisputa,
  OcupacaoIndisponivel,
  PAUSAS_OCUPACAO_MS,
  TENTATIVAS_OCUPACAO,
  chaveDaOcupacao,
  comTransacaoDeOcupacao,
  garantirOcupacaoLivre,
  ocupacaoAtivaWhere
} from "./ocupacao";
import { clienteDeTransacao } from "./transacaoOcupacaoFake";

/**
 * A trava da ocupação (agendamento/0034). A semântica do Postgres (trava consultiva, READ COMMITTED) foi conferida
 * contra o banco do dev (notas de implementação); aqui se prova o que o código pede a ele, e em que ordem.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

const AGORA = new Date("2026-10-05T12:00:00Z");
const DEZ = new Date("2026-10-06T13:00:00Z");
const ONZE = new Date("2026-10-06T14:00:00Z");

function txFake() {
  const fake = {
    $queryRaw: vi.fn().mockResolvedValue([{ ok: true }]),
    reservaServico: { findFirst: vi.fn().mockResolvedValue(null) },
    $transaction: vi.fn()
  };
  return { fake, tx: clienteDeTransacao(fake) as Any };
}

/** O `bigint` passado à trava em cada chamada do `$queryRaw` (tagged template: valores a partir do 2º argumento). */
const chavesTravadas = (q: ReturnType<typeof vi.fn>) => q.mock.calls.map((c) => c[1] as bigint);

afterEach(() => vi.restoreAllMocks());

describe("chaveDaOcupacao", () => {
  it("determinística, int8 com sinal", () => {
    const k = chaveDaOcupacao("t1", "p1");
    expect(k).toBe(chaveDaOcupacao("t1", "p1"));
    expect(k >= -(2n ** 63n) && k < 2n ** 63n).toBe(true);
  });

  it("diferente por tenant (invariante 1) e por profissional", () => {
    const base = chaveDaOcupacao("t1", "p1");
    expect(chaveDaOcupacao("t2", "p1")).not.toBe(base);
    expect(chaveDaOcupacao("t1", "p2")).not.toBe(base);
  });
});

describe("ocupacaoAtivaWhere", () => {
  it("confirmada, ou hold ainda no prazo — o predicado do motor", () => {
    expect(ocupacaoAtivaWhere(AGORA)).toEqual({
      OR: [{ status: "confirmada" }, { status: "hold", expiraEm: { gt: AGORA } }]
    });
  });
});

describe("garantirOcupacaoLivre", () => {
  const item = { profissionalId: "p1", inicio: DEZ, fim: ONZE };

  it("recusa o cliente RAIZ (fora de transação a trava sumiria em silêncio) — sem nenhuma query", async () => {
    const { fake } = txFake();
    await expect(
      garantirOcupacaoLivre(fake as Any, { tenantId: "t1", agora: AGORA, itens: [item] })
    ).rejects.toThrow("exige o cliente da transação");
    expect(fake.$queryRaw).not.toHaveBeenCalled();
    expect(fake.reservaServico.findFirst).not.toHaveBeenCalled();
  });

  it("itens vazios é erro de programação, nunca \"livre\"", async () => {
    const { tx, fake } = txFake();
    await expect(garantirOcupacaoLivre(tx, { tenantId: "t1", agora: AGORA, itens: [] })).rejects.toThrow("sem itens");
    expect(fake.$queryRaw).not.toHaveBeenCalled();
  });

  it("trava SEM espera (pg_try_advisory_xact_lock), uma por profissional, deduplicada e em ordem crescente", async () => {
    const { tx, fake } = txFake();
    const itens = [
      { profissionalId: "p3", inicio: DEZ, fim: ONZE },
      { profissionalId: "p1", inicio: DEZ, fim: ONZE },
      { profissionalId: "p3", inicio: ONZE, fim: new Date(ONZE.getTime() + 3_600_000) },
      { profissionalId: "p2", inicio: DEZ, fim: ONZE }
    ];
    await garantirOcupacaoLivre(tx, { tenantId: "t1", agora: AGORA, itens });

    const sql = (fake.$queryRaw.mock.calls[0]![0] as TemplateStringsArray).join("?");
    expect(sql).toBe("SELECT pg_try_advisory_xact_lock(?) AS ok");
    const esperadas = ["p1", "p2", "p3"].map((p) => chaveDaOcupacao("t1", p)).sort((a, b) => (a < b ? -1 : 1));
    expect(chavesTravadas(fake.$queryRaw)).toEqual(esperadas);
  });

  it("todas as travas vêm ANTES de qualquer releitura", async () => {
    const { tx, fake } = txFake();
    await garantirOcupacaoLivre(tx, {
      tenantId: "t1",
      agora: AGORA,
      itens: [item, { profissionalId: "p2", inicio: DEZ, fim: ONZE }]
    });
    const ultimaTrava = Math.max(...fake.$queryRaw.mock.invocationCallOrder);
    for (const ordem of fake.reservaServico.findFirst.mock.invocationCallOrder) {
      expect(ordem).toBeGreaterThan(ultimaTrava);
    }
  });

  it("trava recusada ⇒ OcupacaoEmDisputa, sem releitura", async () => {
    const { tx, fake } = txFake();
    fake.$queryRaw.mockResolvedValue([{ ok: false }]);
    await expect(garantirOcupacaoLivre(tx, { tenantId: "t1", agora: AGORA, itens: [item] })).rejects.toBeInstanceOf(
      OcupacaoEmDisputa
    );
    expect(fake.reservaServico.findFirst).not.toHaveBeenCalled();
  });

  it("releitura: tenant, profissional, intervalo semiaberto e o predicado do motor", async () => {
    const { tx, fake } = txFake();
    await garantirOcupacaoLivre(tx, { tenantId: "t1", agora: AGORA, itens: [item] });
    expect(fake.reservaServico.findFirst).toHaveBeenCalledWith({
      where: {
        tenantId: "t1",
        profissionalId: "p1",
        inicio: { lt: ONZE },
        fim: { gt: DEZ },
        reserva: ocupacaoAtivaWhere(AGORA)
      },
      select: { id: true }
    });
  });

  it("ignorar: o próprio item (reagendar) e a própria reserva (transições dela)", async () => {
    const { tx, fake } = txFake();
    await garantirOcupacaoLivre(tx, {
      tenantId: "t1",
      agora: AGORA,
      itens: [item],
      ignorar: { itemId: "i1", reservaId: "r1" }
    });
    expect(fake.reservaServico.findFirst.mock.calls[0]![0].where).toMatchObject({
      id: { not: "i1" },
      reservaId: { not: "r1" }
    });
  });

  it("achou um atendimento que ocupa e se sobrepõe ⇒ OcupacaoIndisponivel", async () => {
    const { tx, fake } = txFake();
    fake.reservaServico.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: "x" });
    await expect(
      garantirOcupacaoLivre(tx, {
        tenantId: "t1",
        agora: AGORA,
        itens: [item, { profissionalId: "p2", inicio: DEZ, fim: ONZE }]
      })
    ).rejects.toBeInstanceOf(OcupacaoIndisponivel);
  });
});

describe("comTransacaoDeOcupacao", () => {
  function prismaFake() {
    return { $transaction: vi.fn() };
  }

  it("READ COMMITTED explícito e devolve o valor do corpo", async () => {
    const prisma = prismaFake();
    prisma.$transaction.mockImplementation(async (corpo: (tx: unknown) => unknown) => corpo("tx"));
    const corpo = vi.fn().mockResolvedValue(42);
    const r = await comTransacaoDeOcupacao(prisma as unknown as PrismaClient, { tenantId: "t1" }, corpo);
    expect(r).toBe(42);
    expect(prisma.$transaction.mock.calls[0]![1]).toEqual({ isolationLevel: "ReadCommitted" });
    expect(corpo).toHaveBeenCalledWith("tx");
  });

  it("disputa ⇒ repete a transação INTEIRA, com a pausa entre as tentativas (fora do corpo)", async () => {
    const prisma = prismaFake();
    const eventos: string[] = [];
    let n = 0;
    prisma.$transaction.mockImplementation(async () => {
      eventos.push("transacao");
      if (++n < TENTATIVAS_OCUPACAO) throw new OcupacaoEmDisputa();
      return "ok";
    });
    const dormir = vi.fn(async (ms: number) => {
      eventos.push(`dormir:${ms}`);
    });
    vi.spyOn(Math, "random").mockReturnValue(0);

    const r = await comTransacaoDeOcupacao(prisma as unknown as PrismaClient, { tenantId: "t1" }, vi.fn(), dormir);

    expect(r).toBe("ok");
    expect(eventos).toEqual([
      "transacao",
      `dormir:${PAUSAS_OCUPACAO_MS[0]}`,
      "transacao",
      `dormir:${PAUSAS_OCUPACAO_MS[1]}`,
      "transacao"
    ]);
  });

  it("disputa nas 3 ⇒ OcupacaoEmDisputa e um aviso só com ids", async () => {
    const prisma = prismaFake();
    prisma.$transaction.mockRejectedValue(new OcupacaoEmDisputa());
    const aviso = vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(
      comTransacaoDeOcupacao(
        prisma as unknown as PrismaClient,
        { tenantId: "t1", reservaId: "r1", profissionalIds: ["p1", "p1", "p2"] },
        vi.fn(),
        async () => {}
      )
    ).rejects.toBeInstanceOf(OcupacaoEmDisputa);
    expect(prisma.$transaction).toHaveBeenCalledTimes(TENTATIVAS_OCUPACAO);
    expect(aviso).toHaveBeenCalledTimes(1);
    expect(aviso).toHaveBeenCalledWith("[ocupacao:disputa-esgotada] tenant=t1 reserva=r1 profissionais=p1,p2");
  });

  it.each([
    ["OcupacaoIndisponivel", new OcupacaoIndisponivel()],
    ["erro de banco", new Error("banco fora")]
  ])("%s NÃO repete", async (_r, erro) => {
    const prisma = prismaFake();
    prisma.$transaction.mockRejectedValue(erro);
    const dormir = vi.fn(async () => {});
    await expect(
      comTransacaoDeOcupacao(prisma as unknown as PrismaClient, { tenantId: "t1" }, vi.fn(), dormir)
    ).rejects.toBe(erro);
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(dormir).not.toHaveBeenCalled();
  });

  it("a pausa tem variação de até 50% sobre a base", async () => {
    const prisma = prismaFake();
    let n = 0;
    prisma.$transaction.mockImplementation(async () => {
      if (++n < 2) throw new OcupacaoEmDisputa();
      return "ok";
    });
    const dormir = vi.fn(async (_ms: number) => {});
    vi.spyOn(Math, "random").mockReturnValue(0.999);
    await comTransacaoDeOcupacao(prisma as unknown as PrismaClient, { tenantId: "t1" }, vi.fn(), dormir);
    const ms = dormir.mock.calls[0]![0];
    expect(ms).toBeGreaterThanOrEqual(PAUSAS_OCUPACAO_MS[0]);
    expect(ms).toBeLessThanOrEqual(PAUSAS_OCUPACAO_MS[0] * 1.5);
  });
});

import "reflect-metadata";
import { describe, it, expect, beforeEach, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";
import {
  CONTESTACAO_BLOQUEIA_INTEGRAL,
  CONTESTACAO_BLOQUEIA_PARCIAL,
  EscritorPagamentoReserva,
  SESSOES_VIVAS
} from "./EscritorPagamentoReserva";
import { OcupacaoEmDisputa, OcupacaoIndisponivel } from "../reservas/ocupacao";
import { clienteDeTransacao } from "../reservas/transacaoOcupacaoFake";

/**
 * O escritor único do pagamento online (agendamento/0029, plan T2; tasks A6). A garantia real da transição
 * condicional é do Postgres; aqui se afirma o FORMATO de cada `where` (tenantId + status de origem) e o
 * tratamento do `count 0`. O fake da `$transaction` passa o PRÓPRIO fake como `tx` (na visão de transação, sem
 * `$transaction` — 0034), então uma exceção dentro do corpo é o que o Prisma faria (rollback) — e o método tem de
 * transformá-la em `false`.
 */

const T = "tenant-1";
const AGORA = new Date("2026-09-25T12:00:00Z");
const consumidor = { nome: "Ana", telefone: "11999990000", email: "ana@ex.com" };
const ITEM = {
  profissionalId: "pr1",
  inicio: new Date("2026-09-26T13:00:00Z"),
  fim: new Date("2026-09-26T14:00:00Z")
};

function criarFake() {
  const fake = {
    pagamentoReserva: { create: vi.fn(), updateMany: vi.fn() },
    sessaoPagamento: { create: vi.fn(), updateMany: vi.fn(), count: vi.fn() },
    contestacaoPagamento: { create: vi.fn(), updateMany: vi.fn() },
    reserva: { updateMany: vi.fn() },
    // 0034: a trava da ocupação (concedida) e os itens da reserva, que o Escritor lê na transação.
    reservaServico: { findMany: vi.fn(), findFirst: vi.fn() },
    $queryRaw: vi.fn(),
    $transaction: vi.fn()
  };
  fake.$transaction.mockImplementation(async (fn: (tx: unknown) => unknown) => fn(clienteDeTransacao(fake)));
  return fake;
}

let prisma: ReturnType<typeof criarFake>;
let escritor: EscritorPagamentoReserva;

const um = { count: 1 };
const zero = { count: 0 };

beforeEach(() => {
  prisma = criarFake();
  prisma.pagamentoReserva.updateMany.mockResolvedValue(um);
  prisma.sessaoPagamento.updateMany.mockResolvedValue(um);
  prisma.reserva.updateMany.mockResolvedValue(um);
  prisma.sessaoPagamento.count.mockResolvedValue(0);
  prisma.contestacaoPagamento.updateMany.mockResolvedValue(um);
  prisma.reservaServico.findMany.mockResolvedValue([ITEM]);
  prisma.reservaServico.findFirst.mockResolvedValue(null);
  prisma.$queryRaw.mockResolvedValue([{ ok: true }]);
  escritor = new EscritorPagamentoReserva(prisma as unknown as PrismaClient);
});

const whereDe = (fn: { mock: { calls: unknown[][] } }, i = 0) =>
  (fn.mock.calls[i]![0] as { where: Record<string, unknown> }).where;
const dataDe = (fn: { mock: { calls: unknown[][] } }, i = 0) =>
  (fn.mock.calls[i]![0] as { data: Record<string, unknown> }).data;

describe("abrirPagamento", () => {
  it("cria com tenantId, hash, dados e prazo máximo; P2002 sobe para o chamador", async () => {
    prisma.pagamentoReserva.create.mockResolvedValue({ id: "p1" });
    const prazo = new Date(AGORA.getTime() + 75 * 60_000);
    await escritor.abrirPagamento({
      tenantId: T,
      reservaId: "r1",
      valorServicosCentavos: 10000,
      segredoHash: "h",
      consumidor,
      consumidorId: null,
      prazoMaximo: prazo
    });
    expect(prisma.pagamentoReserva.create).toHaveBeenCalledWith({
      data: {
        tenantId: T,
        reservaId: "r1",
        valorServicosCentavos: 10000,
        segredoHash: "h",
        consumidorNome: "Ana",
        consumidorTelefone: "11999990000",
        consumidorEmail: "ana@ex.com",
        consumidorId: null,
        prazoMaximo: prazo
      }
    });

    prisma.pagamentoReserva.create.mockRejectedValue(Object.assign(new Error("dup"), { code: "P2002" }));
    await expect(
      escritor.abrirPagamento({
        tenantId: T,
        reservaId: "r1",
        valorServicosCentavos: 1,
        segredoHash: "h",
        consumidor,
        consumidorId: null,
        prazoMaximo: prazo
      })
    ).rejects.toMatchObject({ code: "P2002" });
  });
});

describe("atualizarDados", () => {
  it("só em_andamento e sem sessão aberta/processando; devolve o count", async () => {
    expect(await escritor.atualizarDados(T, "p1", consumidor)).toBe(1);
    expect(whereDe(prisma.pagamentoReserva.updateMany)).toEqual({
      id: "p1",
      tenantId: T,
      status: "em_andamento",
      sessoes: { none: { status: { in: ["aberta", "processando"] } } }
    });
    prisma.pagamentoReserva.updateMany.mockResolvedValue(zero);
    expect(await escritor.atualizarDados(T, "p1", consumidor)).toBe(0);
  });
});

describe("novaSessao", () => {
  const dados = {
    tenantId: T,
    pagamentoId: "p1",
    stripeContaId: "acct_1",
    meio: "cartao" as const,
    taxaCentavos: 561,
    totalCentavos: 10561,
    tarifaPlataformaCentavos: 100,
    tabelaTarifas: "stripe-br-2026-09",
    expiraEm: AGORA
  };

  it("incrementa com teto `sessoesCriadas lt 3` na MESMA transação e cria a sessão", async () => {
    prisma.sessaoPagamento.create.mockResolvedValue({ id: "s1" });
    expect(await escritor.novaSessao(dados)).toEqual({ id: "s1" });
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(whereDe(prisma.pagamentoReserva.updateMany)).toEqual({
      id: "p1",
      tenantId: T,
      status: "em_andamento",
      sessoesCriadas: { lt: 3 }
    });
    expect(dataDe(prisma.pagamentoReserva.updateMany)).toEqual({ sessoesCriadas: { increment: 1 } });
    expect(prisma.sessaoPagamento.create).toHaveBeenCalledWith({
      data: {
        tenantId: T,
        pagamentoId: "p1",
        stripeContaId: "acct_1",
        meio: "cartao",
        taxaCentavos: 561,
        totalCentavos: 10561,
        tarifaPlataformaCentavos: 100,
        tabelaTarifas: "stripe-br-2026-09",
        expiraEm: AGORA,
        prazoReembolsoHoras: null
      }
    });
  });

  it("recusa a 4ª (count 0) ⇒ null e NÃO cria sessão", async () => {
    prisma.pagamentoReserva.updateMany.mockResolvedValue(zero);
    expect(await escritor.novaSessao(dados)).toBeNull();
    expect(prisma.sessaoPagamento.create).not.toHaveBeenCalled();
  });

  it("outro erro propaga", async () => {
    prisma.sessaoPagamento.create.mockRejectedValue(new Error("banco"));
    await expect(escritor.novaSessao(dados)).rejects.toThrow("banco");
  });
});

describe("registrarSessao / marcarProcessando", () => {
  it("registrarSessao: criando ⇒ aberta, com tenantId", async () => {
    expect(await escritor.registrarSessao(T, "s1", "cs_1", "https://checkout.stripe.com/x")).toBe(1);
    expect(whereDe(prisma.sessaoPagamento.updateMany)).toEqual({ id: "s1", tenantId: T, status: "criando" });
    expect(dataDe(prisma.sessaoPagamento.updateMany)).toEqual({
      status: "aberta",
      checkoutSessionId: "cs_1",
      checkoutUrl: "https://checkout.stripe.com/x"
    });
    prisma.sessaoPagamento.updateMany.mockResolvedValue(zero);
    expect(await escritor.registrarSessao(T, "s1", "cs_1", "u")).toBe(0);
  });

  it("marcarProcessando: aberta ⇒ processando", async () => {
    const dados = { paymentIntentId: "pi_1", pixExpiraEm: AGORA, pixInstrucoesUrl: null };
    expect(await escritor.marcarProcessando(T, "s1", dados)).toBe(1);
    expect(whereDe(prisma.sessaoPagamento.updateMany)).toEqual({ id: "s1", tenantId: T, status: "aberta" });
    expect(dataDe(prisma.sessaoPagamento.updateMany)).toEqual({ status: "processando", ...dados });
    prisma.sessaoPagamento.updateMany.mockResolvedValue(zero);
    expect(await escritor.marcarProcessando(T, "s1", dados)).toBe(0);
  });
});

describe("encerrarSessao", () => {
  const liberar = { pagamentoId: "p1", reservaId: "r1", agora: AGORA };

  it("só de sessão viva, com tenantId", async () => {
    expect(await escritor.encerrarSessao(T, "s1")).toBe(true);
    expect(whereDe(prisma.sessaoPagamento.updateMany)).toEqual({
      id: "s1",
      tenantId: T,
      status: { in: [...SESSOES_VIVAS] }
    });
    expect(SESSOES_VIVAS).toEqual(["criando", "aberta", "processando"]);
    expect(dataDe(prisma.sessaoPagamento.updateMany)).toEqual({ status: "encerrada", encerradaEm: expect.any(Date) });
    expect(prisma.reserva.updateMany).not.toHaveBeenCalled();
  });

  it("count 0 na sessão ⇒ false e nada na reserva", async () => {
    prisma.sessaoPagamento.updateMany.mockResolvedValue(zero);
    expect(await escritor.encerrarSessao(T, "s1", liberar)).toBe(false);
    expect(prisma.reserva.updateMany).not.toHaveBeenCalled();
  });

  it("libera a reserva (expiraEm = agora) só sem OUTRA sessão viva", async () => {
    expect(await escritor.encerrarSessao(T, "s1", liberar)).toBe(true);
    expect(prisma.sessaoPagamento.count).toHaveBeenCalledWith({
      where: { tenantId: T, pagamentoId: "p1", id: { not: "s1" }, status: { in: [...SESSOES_VIVAS] } }
    });
    expect(prisma.reserva.updateMany).toHaveBeenCalledWith({
      where: { id: "r1", tenantId: T, status: "hold" },
      data: { expiraEm: AGORA }
    });
  });

  it("com outra sessão viva, NÃO libera", async () => {
    prisma.sessaoPagamento.count.mockResolvedValue(1);
    expect(await escritor.encerrarSessao(T, "s1", liberar)).toBe(true);
    expect(prisma.reserva.updateMany).not.toHaveBeenCalled();
  });

  it("lado da reserva é best-effort: count 0 nela NÃO desfaz o encerramento (true)", async () => {
    prisma.reserva.updateMany.mockResolvedValue(zero);
    expect(await escritor.encerrarSessao(T, "s1", liberar)).toBe(true);
  });
});

describe("[0037] encurtarPrazoDoHold (#172)", () => {
  const GRAVADO = new Date(AGORA.getTime() + 43 * 60_000);
  const PARA = new Date(AGORA.getTime() + 10 * 60_000);
  const d = (para = PARA) => ({ tenantId: T, pagamentoId: "p1", reservaId: "r1", gravado: GRAVADO, para });

  it("E1 — sem sessão viva: condicional pelo valor exato gravado, com tenantId; data só o prazo", async () => {
    expect(await escritor.encurtarPrazoDoHold(d())).toBe(1);
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(prisma.sessaoPagamento.count).toHaveBeenCalledWith({
      where: { tenantId: T, pagamentoId: "p1", status: { in: [...SESSOES_VIVAS] } }
    });
    expect(prisma.reserva.updateMany).toHaveBeenCalledWith({
      where: { id: "r1", tenantId: T, status: "hold", expiraEm: GRAVADO },
      data: { expiraEm: PARA }
    });
  });

  it.each([
    ["igual", GRAVADO],
    ["maior", new Date(GRAVADO.getTime() + 1)]
  ])("E2 — `para` %s ao gravado ⇒ 0, sem transação (nunca alonga)", async (_r, para) => {
    expect(await escritor.encurtarPrazoDoHold(d(para))).toBe(0);
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(prisma.reserva.updateMany).not.toHaveBeenCalled();
  });

  it("E3 — outro valor gravado (count 0) ⇒ 0", async () => {
    prisma.reserva.updateMany.mockResolvedValue(zero);
    expect(await escritor.encurtarPrazoDoHold(d())).toBe(0);
  });

  it("E4 — uma sessão viva no pagamento (outra execução com o mesmo valor, A1) ⇒ 0, reserva intacta", async () => {
    prisma.sessaoPagamento.count.mockResolvedValue(1);
    expect(await escritor.encurtarPrazoDoHold(d())).toBe(0);
    expect(prisma.reserva.updateMany).not.toHaveBeenCalled();
  });
});

describe("encerrarPagamento", () => {
  it("em_andamento ⇒ encerrado(+motivo); sem a condição por padrão", async () => {
    expect(await escritor.encerrarPagamento(T, "p1", "expirado")).toBe(1);
    expect(whereDe(prisma.pagamentoReserva.updateMany)).toEqual({ id: "p1", tenantId: T, status: "em_andamento" });
    expect(dataDe(prisma.pagamentoReserva.updateMany)).toEqual({ status: "encerrado", motivoEncerramento: "expirado" });
  });

  it("semSessaoViva põe a condição NO where (R3-6)", async () => {
    prisma.pagamentoReserva.updateMany.mockResolvedValue(zero);
    expect(await escritor.encerrarPagamento(T, "p1", "expirado", true)).toBe(0);
    expect(whereDe(prisma.pagamentoReserva.updateMany)).toEqual({
      id: "p1",
      tenantId: T,
      status: "em_andamento",
      sessoes: { none: { status: { in: [...SESSOES_VIVAS] } } }
    });
  });
});

describe("confirmarPago", () => {
  const base = {
    tenantId: T,
    sessaoId: "s1",
    pagamentoId: "p1",
    reservaId: "r1",
    paymentIntentId: "pi_1",
    consumidor,
    agora: AGORA
  };

  it("três transições condicionais numa transação; reserva exige expiraEm > agora", async () => {
    expect(await escritor.confirmarPago({ ...base, tardio: false })).toBe(true);
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(whereDe(prisma.sessaoPagamento.updateMany)).toEqual({
      id: "s1",
      tenantId: T,
      status: { in: ["aberta", "processando"] }
    });
    expect(dataDe(prisma.sessaoPagamento.updateMany)).toEqual({
      status: "paga",
      paymentIntentId: "pi_1",
      pagaEm: AGORA
    });
    expect(whereDe(prisma.pagamentoReserva.updateMany)).toEqual({ id: "p1", tenantId: T, status: "em_andamento" });
    expect(dataDe(prisma.pagamentoReserva.updateMany)).toEqual({ status: "pago", sessaoPagaId: "s1" });
    expect(whereDe(prisma.reserva.updateMany)).toEqual({
      id: "r1",
      tenantId: T,
      status: "hold",
      expiraEm: { gt: AGORA }
    });
    expect(dataDe(prisma.reserva.updateMany)).toEqual({
      status: "confirmada",
      consumidorNome: "Ana",
      consumidorTelefone: "11999990000",
      consumidorEmail: "ana@ex.com",
      expiraEm: null
    });
  });

  it("tardio: a reserva SEM a condição de prazo", async () => {
    expect(await escritor.confirmarPago({ ...base, tardio: true })).toBe(true);
    expect(whereDe(prisma.reserva.updateMany)).toEqual({ id: "r1", tenantId: T, status: "hold" });
  });

  it.each(["sessao", "pagamento", "reserva"] as const)("count 0 em %s ⇒ false (a transação aborta)", async (lado) => {
    if (lado === "sessao") prisma.sessaoPagamento.updateMany.mockResolvedValue(zero);
    if (lado === "pagamento") prisma.pagamentoReserva.updateMany.mockResolvedValue(zero);
    if (lado === "reserva") prisma.reserva.updateMany.mockResolvedValue(zero);
    expect(await escritor.confirmarPago({ ...base, tardio: false })).toBe(false);
  });

  it("count 0 na sessão para ANTES dos outros lados", async () => {
    prisma.sessaoPagamento.updateMany.mockResolvedValue(zero);
    await escritor.confirmarPago({ ...base, tardio: false });
    expect(prisma.pagamentoReserva.updateMany).not.toHaveBeenCalled();
    expect(prisma.reserva.updateMany).not.toHaveBeenCalled();
  });

  it("erro de banco propaga (não vira false)", async () => {
    prisma.reserva.updateMany.mockRejectedValue(new Error("banco"));
    await expect(escritor.confirmarPago({ ...base, tardio: false })).rejects.toThrow("banco");
  });
});

/**
 * 0034 — confirmar (no prazo ou tardio) e "no local" OCUPAM a agenda: a transação começa pela trava da ocupação, com
 * os itens da reserva lidos ali com `tenantId`, e a releitura por intervalo deixa a própria reserva de fora.
 */
describe("[0034] ocupação nas transições que ocupam", () => {
  const pago = {
    tenantId: T,
    sessaoId: "s1",
    pagamentoId: "p1",
    reservaId: "r1",
    paymentIntentId: "pi_1",
    consumidor,
    agora: AGORA
  };
  const noLocal = { tenantId: T, pagamentoId: "p1", reservaId: "r1", consumidor, agora: AGORA };
  const casos = [
    ["confirmarPago no prazo", () => escritor.confirmarPago({ ...pago, tardio: false })],
    ["confirmarPago tardio (E3)", () => escritor.confirmarPago({ ...pago, tardio: true })],
    ["confirmarNoLocal", () => escritor.confirmarNoLocal(noLocal)]
  ] as const;

  it.each(casos)("%s: READ COMMITTED, itens por {tenantId, reservaId}, trava e releitura ANTES de escrever", async (_r, chamar) => {
    expect(await chamar()).toBe(true);
    expect(prisma.$transaction.mock.calls[0]![1]).toEqual({ isolationLevel: "ReadCommitted" });
    expect(prisma.reservaServico.findMany.mock.calls[0]![0]).toEqual({
      where: { tenantId: T, reservaId: "r1" },
      select: { profissionalId: true, inicio: true, fim: true }
    });
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
    expect(prisma.reservaServico.findFirst.mock.calls[0]![0].where).toMatchObject({
      tenantId: T,
      profissionalId: "pr1",
      inicio: { lt: ITEM.fim },
      fim: { gt: ITEM.inicio },
      reservaId: { not: "r1" },
      reserva: { OR: [{ status: "confirmada" }, { status: "hold", expiraEm: { gt: AGORA } }] }
    });
    const releitura = prisma.reservaServico.findFirst.mock.invocationCallOrder[0]!;
    const escritas = [
      ...prisma.sessaoPagamento.updateMany.mock.invocationCallOrder,
      ...prisma.pagamentoReserva.updateMany.mock.invocationCallOrder,
      ...prisma.reserva.updateMany.mock.invocationCallOrder
    ];
    expect(escritas.length).toBeGreaterThan(0);
    for (const ordem of escritas) expect(ordem).toBeGreaterThan(releitura);
  });

  it.each(casos)("%s: sobreposição na releitura ⇒ OcupacaoIndisponivel, nada escrito", async (_r, chamar) => {
    prisma.reservaServico.findFirst.mockResolvedValue({ id: "de-outro" });
    await expect(chamar()).rejects.toBeInstanceOf(OcupacaoIndisponivel);
    expect(prisma.sessaoPagamento.updateMany).not.toHaveBeenCalled();
    expect(prisma.pagamentoReserva.updateMany).not.toHaveBeenCalled();
    expect(prisma.reserva.updateMany).not.toHaveBeenCalled();
  });

  it.each(casos)("%s: trava com outra transação nas 3 tentativas ⇒ OcupacaoEmDisputa, nada escrito", async (_r, chamar) => {
    prisma.$queryRaw.mockResolvedValue([{ ok: false }]);
    const aviso = vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(chamar()).rejects.toBeInstanceOf(OcupacaoEmDisputa);
    expect(prisma.$transaction).toHaveBeenCalledTimes(3);
    expect(prisma.reservaServico.findFirst).not.toHaveBeenCalled();
    expect(prisma.reserva.updateMany).not.toHaveBeenCalled();
    expect(aviso).toHaveBeenCalledWith(`[ocupacao:disputa-esgotada] tenant=${T} reserva=r1`);
    aviso.mockRestore();
  });

  it("confirmarPagoSemReserva NÃO ocupa: sem trava nem releitura", async () => {
    await escritor.confirmarPagoSemReserva({ tenantId: T, sessaoId: "s1", pagamentoId: "p1", paymentIntentId: null, agora: AGORA });
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
    expect(prisma.reservaServico.findMany).not.toHaveBeenCalled();
  });
});

describe("confirmarPagoSemReserva", () => {
  const dados = { tenantId: T, sessaoId: "s1", pagamentoId: "p1", paymentIntentId: "pi_1", agora: AGORA };

  it("sessão viva|encerrada ⇒ paga; pagamento encerrado(no_local) ⇒ pago; não toca a reserva", async () => {
    expect(await escritor.confirmarPagoSemReserva(dados)).toBe(true);
    expect(whereDe(prisma.sessaoPagamento.updateMany)).toEqual({
      id: "s1",
      tenantId: T,
      status: { in: ["aberta", "processando", "encerrada"] }
    });
    expect(whereDe(prisma.pagamentoReserva.updateMany)).toEqual({
      id: "p1",
      tenantId: T,
      status: "encerrado",
      motivoEncerramento: "no_local"
    });
    expect(dataDe(prisma.pagamentoReserva.updateMany)).toEqual({
      status: "pago",
      sessaoPagaId: "s1",
      motivoEncerramento: null
    });
    expect(prisma.reserva.updateMany).not.toHaveBeenCalled();
  });

  it.each(["sessao", "pagamento"] as const)("count 0 em %s ⇒ false", async (lado) => {
    if (lado === "sessao") prisma.sessaoPagamento.updateMany.mockResolvedValue(zero);
    else prisma.pagamentoReserva.updateMany.mockResolvedValue(zero);
    expect(await escritor.confirmarPagoSemReserva(dados)).toBe(false);
  });
});

describe("confirmarNoLocal", () => {
  const dados = { tenantId: T, pagamentoId: "p1", reservaId: "r1", consumidor, agora: AGORA };

  it("reserva hold com prazo NO where ⇒ confirmada; pagamento ⇒ encerrado(no_local); uma transação", async () => {
    expect(await escritor.confirmarNoLocal(dados)).toBe(true);
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(whereDe(prisma.reserva.updateMany)).toEqual({
      id: "r1",
      tenantId: T,
      status: "hold",
      expiraEm: { gt: AGORA }
    });
    expect(dataDe(prisma.reserva.updateMany)).toMatchObject({ status: "confirmada", consumidorEmail: "ana@ex.com", expiraEm: null });
    expect(whereDe(prisma.pagamentoReserva.updateMany)).toEqual({ id: "p1", tenantId: T, status: "em_andamento" });
    expect(dataDe(prisma.pagamentoReserva.updateMany)).toEqual({ status: "encerrado", motivoEncerramento: "no_local" });
  });

  it.each(["reserva", "pagamento"] as const)("count 0 em %s ⇒ false", async (lado) => {
    if (lado === "reserva") prisma.reserva.updateMany.mockResolvedValue(zero);
    else prisma.pagamentoReserva.updateMany.mockResolvedValue(zero);
    expect(await escritor.confirmarNoLocal(dados)).toBe(false);
  });
});

describe("devolverSessao", () => {
  const base = { tenantId: T, sessaoId: "s1", motivo: "horario_indisponivel" as const, paymentIntentId: "pi_1", agora: AGORA };

  it("NUNCA a partir de `paga`: origem aberta|processando|encerrada", async () => {
    expect(await escritor.devolverSessao(base)).toBe(true);
    const where = whereDe(prisma.sessaoPagamento.updateMany);
    expect(where).toEqual({ id: "s1", tenantId: T, status: { in: ["aberta", "processando", "encerrada"] } });
    expect((where.status as { in: string[] }).in).not.toContain("paga");
    expect(dataDe(prisma.sessaoPagamento.updateMany)).toEqual({
      status: "reembolso_pendente",
      motivoReembolso: "horario_indisponivel",
      paymentIntentId: "pi_1",
      reembolsoSolicitadoEm: AGORA,
      proximaTentativaEm: null
    });
    expect(prisma.reserva.updateMany).not.toHaveBeenCalled();
    expect(prisma.pagamentoReserva.updateMany).not.toHaveBeenCalled();
  });

  it("com cancelarReserva e encerrarPagamento: formatos com tenantId e status de origem", async () => {
    await escritor.devolverSessao({
      ...base,
      cancelarReserva: { reservaId: "r1" },
      encerrarPagamento: { pagamentoId: "p1", motivo: "reserva_cancelada" }
    });
    expect(prisma.reserva.updateMany).toHaveBeenCalledWith({
      where: { id: "r1", tenantId: T, status: "hold" },
      data: { status: "cancelada", expiraEm: null }
    });
    expect(prisma.pagamentoReserva.updateMany).toHaveBeenCalledWith({
      where: { id: "p1", tenantId: T, status: "em_andamento" },
      data: { status: "encerrado", motivoEncerramento: "reserva_cancelada" }
    });
  });

  it("count 0 na sessão ⇒ false; lados da reserva/pagamento são best-effort", async () => {
    prisma.sessaoPagamento.updateMany.mockResolvedValue(zero);
    expect(await escritor.devolverSessao(base)).toBe(false);

    prisma.sessaoPagamento.updateMany.mockResolvedValue(um);
    prisma.reserva.updateMany.mockResolvedValue(zero);
    prisma.pagamentoReserva.updateMany.mockResolvedValue(zero);
    expect(
      await escritor.devolverSessao({
        ...base,
        cancelarReserva: { reservaId: "r1" },
        encerrarPagamento: { pagamentoId: "p1", motivo: "reserva_cancelada" }
      })
    ).toBe(true);
  });
});

describe("solicitarReembolsoDoPago", () => {
  const dados = { tenantId: T, reservaId: "r1", sessaoId: "s1", agora: AGORA };

  it("reserva ≠ cancelada ⇒ cancelada e sessão paga ⇒ reembolso_pendente(cancelada_pelo_estabelecimento)", async () => {
    expect(await escritor.solicitarReembolsoDoPago(dados)).toBe(true);
    expect(whereDe(prisma.reserva.updateMany)).toEqual({ id: "r1", tenantId: T, status: { not: "cancelada" } });
    // 0030 (H7): contestação aberta/perdida no `where` (defesa na corrida com o webhook), com tenantId na relação.
    expect(whereDe(prisma.sessaoPagamento.updateMany)).toEqual({
      id: "s1",
      tenantId: T,
      status: "paga",
      contestacoes: { none: { tenantId: T, situacao: { in: ["aberta", "perdida"] } } }
    });
    expect(dataDe(prisma.sessaoPagamento.updateMany)).toMatchObject({
      status: "reembolso_pendente",
      motivoReembolso: "cancelada_pelo_estabelecimento"
    });
    // O integral da 0029 não ganha valor parcial nem muda a devolução do 1% (G1).
    expect(dataDe(prisma.sessaoPagamento.updateMany)).not.toHaveProperty("reembolsoValorCentavos");
    expect(dataDe(prisma.sessaoPagamento.updateMany)).not.toHaveProperty("reembolsoDevolveTarifa");
  });

  it.each(["reserva", "sessao"] as const)("count 0 em %s ⇒ false", async (lado) => {
    if (lado === "reserva") prisma.reserva.updateMany.mockResolvedValue(zero);
    else prisma.sessaoPagamento.updateMany.mockResolvedValue(zero);
    expect(await escritor.solicitarReembolsoDoPago(dados)).toBe(false);
  });
});

describe("reembolso — transições simples", () => {
  it("registrarReembolso: só reembolso_pendente", async () => {
    expect(await escritor.registrarReembolso(T, "s1", "re_1", AGORA)).toBe(1);
    expect(whereDe(prisma.sessaoPagamento.updateMany)).toEqual({ id: "s1", tenantId: T, status: "reembolso_pendente" });
    expect(dataDe(prisma.sessaoPagamento.updateMany)).toEqual({ reembolsoId: "re_1", proximaTentativaEm: AGORA });
  });

  it("adiarReembolso: incrementa a tentativa; zera o reembolsoId só quando pedido", async () => {
    await escritor.adiarReembolso(T, "s1", { proximaTentativaEm: AGORA, falha: "saldo", zerarReembolsoId: true });
    expect(whereDe(prisma.sessaoPagamento.updateMany)).toEqual({ id: "s1", tenantId: T, status: "reembolso_pendente" });
    expect(dataDe(prisma.sessaoPagamento.updateMany)).toEqual({
      reembolsoTentativas: { increment: 1 },
      proximaTentativaEm: AGORA,
      reembolsoFalha: "saldo",
      reembolsoId: null
    });
    await escritor.adiarReembolso(T, "s1", { proximaTentativaEm: AGORA, falha: null, zerarReembolsoId: false });
    expect(dataDe(prisma.sessaoPagamento.updateMany, 1)).not.toHaveProperty("reembolsoId");
  });

  it("concluirReembolso: reembolso_pendente ⇒ reembolsada", async () => {
    await escritor.concluirReembolso(T, "s1", { reembolsoId: "re_1", externo: false, agora: AGORA });
    expect(whereDe(prisma.sessaoPagamento.updateMany)).toEqual({ id: "s1", tenantId: T, status: "reembolso_pendente" });
    expect(dataDe(prisma.sessaoPagamento.updateMany)).toMatchObject({
      status: "reembolsada",
      reembolsoId: "re_1",
      reembolsoExterno: false,
      reembolsadaEm: AGORA
    });
  });

  it("falharReembolso: zera o reembolsoId (R3-8)", async () => {
    prisma.sessaoPagamento.updateMany.mockResolvedValue(zero);
    expect(await escritor.falharReembolso(T, "s1", "saldo")).toBe(0);
    expect(whereDe(prisma.sessaoPagamento.updateMany)).toEqual({ id: "s1", tenantId: T, status: "reembolso_pendente" });
    expect(dataDe(prisma.sessaoPagamento.updateMany)).toEqual({
      status: "reembolso_falhou",
      reembolsoFalha: "saldo",
      reembolsoId: null,
      proximaTentativaEm: null,
      reembolsoFalhouEm: expect.any(Date)
    });
  });

  it("reembolsoFalhouDepois: só de reembolsada NÃO externa, volta a pendente com chave nova", async () => {
    await escritor.reembolsoFalhouDepois(T, "s1", AGORA);
    expect(whereDe(prisma.sessaoPagamento.updateMany)).toEqual({
      id: "s1",
      tenantId: T,
      status: "reembolsada",
      reembolsoExterno: false
    });
    expect(dataDe(prisma.sessaoPagamento.updateMany)).toEqual({
      status: "reembolso_pendente",
      reembolsoId: null,
      reembolsadaEm: null,
      reembolsoTentativas: { increment: 1 },
      proximaTentativaEm: AGORA
    });
  });

  it("reembolsoExterno: exige reembolsoId null (sem reembolso nosso)", async () => {
    await escritor.reembolsoExterno(T, "s1", { reembolsoId: "re_x", agora: AGORA });
    expect(whereDe(prisma.sessaoPagamento.updateMany)).toEqual({
      id: "s1",
      tenantId: T,
      status: { in: ["paga", "reembolso_pendente", "reembolso_falhou"] },
      reembolsoId: null
    });
    expect(dataDe(prisma.sessaoPagamento.updateMany)).toMatchObject({ status: "reembolsada", reembolsoExterno: true });
    expect(dataDe(prisma.sessaoPagamento.updateMany)).not.toHaveProperty("reembolsoValorCentavos");
  });

  it("reembolsoExterno integral sobre um pedido parcial zera o valor parcial (0030, M7 da api)", async () => {
    await escritor.reembolsoExterno(T, "s1", { reembolsoId: null, agora: AGORA, integral: true });
    expect(dataDe(prisma.sessaoPagamento.updateMany)).toMatchObject({ reembolsoValorCentavos: null });
  });

  it("reembolsoManual: só de reembolso_falhou e NUNCA marca tarifaPlataformaPendente", async () => {
    await escritor.reembolsoManual(T, "s1", { userId: "u1", agora: AGORA });
    expect(whereDe(prisma.sessaoPagamento.updateMany)).toEqual({ id: "s1", tenantId: T, status: "reembolso_falhou" });
    const data = dataDe(prisma.sessaoPagamento.updateMany);
    expect(data).toEqual({
      status: "reembolsada",
      reembolsoExterno: true,
      reembolsoDeclaradoPor: "u1",
      reembolsoDeclaradoEm: AGORA,
      reembolsadaEm: AGORA
    });
    expect(data).not.toHaveProperty("tarifaPlataformaPendente");
    expect(prisma.sessaoPagamento.updateMany).toHaveBeenCalledTimes(1);
  });

  it("pedir/concluir devolução da tarifa", async () => {
    await escritor.pedirDevolucaoTarifa(T, "s1");
    expect(prisma.sessaoPagamento.updateMany).toHaveBeenLastCalledWith({
      // Só numa sessão reembolsada: o 1% nunca volta com o reembolso do cliente pendente. 0030: e nunca num
      // reembolso PARCIAL nem num pedido que não devolve a tarifa (o complemento devolveria a tarifa inteira).
      where: {
        id: "s1",
        tenantId: T,
        status: "reembolsada",
        tarifaPlataformaDevolvidaEm: null,
        reembolsoValorCentavos: null,
        reembolsoDevolveTarifa: true
      },
      data: { tarifaPlataformaPendente: true }
    });
    await escritor.concluirDevolucaoTarifa(T, "s1", AGORA);
    expect(prisma.sessaoPagamento.updateMany).toHaveBeenLastCalledWith({
      where: { id: "s1", tenantId: T, tarifaPlataformaPendente: true },
      data: { tarifaPlataformaPendente: false, tarifaPlataformaDevolvidaEm: AGORA }
    });
  });
});

describe("0030 — cancelamento pelo cliente", () => {
  const dados = {
    tenantId: T,
    reservaId: "r1",
    sessaoId: "s1",
    reembolsoValorCentavos: 10000,
    devolveTarifa: false,
    agora: AGORA
  };

  it("reserva confirmada ⇒ cancelada e sessão paga ⇒ reembolso_pendente PARCIAL, numa transação", async () => {
    expect(await escritor.cancelarPeloCliente(dados)).toBe(true);
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(whereDe(prisma.reserva.updateMany)).toEqual({ id: "r1", tenantId: T, status: "confirmada" });
    expect(dataDe(prisma.reserva.updateMany)).toEqual({ status: "cancelada", expiraEm: null });
    // Contestação que bloqueia o PARCIAL inclui a consulta (rodada 2 do guard).
    expect(whereDe(prisma.sessaoPagamento.updateMany)).toEqual({
      id: "s1",
      tenantId: T,
      status: "paga",
      contestacoes: { none: { tenantId: T, situacao: { in: ["consulta", "aberta", "perdida"] } } }
    });
    expect(dataDe(prisma.sessaoPagamento.updateMany)).toEqual({
      status: "reembolso_pendente",
      motivoReembolso: "cancelada_pelo_cliente",
      reembolsoValorCentavos: 10000,
      reembolsoDevolveTarifa: false,
      reembolsoSolicitadoEm: AGORA,
      proximaTentativaEm: null
    });
  });

  it.each(["reserva", "sessao"] as const)("count 0 em %s ⇒ false (nada gravado)", async (lado) => {
    if (lado === "reserva") prisma.reserva.updateMany.mockResolvedValue(zero);
    else prisma.sessaoPagamento.updateMany.mockResolvedValue(zero);
    expect(await escritor.cancelarPeloCliente(dados)).toBe(false);
  });

  it("cancelarPagoSemReembolso: só a reserva, condicional, com tenantId", async () => {
    expect(await escritor.cancelarPagoSemReembolso(T, "r1")).toBe(1);
    expect(whereDe(prisma.reserva.updateMany)).toEqual({ id: "r1", tenantId: T, status: { not: "cancelada" } });
    expect(prisma.sessaoPagamento.updateMany).not.toHaveBeenCalled();
  });

  it("os conjuntos de bloqueio: integral = aberta/perdida; parcial = + consulta", () => {
    expect([...CONTESTACAO_BLOQUEIA_INTEGRAL]).toEqual(["aberta", "perdida"]);
    expect([...CONTESTACAO_BLOQUEIA_PARCIAL]).toEqual(["consulta", "aberta", "perdida"]);
  });
});

describe("0030 — contestação", () => {
  const disputa = {
    stripeContaId: "acct_1",
    stripeDisputeId: "dp_1",
    situacao: "aberta" as const,
    statusStripe: "needs_response",
    motivo: "fraudulent",
    valorCentavos: 10561,
    prazoRespostaEm: AGORA,
    abertaEm: AGORA,
    encerradaEm: null
  };

  it("registrarContestacao cria com tenantId e sessão", async () => {
    expect(await escritor.registrarContestacao(T, "s1", disputa, AGORA)).toBe(true);
    expect(prisma.contestacaoPagamento.create).toHaveBeenCalledWith({
      data: { tenantId: T, sessaoId: "s1", ...disputa, verificadoEm: AGORA }
    });
    expect(prisma.contestacaoPagamento.updateMany).not.toHaveBeenCalled();
  });

  it("já existindo (P2002), atualiza SÓ a disputa daquele tenant e daquela sessão", async () => {
    prisma.contestacaoPagamento.create.mockRejectedValue(Object.assign(new Error("dup"), { code: "P2002" }));
    expect(await escritor.registrarContestacao(T, "s1", { ...disputa, situacao: "ganha" }, AGORA)).toBe(true);
    expect(whereDe(prisma.contestacaoPagamento.updateMany)).toEqual({
      stripeDisputeId: "dp_1",
      tenantId: T,
      sessaoId: "s1"
    });
    expect(dataDe(prisma.contestacaoPagamento.updateMany)).toMatchObject({ situacao: "ganha" });
    // Disputa de outro tenant/sessão com o mesmo id: o updateMany não casa ⇒ false, nada tocado.
    prisma.contestacaoPagamento.updateMany.mockResolvedValue(zero);
    expect(await escritor.registrarContestacao(T, "s1", disputa, AGORA)).toBe(false);
  });

  it("outro erro do create sobe", async () => {
    prisma.contestacaoPagamento.create.mockRejectedValue(new Error("banco fora"));
    await expect(escritor.registrarContestacao(T, "s1", disputa, AGORA)).rejects.toThrow("banco fora");
  });

  it("reabrirReembolso: só a falha 'contestada', sem contestação aberta/perdida restante", async () => {
    expect(await escritor.reabrirReembolso(T, "s1", AGORA)).toBe(1);
    expect(whereDe(prisma.sessaoPagamento.updateMany)).toEqual({
      id: "s1",
      tenantId: T,
      status: "reembolso_falhou",
      reembolsoFalha: "contestada",
      contestacoes: { none: { tenantId: T, situacao: { in: ["aberta", "perdida"] } } }
    });
    expect(dataDe(prisma.sessaoPagamento.updateMany)).toMatchObject({
      status: "reembolso_pendente",
      reembolsoFalha: null,
      reembolsoTentativas: { increment: 1 },
      proximaTentativaEm: AGORA
    });
  });

  it("encerrarFalhaPorContestacaoPerdida: só a falha 'contestada'", async () => {
    await escritor.encerrarFalhaPorContestacaoPerdida(T, "s1");
    expect(whereDe(prisma.sessaoPagamento.updateMany)).toEqual({
      id: "s1",
      tenantId: T,
      status: "reembolso_falhou",
      reembolsoFalha: "contestada"
    });
    expect(dataDe(prisma.sessaoPagamento.updateMany)).toEqual({ reembolsoFalha: "contestacao_perdida" });
  });

  it("carimbarContestacao com tenantId", async () => {
    await escritor.carimbarContestacao(T, "c1", AGORA);
    expect(prisma.contestacaoPagamento.updateMany).toHaveBeenCalledWith({
      where: { id: "c1", tenantId: T },
      data: { verificadoEm: AGORA }
    });
  });
});

describe("0030 — aviso de devolução e carimbos do histórico", () => {
  it("marcarDevolucaoAvisada: só reembolsada sem aviso; true só com count 1", async () => {
    expect(await escritor.marcarDevolucaoAvisada(T, "s1", AGORA)).toBe(true);
    expect(whereDe(prisma.sessaoPagamento.updateMany)).toEqual({
      id: "s1",
      tenantId: T,
      status: "reembolsada",
      devolucaoAvisadaEm: null
    });
    prisma.sessaoPagamento.updateMany.mockResolvedValue(zero);
    expect(await escritor.marcarDevolucaoAvisada(T, "s1", AGORA)).toBe(false);
  });

  it("encerrarSessao carimba encerradaEm; novaSessao grava o prazo da oferta", async () => {
    await escritor.encerrarSessao(T, "s1", { pagamentoId: "p1", reservaId: "r1", agora: AGORA });
    expect(dataDe(prisma.sessaoPagamento.updateMany)).toEqual({ status: "encerrada", encerradaEm: AGORA });
    prisma.sessaoPagamento.create.mockResolvedValue({ id: "s2" });
    await escritor.novaSessao({
      tenantId: T,
      pagamentoId: "p1",
      stripeContaId: "acct_1",
      meio: "cartao",
      taxaCentavos: 561,
      totalCentavos: 10561,
      tarifaPlataformaCentavos: 100,
      tabelaTarifas: "v",
      expiraEm: AGORA,
      prazoReembolsoHoras: 48
    });
    expect((prisma.sessaoPagamento.create.mock.calls[0]![0] as { data: Record<string, unknown> }).data).toMatchObject({
      prazoReembolsoHoras: 48
    });
  });
});

describe("carimbos", () => {
  it("reivindicarVerificacao: true só com count 1; cooldown no where", async () => {
    const limite = new Date(AGORA.getTime() - 10_000);
    expect(await escritor.reivindicarVerificacao(T, "p1", limite, AGORA)).toBe(true);
    expect(whereDe(prisma.pagamentoReserva.updateMany)).toEqual({
      id: "p1",
      tenantId: T,
      OR: [{ verificadoEm: null }, { verificadoEm: { lt: limite } }]
    });
    prisma.pagamentoReserva.updateMany.mockResolvedValue(zero);
    expect(await escritor.reivindicarVerificacao(T, "p1", limite, AGORA)).toBe(false);
  });

  it("carimbarSessao / carimbarPagamento com tenantId", async () => {
    await escritor.carimbarSessao(T, "s1", AGORA);
    expect(prisma.sessaoPagamento.updateMany).toHaveBeenCalledWith({
      where: { id: "s1", tenantId: T },
      data: { verificadoEm: AGORA }
    });
    await escritor.carimbarPagamento(T, "p1", AGORA);
    expect(prisma.pagamentoReserva.updateMany).toHaveBeenCalledWith({
      where: { id: "p1", tenantId: T },
      data: { verificadoEm: AGORA }
    });
  });
});

describe("toda escrita leva tenantId no where", () => {
  it("varre todas as chamadas feitas nesta bateria", async () => {
    await escritor.encerrarSessao(T, "s1", { pagamentoId: "p1", reservaId: "r1", agora: AGORA });
    await escritor.confirmarPago({
      tenantId: T,
      sessaoId: "s1",
      pagamentoId: "p1",
      reservaId: "r1",
      paymentIntentId: null,
      consumidor,
      agora: AGORA,
      tardio: false
    });
    await escritor.devolverSessao({
      tenantId: T,
      sessaoId: "s1",
      motivo: "sessao_encerrada",
      paymentIntentId: null,
      agora: AGORA,
      cancelarReserva: { reservaId: "r1" },
      encerrarPagamento: { pagamentoId: "p1", motivo: "reserva_cancelada" }
    });
    await escritor.cancelarPeloCliente({
      tenantId: T,
      reservaId: "r1",
      sessaoId: "s1",
      reembolsoValorCentavos: 1,
      devolveTarifa: false,
      agora: AGORA
    });
    await escritor.cancelarPagoSemReembolso(T, "r1");
    await escritor.reabrirReembolso(T, "s1", AGORA);
    await escritor.marcarDevolucaoAvisada(T, "s1", AGORA);
    const todas = [
      ...prisma.sessaoPagamento.updateMany.mock.calls,
      ...prisma.pagamentoReserva.updateMany.mock.calls,
      ...prisma.reserva.updateMany.mock.calls,
      ...prisma.sessaoPagamento.count.mock.calls,
      ...prisma.contestacaoPagamento.updateMany.mock.calls,
      // 0034: as leituras da trava da ocupação também.
      ...prisma.reservaServico.findMany.mock.calls,
      ...prisma.reservaServico.findFirst.mock.calls
    ];
    expect(todas.length).toBeGreaterThan(5);
    for (const [arg] of todas) {
      expect((arg as { where: { tenantId: string } }).where.tenantId).toBe(T);
    }
  });
});

describe("[0050] devolverCortesia", () => {
  const dados = { tenantId: T, reservaId: "r1", sessaoId: "s1", valorCentavos: 5000, agora: AGORA };

  it("um updateMany só: sessão paga da reserva cancelada, tudo com tenantId, sem contestação nenhuma e o teto no where", async () => {
    expect(await escritor.devolverCortesia(dados)).toBe(true);
    expect(prisma.sessaoPagamento.updateMany).toHaveBeenCalledTimes(1);
    expect(prisma.sessaoPagamento.updateMany).toHaveBeenCalledWith({
      where: {
        id: "s1",
        tenantId: T,
        status: "paga",
        reembolsoId: null,
        paymentIntentId: { not: null },
        totalCentavos: { gte: 5000 },
        pagamento: {
          tenantId: T,
          reservaId: "r1",
          status: "pago",
          sessaoPagaId: "s1",
          valorServicosCentavos: { gte: 5000 },
          reserva: { tenantId: T, status: "cancelada" }
        },
        contestacoes: { none: { tenantId: T } }
      },
      data: {
        status: "reembolso_pendente",
        motivoReembolso: "cortesia",
        reembolsoValorCentavos: 5000,
        reembolsoDevolveTarifa: false,
        reembolsoSolicitadoEm: AGORA,
        proximaTentativaEm: null
      }
    });
    // Não escreve a reserva (o `ocupacao.gate` não a classifica) nem o pagamento.
    expect(prisma.reserva.updateMany).not.toHaveBeenCalled();
    expect(prisma.pagamentoReserva.updateMany).not.toHaveBeenCalled();
  });

  it("count 0 (segundo clique, outra reserva, outro tenant, contestação) ⇒ false", async () => {
    prisma.sessaoPagamento.updateMany.mockResolvedValue(zero);
    expect(await escritor.devolverCortesia(dados)).toBe(false);
  });

  it("tenantId vazio ou valor inválido ⇒ lança antes do Prisma", async () => {
    await expect(escritor.devolverCortesia({ ...dados, tenantId: "" })).rejects.toThrow(/tenantId/);
    await expect(escritor.devolverCortesia({ ...dados, valorCentavos: 0 })).rejects.toThrow(/valor/);
    await expect(escritor.devolverCortesia({ ...dados, valorCentavos: 1.5 })).rejects.toThrow(/valor/);
    expect(prisma.sessaoPagamento.updateMany).not.toHaveBeenCalled();
  });
});

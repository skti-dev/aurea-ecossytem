import "reflect-metadata";
import { describe, it, expect, beforeEach, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";

const { stripeMock } = vi.hoisted(() => {
  process.env.STRIPE_SECRET_KEY = "sk_test_0030";
  return { stripeMock: { disputes: { retrieve: vi.fn() } } };
});
vi.mock("../../../../shared/infra/stripe/StripeClient", async (orig) => ({
  ...(await orig<typeof import("../../../../shared/infra/stripe/StripeClient")>()),
  obterStripe: () => stripeMock
}));

import { calcularPreviaCancelamento, lerContextoCancelamentoPago, previaParaContrato } from "./previaCancelamento";
import { situacaoDoResumo, valorDevolvido, resumirSessao } from "./montarPagamentoResumo";
import { montarHistoricoPagamento } from "./HistoricoPagamentoService";
import { whereDoFiltro } from "./ListarPagamentosService";
import {
  AtualizarContestacaoService,
  motivoDaContestacao,
  situacaoDaContestacao
} from "./AtualizarContestacaoService";
import type { EscritorPagamentoReserva } from "./EscritorPagamentoReserva";
import { ProcessarEventoPagamentoService } from "./ProcessarEventoPagamentoService";
import type { FinalizarPagamentoService } from "./FinalizarPagamentoService";
import { jobIdReembolso, jobIdLembrete } from "../notificacoes/FilaNotificacoes";
import { DEVOLVE_TARIFA_NO_CANCELAMENTO_DO_CLIENTE } from "./constantes";

/** Agendamento/0030 — as peças puras e os serviços pequenos do reembolso pelo prazo e da contestação. */

const HORA = 60 * 60 * 1000;
const INICIO = new Date("2026-10-10T12:00:00Z");
const T = "tenant-1";

describe("Q1 do gate", () => {
  it("o 1% NÃO volta no cancelamento pelo cliente", () => {
    expect(DEVOLVE_TARIFA_NO_CANCELAMENTO_DO_CLIENTE).toBe(false);
  });
});

describe("calcularPreviaCancelamento (H3–H5, D6)", () => {
  const base = {
    valorServicosCentavos: 10000,
    totalCentavos: 10561,
    primeiroInicio: INICIO,
    prazoHoras: 24,
    contestado: false
  };
  const limite = new Date(INICIO.getTime() - 24 * HORA);

  it("1 s antes do limite ⇒ volta o preço, a taxa fica", () => {
    expect(calcularPreviaCancelamento({ ...base, agora: new Date(limite.getTime() - 1000) })).toEqual({
      tipo: "com_devolucao",
      reembolsoCentavos: 10000,
      taxaRetidaCentavos: 561,
      prazoAte: limite
    });
  });

  it("NO limite (fronteira inclusiva) ⇒ ainda devolve", () => {
    expect(calcularPreviaCancelamento({ ...base, agora: limite }).tipo).toBe("com_devolucao");
  });

  it("1 s depois ⇒ fora do prazo, nada volta", () => {
    expect(calcularPreviaCancelamento({ ...base, agora: new Date(limite.getTime() + 1000) })).toEqual({
      tipo: "fora_do_prazo",
      reembolsoCentavos: 0,
      taxaRetidaCentavos: 0,
      prazoAte: limite
    });
  });

  it("prazo 0 = até o horário do atendimento", () => {
    expect(calcularPreviaCancelamento({ ...base, prazoHoras: 0, agora: INICIO }).tipo).toBe("com_devolucao");
    expect(
      calcularPreviaCancelamento({ ...base, prazoHoras: 0, agora: new Date(INICIO.getTime() + 1) }).tipo
    ).toBe("fora_do_prazo");
  });

  it("contestação ⇒ 'contestado', sem prazo e sem valor", () => {
    expect(calcularPreviaCancelamento({ ...base, contestado: true, agora: new Date(0) })).toEqual({
      tipo: "contestado",
      reembolsoCentavos: 0,
      taxaRetidaCentavos: 0,
      prazoAte: null
    });
  });

  it("o contrato sai em ISO no fuso do estabelecimento", () => {
    const previa = calcularPreviaCancelamento({ ...base, agora: new Date(0) });
    expect(previaParaContrato(previa, "America/Sao_Paulo").prazoAte).toBe("2026-10-09T09:00:00.000-03:00");
  });
});

describe("lerContextoCancelamentoPago — leituras por tenant", () => {
  function prismaFake(over: Record<string, unknown> = {}) {
    return {
      pagamentoReserva: { findFirst: vi.fn().mockResolvedValue({ valorServicosCentavos: 10000, sessaoPagaId: "s1" }) },
      sessaoPagamento: {
        findFirst: vi.fn().mockResolvedValue({ id: "s1", totalCentavos: 10561, prazoReembolsoHoras: null })
      },
      reservaServico: { findFirst: vi.fn().mockResolvedValue({ inicio: INICIO }) },
      contestacaoPagamento: { count: vi.fn().mockResolvedValue(0) },
      agendamentoConfig: { findUnique: vi.fn().mockResolvedValue({ prazoReembolsoHoras: 48 }) },
      ...over
    };
  }

  it("reserva não confirmada ⇒ null, sem ler nada", async () => {
    const p = prismaFake();
    expect(await lerContextoCancelamentoPago(p as unknown as PrismaClient, T, { id: "r1", status: "hold" }, INICIO)).toBeNull();
    expect(p.pagamentoReserva.findFirst).not.toHaveBeenCalled();
  });

  it("sessão sem carimbo usa o prazo da config (48 h); todos os saltos com tenantId", async () => {
    const p = prismaFake();
    const agora = new Date(INICIO.getTime() - 49 * HORA);
    const c = await lerContextoCancelamentoPago(p as unknown as PrismaClient, T, { id: "r1", status: "confirmada" }, agora);
    expect(c?.previa.tipo).toBe("com_devolucao");
    expect(p.pagamentoReserva.findFirst.mock.calls[0]![0].where).toEqual({ reservaId: "r1", tenantId: T, status: "pago" });
    expect(p.sessaoPagamento.findFirst.mock.calls[0]![0].where).toEqual({ id: "s1", tenantId: T, status: "paga" });
    expect(p.reservaServico.findFirst.mock.calls[0]![0].where).toEqual({ tenantId: T, reservaId: "r1" });
    expect(p.contestacaoPagamento.count.mock.calls[0]![0].where).toEqual({
      tenantId: T,
      sessaoId: "s1",
      situacao: { in: ["consulta", "aberta", "perdida"] }
    });
    expect(p.agendamentoConfig.findUnique.mock.calls[0]![0].where).toEqual({ tenantId: T });
  });

  it("o carimbo da sessão (H2) vence a config — mudar o prazo depois não muda o direito", async () => {
    const p = prismaFake({
      sessaoPagamento: { findFirst: vi.fn().mockResolvedValue({ id: "s1", totalCentavos: 10561, prazoReembolsoHoras: 2 }) }
    });
    const agora = new Date(INICIO.getTime() - 3 * HORA);
    const c = await lerContextoCancelamentoPago(p as unknown as PrismaClient, T, { id: "r1", status: "confirmada" }, agora);
    expect(c?.previa.tipo).toBe("com_devolucao");
    expect(p.agendamentoConfig.findUnique).not.toHaveBeenCalled();
  });
});

describe("situacaoDoResumo — tabela da 0030 (T10)", () => {
  const ctx = (o: Partial<{ parcial: boolean; reservaCancelada: boolean; contestado: boolean }>) => ({
    parcial: false,
    reservaCancelada: false,
    contestado: false,
    ...o
  });

  it.each([
    ["paga", ctx({}), "pago"],
    ["paga", ctx({ contestado: true }), "pago"], // reserva ATIVA contestada: o selo vem do campo
    ["paga", ctx({ reservaCancelada: true }), "sem_devolucao"],
    ["paga", ctx({ reservaCancelada: true, contestado: true }), "contestado"],
    ["reembolsada", ctx({ parcial: true }), "reembolsado_parcial"],
    ["reembolsada", ctx({}), "reembolsado"],
    ["reembolso_pendente", ctx({ parcial: true }), "reembolso_em_andamento"]
  ] as const)("%s %o ⇒ %s (as duas visões)", (status, c, esperado) => {
    expect(situacaoDoResumo(status, "cliente", c)).toBe(esperado);
    expect(situacaoDoResumo(status, "painel", c)).toBe(esperado);
  });

  it("falhou: 'em andamento' para o cliente, como está para o painel", () => {
    expect(situacaoDoResumo("reembolso_falhou", "cliente")).toBe("reembolso_em_andamento");
    expect(situacaoDoResumo("reembolso_falhou", "painel")).toBe("reembolso_falhou");
  });

  it("valor devolvido: o pedido parcial (ou o total) em andamento, falha e concluída; null fora disso", () => {
    expect(valorDevolvido("reembolso_pendente", 10000, 10561)).toBe(10000);
    expect(valorDevolvido("reembolso_falhou", null, 10561)).toBe(10561);
    expect(valorDevolvido("reembolsada", 10000, 10561)).toBe(10000);
    expect(valorDevolvido("paga", null, 10561)).toBeNull();
  });

  it("a contestação só sai na visão do PAINEL", () => {
    const sessao = { status: "paga" as const, meio: "cartao" as const, taxaCentavos: 561, totalCentavos: 10561, reembolsoValorCentavos: null };
    const dados = {
      valorServicosCentavos: 10000,
      reservaCancelada: false,
      contestacao: { situacao: "aberta" as const, prazoRespostaEm: null },
      tz: "America/Sao_Paulo"
    };
    expect(resumirSessao(sessao, { ...dados, visao: "cliente" })?.contestacao).toBeNull();
    expect(resumirSessao(sessao, { ...dados, visao: "painel" })?.contestacao).toEqual({
      situacao: "aberta",
      prazoRespostaEm: null
    });
  });
});

describe("whereDoFiltro — a lista de pagamentos", () => {
  it.each([
    ["pago", { status: "paga" }],
    ["devolvido", { status: "reembolsada", reembolsoValorCentavos: null }],
    ["parcial", { status: "reembolsada", reembolsoValorCentavos: { not: null } }],
    ["em_andamento", { status: { in: ["reembolso_pendente", "reembolso_falhou"] } }],
    ["contestado", { contestacoes: { some: { tenantId: T } } }],
    ["todos", {}]
  ] as const)("%s", (filtro, esperado) => {
    expect(whereDoFiltro(T, filtro)).toEqual(esperado);
  });
});

describe("montarHistoricoPagamento", () => {
  const t = (h: number) => new Date(Date.UTC(2026, 9, 5, h));
  const sessao = (o: Record<string, unknown> = {}) => ({
    meio: "cartao" as const,
    status: "reembolsada",
    totalCentavos: 10561,
    criadoEm: t(10),
    pagaEm: t(11),
    encerradaEm: null,
    motivoReembolso: "cancelada_pelo_cliente",
    reembolsoValorCentavos: 10000,
    reembolsoSolicitadoEm: t(13),
    reembolsadaEm: t(14),
    reembolsoDeclaradoEm: null,
    reembolsoFalhouEm: null,
    reembolsoFalha: null,
    ...o
  });

  it("intercala sessões e contestação em ordem cronológica, com o valor PARCIAL na devolução", () => {
    const h = montarHistoricoPagamento(
      [sessao(), sessao({ criadoEm: t(9), pagaEm: null, encerradaEm: t(9.5), status: "encerrada", reembolsoSolicitadoEm: null, reembolsadaEm: null })],
      [{ situacao: "ganha", motivo: "fraudulent", valorCentavos: 10561, abertaEm: t(12), encerradaEm: t(15) }],
      "America/Sao_Paulo"
    );
    expect(h.eventos.map((e) => e.tipo)).toEqual([
      "tentativa_criada",
      "tentativa_encerrada",
      "tentativa_criada",
      "pago",
      "contestacao_aberta",
      "devolucao_pedida",
      "devolvido",
      "contestacao_encerrada"
    ]);
    const devolvido = h.eventos.find((e) => e.tipo === "devolvido")!;
    expect(devolvido.valorCentavos).toBe(10000);
    expect(devolvido.motivoReembolso).toBe("cancelada_pelo_cliente");
    expect(h.eventos.at(-1)!.situacaoContestacao).toBe("ganha");
  });

  it("motivos fora da lista fechada viram null / 'outro' (nada livre do banco sai)", () => {
    const h = montarHistoricoPagamento(
      [sessao({ motivoReembolso: "<script>", status: "reembolso_falhou", reembolsadaEm: null, reembolsoFalhouEm: t(15), reembolsoFalha: "xpto" })],
      [{ situacao: "aberta", motivo: "algo_novo", valorCentavos: 1, abertaEm: t(16), encerradaEm: null }],
      "America/Sao_Paulo"
    );
    const pedido = h.eventos.find((e) => e.tipo === "devolucao_pedida")!;
    expect(pedido.motivoReembolso).toBeNull();
    expect(h.eventos.find((e) => e.tipo === "devolucao_falhou")!.motivoFalha).toBeNull();
    expect(h.eventos.find((e) => e.tipo === "contestacao_aberta")!.motivoContestacao).toBe("outro");
  });

  it("declaração manual aparece como 'devolucao_declarada'", () => {
    const h = montarHistoricoPagamento([sessao({ reembolsoDeclaradoEm: t(20) })], [], "America/Sao_Paulo");
    expect(h.eventos.map((e) => e.tipo)).toContain("devolucao_declarada");
    expect(h.eventos.map((e) => e.tipo)).not.toContain("devolvido");
  });
});

describe("jobId do e-mail de devolução (#136, B1 da api)", () => {
  /** A regra do BullMQ 6 (`classes/job.js`): id com `:` só passa com exatamente 3 partes. */
  const aceitoPeloBullMq = (id: string) => !id.includes(":") || id.split(":").length === 3;

  it("determinístico, sem ':' e aceito pela regra do BullMQ", () => {
    expect(jobIdReembolso("s1")).toBe("reembolso-s1");
    expect(jobIdReembolso("s1")).not.toContain(":");
    expect(aceitoPeloBullMq(jobIdReembolso("4c2e-uuid"))).toBe(true);
    // Contraprova: o formato que o plano tinha (`reembolso:<id>`) seria RECUSADO.
    expect(aceitoPeloBullMq("reembolso:s1")).toBe(false);
    expect(aceitoPeloBullMq(jobIdLembrete("r1", 0))).toBe(true);
  });
});

describe("situacaoDaContestacao / motivoDaContestacao (T6)", () => {
  it.each([
    ["warning_needs_response", "consulta"],
    ["warning_under_review", "consulta"],
    ["needs_response", "aberta"],
    ["under_review", "aberta"],
    ["won", "ganha"],
    ["lost", "perdida"],
    ["warning_closed", "encerrada"],
    ["prevented", "encerrada"]
  ])("%s ⇒ %s", (status, situacao) => {
    expect(situacaoDaContestacao(status)).toEqual({ situacao, conhecido: true });
  });

  it("status desconhecido ⇒ 'aberta' (fail-safe: bloqueia reembolso automático)", () => {
    expect(situacaoDaContestacao("algo_novo")).toEqual({ situacao: "aberta", conhecido: false });
  });

  it("motivo fora da lista fechada ⇒ 'outro'", () => {
    expect(motivoDaContestacao("fraudulent")).toBe("fraudulent");
    expect(motivoDaContestacao("<b>x</b>")).toBe("outro");
    expect(motivoDaContestacao(undefined)).toBe("outro");
  });
});

describe("AtualizarContestacaoService — relê com o acct_ da sessão e confere o PI", () => {
  const escritor = {
    registrarContestacao: vi.fn(),
    reabrirReembolso: vi.fn(),
    encerrarFalhaPorContestacaoPerdida: vi.fn()
  };
  const AGORA = new Date("2026-10-05T12:00:00Z");
  const servico = new AtualizarContestacaoService(escritor as unknown as EscritorPagamentoReserva, { agora: () => AGORA });
  const sessao = { id: "s1", stripeContaId: "acct_snap", paymentIntentId: "pi_1" };
  const disputa = (o: Record<string, unknown> = {}) => ({
    id: "dp_1",
    payment_intent: "pi_1",
    status: "needs_response",
    reason: "fraudulent",
    amount: 10561,
    created: 1_790_000_000,
    evidence_details: { due_by: 1_790_600_000 },
    ...o
  });

  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });

  it("grava os campos RELIDOS, com o acct_ da sessão", async () => {
    stripeMock.disputes.retrieve.mockResolvedValue(disputa());
    expect(await servico.execute({ tenantId: T, sessao, disputaId: "dp_1", timeoutMs: 4000 })).toBe("registrada");
    expect(stripeMock.disputes.retrieve).toHaveBeenCalledWith(
      "dp_1",
      {},
      { stripeAccount: "acct_snap", timeout: 4000, maxNetworkRetries: 0 }
    );
    expect(escritor.registrarContestacao).toHaveBeenCalledWith(
      T,
      "s1",
      {
        stripeContaId: "acct_snap",
        stripeDisputeId: "dp_1",
        situacao: "aberta",
        statusStripe: "needs_response",
        motivo: "fraudulent",
        valorCentavos: 10561,
        prazoRespostaEm: new Date(1_790_600_000 * 1000),
        abertaEm: new Date(1_790_000_000 * 1000),
        encerradaEm: null
      },
      AGORA
    );
    expect(escritor.reabrirReembolso).not.toHaveBeenCalled();
  });

  it("disputa de OUTRO PaymentIntent (ou id trocado) ⇒ ignorada, nada gravado", async () => {
    stripeMock.disputes.retrieve.mockResolvedValue(disputa({ payment_intent: "pi_outro" }));
    expect(await servico.execute({ tenantId: T, sessao, disputaId: "dp_1", timeoutMs: 4000 })).toBe("ignorada");
    stripeMock.disputes.retrieve.mockResolvedValue(disputa({ id: "dp_2" }));
    expect(await servico.execute({ tenantId: T, sessao, disputaId: "dp_1", timeoutMs: 4000 })).toBe("ignorada");
    expect(escritor.registrarContestacao).not.toHaveBeenCalled();
  });

  it("ganha ⇒ reabre a devolução travada; perdida ⇒ tira das pendências", async () => {
    stripeMock.disputes.retrieve.mockResolvedValue(disputa({ status: "won" }));
    await servico.execute({ tenantId: T, sessao, disputaId: "dp_1", timeoutMs: 4000 });
    expect(escritor.reabrirReembolso).toHaveBeenCalledWith(T, "s1", AGORA);
    stripeMock.disputes.retrieve.mockResolvedValue(disputa({ status: "lost" }));
    await servico.execute({ tenantId: T, sessao, disputaId: "dp_1", timeoutMs: 4000 });
    expect(escritor.encerrarFalhaPorContestacaoPerdida).toHaveBeenCalledWith(T, "s1");
  });

  it("sessão sem PaymentIntent ⇒ ignorada sem chamar o Stripe", async () => {
    expect(
      await servico.execute({ tenantId: T, sessao: { ...sessao, paymentIntentId: null }, disputaId: "dp_1", timeoutMs: 1 })
    ).toBe("ignorada");
    expect(stripeMock.disputes.retrieve).not.toHaveBeenCalled();
  });
});

describe("ProcessarEventoPagamentoService — charge.dispute.* (busca no banco ANTES do Stripe)", () => {
  const prisma = { sessaoPagamento: { findFirst: vi.fn() } };
  const contestacoes = { execute: vi.fn() };
  const processador = new ProcessarEventoPagamentoService(
    prisma as unknown as PrismaClient,
    {} as EscritorPagamentoReserva,
    {} as FinalizarPagamentoService,
    { agora: () => new Date() },
    contestacoes as never
  );
  const entrada = (o: Record<string, unknown> = {}) => ({
    tenantId: T,
    stripeContaId: "acct_1",
    tipo: "charge.dispute.created" as const,
    objetoId: "dp_1",
    paymentIntentDoCorpo: "pi_1",
    timeoutMs: 4000,
    ...o
  });

  beforeEach(() => vi.clearAllMocks());

  it("sessão não é nossa (venda do lojista por fora) ⇒ sem_pagamento, zero chamadas", async () => {
    prisma.sessaoPagamento.findFirst.mockResolvedValue(null);
    expect(await processador.processar(entrada())).toBe("sem_pagamento");
    expect(prisma.sessaoPagamento.findFirst).toHaveBeenCalledWith({
      where: { tenantId: T, stripeContaId: "acct_1", paymentIntentId: "pi_1" },
      select: { id: true, stripeContaId: true, paymentIntentId: true }
    });
    expect(contestacoes.execute).not.toHaveBeenCalled();
  });

  it("sem PI no corpo ⇒ ignorado, sem banco", async () => {
    expect(await processador.processar(entrada({ paymentIntentDoCorpo: null }))).toBe("ignorado");
    expect(prisma.sessaoPagamento.findFirst).not.toHaveBeenCalled();
  });

  it("achou ⇒ relê pela sessão e devolve contestacao_registrada", async () => {
    prisma.sessaoPagamento.findFirst.mockResolvedValue({ id: "s1", stripeContaId: "acct_1", paymentIntentId: "pi_1" });
    contestacoes.execute.mockResolvedValue("registrada");
    expect(await processador.processar(entrada({ tipo: "charge.dispute.closed" }))).toBe("contestacao_registrada");
    expect(contestacoes.execute).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: T, disputaId: "dp_1", sessao: expect.objectContaining({ id: "s1" }) })
    );
  });
});

import "reflect-metadata";
import { describe, it, expect, beforeEach, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { HoldStoreMemoria } from "../../../../shared/infra/contadores/HoldStoreMemoria";
import type { EscritorPagamentoReserva } from "./EscritorPagamentoReserva";
import type { FinalizarPagamentoService } from "./FinalizarPagamentoService";
import type { OfertaPagamentoService } from "./OfertaPagamentoService";
import { hashDoSegredo } from "./IniciarPagamentoService";
import { SituacaoPagamentoService } from "./SituacaoPagamentoService";

/** A situação do pagamento (agendamento/0029, plan T9; tasks A12 — a parte de serviço). */

const T = "tenant-1";
const AGORA = new Date("2026-09-25T12:00:00Z");
const SEGREDO = "segredo-do-hold";
const INICIO = new Date("2026-09-26T13:00:00Z");
const CHAVE_HOLD = `hold:${T}:prof1:${INICIO.getTime()}`;
const OFERTA = {
  modo: "opcional",
  valorServicosCentavos: 10000,
  opcoes: [{ meio: "cartao", taxaCentavos: 561, totalCentavos: 10561 }]
};

let pagamento: Record<string, unknown> | null;
let reserva: Record<string, unknown>;
let sessoes: Record<string, unknown>[];

const prisma = {
  pagamentoReserva: { findFirst: vi.fn() },
  reserva: { findFirst: vi.fn() },
  sessaoPagamento: { findFirst: vi.fn(), findMany: vi.fn() }
};
const escritor = { reivindicarVerificacao: vi.fn() };
const finalizar = { execute: vi.fn() };
const ofertas = { execute: vi.fn() };
let holds: HoldStoreMemoria;
let servico: SituacaoPagamentoService;

const sessao = (extra: Record<string, unknown>) => ({
  id: "s1",
  status: "aberta",
  meio: "cartao",
  totalCentavos: 10561,
  checkoutSessionId: "cs_1",
  pixInstrucoesUrl: null,
  motivoReembolso: null,
  ...extra
});

const exec = (segredoHold = SEGREDO) => servico.execute({ tenantId: T, reservaId: "r1", segredoHold });

beforeEach(async () => {
  vi.clearAllMocks();
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  pagamento = {
    id: "p1",
    tenantId: T,
    reservaId: "r1",
    status: "em_andamento",
    motivoEncerramento: null,
    segredoHash: hashDoSegredo(SEGREDO),
    sessaoPagaId: null
  };
  reserva = {
    id: "r1",
    status: "hold",
    token: "tok-da-reserva",
    itens: [{ profissionalId: "prof1", inicio: INICIO, valorCentavos: 10000 }]
  };
  sessoes = [];

  prisma.pagamentoReserva.findFirst.mockImplementation(async () => (pagamento ? { ...pagamento } : null));
  prisma.reserva.findFirst.mockImplementation(async () => ({ ...reserva }));
  prisma.sessaoPagamento.findMany.mockImplementation(async () => sessoes.map((s) => ({ ...s })));
  prisma.sessaoPagamento.findFirst.mockImplementation(
    async () => sessoes.find((s) => ["criando", "aberta", "processando"].includes(s.status as string)) ?? null
  );
  escritor.reivindicarVerificacao.mockResolvedValue(true);
  finalizar.execute.mockResolvedValue("nada");
  ofertas.execute.mockResolvedValue({ oferta: OFERTA, modoConfigurado: "opcional", stripeContaId: "acct_1" });

  holds = new HoldStoreMemoria();
  await holds.tentarSegurar(CHAVE_HOLD, SEGREDO, 60_000);
  servico = new SituacaoPagamentoService(
    prisma as unknown as PrismaClient,
    escritor as unknown as EscritorPagamentoReserva,
    finalizar as unknown as FinalizarPagamentoService,
    ofertas as unknown as OfertaPagamentoService,
    holds,
    { agora: () => AGORA }
  );
});

describe("prova de posse", () => {
  it("segredo errado e pagamento inexistente ⇒ o MESMO 404", async () => {
    const errado = await exec("outro").catch((e: unknown) => e);
    pagamento = null;
    const inexistente = await exec().catch((e: unknown) => e);
    for (const e of [errado, inexistente]) {
      expect(e).toMatchObject({ statusCode: 404, code: "RESERVA_NOT_FOUND", message: "Reserva não encontrada." });
    }
    expect(escritor.reivindicarVerificacao).not.toHaveBeenCalled();
    expect(finalizar.execute).not.toHaveBeenCalled();
  });

  it("pagamento lido por { reservaId, tenantId }", async () => {
    await exec();
    expect(prisma.pagamentoReserva.findFirst).toHaveBeenCalledWith({ where: { reservaId: "r1", tenantId: T } });
  });
});

describe("releitura (em andamento)", () => {
  it("reivindica com cooldown de 10 s e finaliza a sessão viva (situacao, 3 s)", async () => {
    sessoes = [sessao({})];
    await exec();
    expect(escritor.reivindicarVerificacao).toHaveBeenCalledWith(T, "p1", new Date(AGORA.getTime() - 10_000), AGORA);
    expect(finalizar.execute).toHaveBeenCalledWith({ tenantId: T, sessaoId: "s1", origem: "situacao", timeoutMs: 3000 });
  });

  it("cooldown perdido ⇒ sem releitura", async () => {
    sessoes = [sessao({})];
    escritor.reivindicarVerificacao.mockResolvedValue(false);
    await exec();
    expect(finalizar.execute).not.toHaveBeenCalled();
  });

  it("sessão `criando` (sem checkoutSessionId) ⇒ sem releitura", async () => {
    sessoes = [sessao({ status: "criando", checkoutSessionId: null })];
    await exec();
    expect(finalizar.execute).not.toHaveBeenCalled();
  });

  it("Stripe fora ⇒ fail-open, responde o banco", async () => {
    sessoes = [sessao({})];
    finalizar.execute.mockRejectedValue(new Error("timeout"));
    expect((await exec()).situacao).toBe("aguardando_pagamento");
  });

  it("pagamento fora de em_andamento ⇒ não reivindica", async () => {
    pagamento!.status = "encerrado";
    await exec();
    expect(escritor.reivindicarVerificacao).not.toHaveBeenCalled();
  });

  it("a releitura que confirma aparece na mesma resposta (relê o banco depois)", async () => {
    sessoes = [sessao({})];
    finalizar.execute.mockImplementation(async () => {
      pagamento = { ...pagamento, status: "pago", sessaoPagaId: "s1" };
      reserva = { ...reserva, status: "confirmada" };
      sessoes = [sessao({ status: "paga" })];
      return "pagamento_confirmado";
    });
    const r = await exec();
    expect(r).toMatchObject({ situacao: "confirmada", token: "tok-da-reserva" });
  });
});

describe("estados", () => {
  it("confirmada (paga) ⇒ token, meio/total da sessão paga, modo null, e libera as travas", async () => {
    pagamento!.status = "pago";
    pagamento!.sessaoPagaId = "s2";
    reserva.status = "confirmada";
    sessoes = [sessao({ id: "s3", status: "encerrada", meio: "pix", totalCentavos: 1 }), sessao({ id: "s2", status: "paga" })];
    expect(await exec()).toEqual({ situacao: "confirmada", modo: null, meio: "cartao", totalCentavos: 10561, token: "tok-da-reserva" });
    expect(await holds.dono(CHAVE_HOLD)).toBeNull();
  });

  it("0036 (D4): confirmada com o Redis caindo no `liberar` ⇒ ainda responde confirmada com o token", async () => {
    pagamento!.status = "pago";
    pagamento!.sessaoPagaId = "s2";
    reserva.status = "confirmada";
    sessoes = [sessao({ id: "s2", status: "paga" })];
    const aviso = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(holds, "liberar").mockRejectedValue(new Error("Connection is closed."));
    expect(await exec()).toMatchObject({ situacao: "confirmada", token: "tok-da-reserva" });
    expect(aviso.mock.calls.flat().join(" ")).toContain("travas do hold não liberadas");
    aviso.mockRestore();
  });

  it("confirmada no local ⇒ token, meio/total null", async () => {
    pagamento!.status = "encerrado";
    pagamento!.motivoEncerramento = "no_local";
    reserva.status = "confirmada";
    sessoes = [sessao({ status: "encerrada" })];
    expect(await exec()).toEqual({ situacao: "confirmada", modo: null, meio: null, totalCentavos: null, token: "tok-da-reserva" });
  });

  it.each(["horario_indisponivel", "valor_divergente", "sessao_encerrada", "estabelecimento_suspenso"])(
    "devolvido (%s) ⇒ `devolvido`, sem token",
    async (motivo) => {
      pagamento!.status = "encerrado";
      reserva.status = "cancelada";
      sessoes = [sessao({ status: "reembolso_pendente", motivoReembolso: motivo })];
      const r = await exec();
      expect(r).toEqual({ situacao: "devolvido", modo: null, meio: "cartao", totalCentavos: 10561 });
      expect(r).not.toHaveProperty("token");
    }
  );

  it("cancelada pelo estabelecimento (com reembolso) ⇒ `cancelada`", async () => {
    pagamento!.status = "encerrado";
    reserva.status = "cancelada";
    sessoes = [sessao({ status: "reembolsada", motivoReembolso: "cancelada_pelo_estabelecimento" })];
    expect((await exec()).situacao).toBe("cancelada");
  });

  it("reserva cancelada sem sessão ⇒ `cancelada` com meio/total null", async () => {
    pagamento!.status = "encerrado";
    reserva.status = "cancelada";
    expect(await exec()).toEqual({ situacao: "cancelada", modo: null, meio: null, totalCentavos: null });
  });

  it("encerrado (expirou) ⇒ nao_concluido", async () => {
    pagamento!.status = "encerrado";
    pagamento!.motivoEncerramento = "expirado";
    sessoes = [sessao({ status: "encerrada" })];
    expect(await exec()).toEqual({ situacao: "nao_concluido", modo: null, meio: "cartao", totalCentavos: 10561 });
  });

  it("processando ⇒ aguardando_pix com pixInstrucoesUrl, sem oferta", async () => {
    sessoes = [sessao({ status: "processando", meio: "pix", totalCentavos: 10222, pixInstrucoesUrl: "https://payments.stripe.com/x" })];
    expect(await exec()).toEqual({
      situacao: "aguardando_pix",
      modo: null,
      meio: "pix",
      totalCentavos: 10222,
      pixInstrucoesUrl: "https://payments.stripe.com/x"
    });
    expect(ofertas.execute).not.toHaveBeenCalled();
  });

  it("processando sem URL ⇒ sem a chave pixInstrucoesUrl", async () => {
    sessoes = [sessao({ status: "processando", meio: "pix" })];
    expect(await exec()).not.toHaveProperty("pixInstrucoesUrl");
  });

  it("aberta (o caso do cancel_url) ⇒ aguardando_pagamento com modo e oferta RECALCULADA", async () => {
    sessoes = [sessao({})];
    expect(await exec()).toEqual({
      situacao: "aguardando_pagamento",
      modo: "opcional",
      meio: "cartao",
      totalCentavos: 10561,
      oferta: OFERTA
    });
    expect(ofertas.execute).toHaveBeenCalledWith({ tenantId: T, itens: reserva.itens });
  });

  it("sem sessão ⇒ meio/total null; oferta nula passa; modo desligado ⇒ null", async () => {
    ofertas.execute.mockResolvedValue({ oferta: null, modoConfigurado: "desligado", stripeContaId: null });
    const r = await exec();
    expect(r).toEqual({ situacao: "aguardando_pagamento", modo: null, meio: null, totalCentavos: null, oferta: null });
    expect(r).not.toHaveProperty("token");
  });

  it("obrigatório com oferta nula ⇒ modo obrigatorio, oferta null (a tela oferece o no-local)", async () => {
    ofertas.execute.mockResolvedValue({ oferta: null, modoConfigurado: "obrigatorio", stripeContaId: null });
    expect(await exec()).toMatchObject({ modo: "obrigatorio", oferta: null });
  });

  it("nunca solta id do Stripe", async () => {
    sessoes = [sessao({ status: "processando", pixInstrucoesUrl: "https://payments.stripe.com/x" })];
    const json = JSON.stringify(await exec());
    expect(json).not.toMatch(/cs_|pi_|acct_|re_/);
  });

  it("todas as leituras com tenantId", async () => {
    sessoes = [sessao({})];
    await exec();
    for (const fn of [prisma.pagamentoReserva.findFirst, prisma.reserva.findFirst, prisma.sessaoPagamento.findMany, prisma.sessaoPagamento.findFirst]) {
      for (const [arg] of fn.mock.calls) expect((arg as { where: { tenantId: string } }).where.tenantId).toBe(T);
    }
  });
});

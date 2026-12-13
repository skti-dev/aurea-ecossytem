import "reflect-metadata";
import { describe, it, expect, beforeEach, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";

const { stripeMock, posConfirmacaoMock, montarMock } = vi.hoisted(() => {
  process.env.STRIPE_SECRET_KEY = "sk_test_x";
  return {
    stripeMock: { checkout: { sessions: { expire: vi.fn() } } },
    posConfirmacaoMock: vi.fn(),
    montarMock: vi.fn()
  };
});

vi.mock("../../../../shared/infra/stripe/StripeClient", async (orig) => ({
  ...(await orig<typeof import("../../../../shared/infra/stripe/StripeClient")>()),
  obterStripe: () => stripeMock
}));
vi.mock("../reservas/confirmarReservaDoHold", () => ({ posConfirmacao: posConfirmacaoMock }));
vi.mock("../reservas/montarReservaPublica", () => ({ montarReservaPublica: montarMock }));

import { HoldStoreMemoria } from "../../../../shared/infra/contadores/HoldStoreMemoria";
import type { ObterConfigService } from "../config/ObterConfigService";
import type { AgendarNotificacaoService } from "../notificacoes/AgendarNotificacaoService";
import type { EscritorPagamentoReserva } from "./EscritorPagamentoReserva";
import type { FinalizarPagamentoService } from "./FinalizarPagamentoService";
import type { OfertaPagamentoService } from "./OfertaPagamentoService";
import { hashDoSegredo } from "./IniciarPagamentoService";
import { PagarNoLocalService } from "./PagarNoLocalService";
import { OcupacaoEmDisputa, OcupacaoIndisponivel } from "../reservas/ocupacao";

/** "Pagar no local" depois de tentar pagar (agendamento/0029, plan T6; tasks A13 — a parte de serviço). */

const T = "tenant-1";
const AGORA = new Date("2026-09-25T12:00:00Z");
const SEGREDO = "segredo-do-hold";
const INICIO = new Date("2026-09-26T13:00:00Z");
const CHAVE_HOLD = `hold:${T}:prof1:${INICIO.getTime()}`;
const OFERTA = { modo: "opcional", valorServicosCentavos: 10000, opcoes: [{ meio: "cartao", taxaCentavos: 561, totalCentavos: 10561 }] };

let reserva: Record<string, unknown> | null;
let pagamento: Record<string, unknown> | null;
let viva: Record<string, unknown> | null;

const prisma = {
  reserva: { findFirst: vi.fn() },
  pagamentoReserva: { findFirst: vi.fn() },
  sessaoPagamento: { findFirst: vi.fn() }
};
const escritor = { encerrarSessao: vi.fn(), confirmarNoLocal: vi.fn() };
const finalizar = { nucleo: vi.fn() };
const ofertas = { execute: vi.fn() };
const obterConfig = { execute: vi.fn() };
const notificacoes = { aoConfirmar: vi.fn() };
let holds: HoldStoreMemoria;
let servico: PagarNoLocalService;

const exec = (segredoHold = SEGREDO) => servico.execute({ tenantId: T, reservaId: "r1", segredoHold });
const RESPOSTA = { token: "tok", reserva: { token: "tok" } };

beforeEach(async () => {
  vi.clearAllMocks();
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  reserva = { id: "r1", status: "hold", token: "tok", itens: [{ profissionalId: "prof1", inicio: INICIO, valorCentavos: 10000 }] };
  pagamento = {
    id: "p1",
    tenantId: T,
    reservaId: "r1",
    status: "em_andamento",
    segredoHash: hashDoSegredo(SEGREDO),
    consumidorNome: "Ana",
    consumidorTelefone: "11999990000",
    consumidorEmail: "ana@ex.com",
    consumidorId: null
  };
  viva = null;

  prisma.reserva.findFirst.mockImplementation(async () => (reserva ? { ...reserva } : null));
  prisma.pagamentoReserva.findFirst.mockImplementation(async () => (pagamento ? { ...pagamento } : null));
  prisma.sessaoPagamento.findFirst.mockImplementation(async () => (viva ? { ...viva } : null));
  escritor.encerrarSessao.mockResolvedValue(true);
  escritor.confirmarNoLocal.mockResolvedValue(true);
  finalizar.nucleo.mockResolvedValue("pagamento_encerrado");
  ofertas.execute.mockResolvedValue({ oferta: OFERTA, modoConfigurado: "opcional", stripeContaId: "acct_1" });
  obterConfig.execute.mockResolvedValue({ timezone: "America/Sao_Paulo" });
  posConfirmacaoMock.mockResolvedValue(RESPOSTA);
  montarMock.mockResolvedValue({ token: "tok-ja" });
  stripeMock.checkout.sessions.expire.mockResolvedValue({});

  holds = new HoldStoreMemoria();
  servico = new PagarNoLocalService(
    prisma as unknown as PrismaClient,
    escritor as unknown as EscritorPagamentoReserva,
    finalizar as unknown as FinalizarPagamentoService,
    ofertas as unknown as OfertaPagamentoService,
    obterConfig as unknown as ObterConfigService,
    notificacoes as unknown as AgendarNotificacaoService,
    holds,
    { agora: () => AGORA }
  );
});

const nenhumaEscrita = () => {
  expect(escritor.encerrarSessao).not.toHaveBeenCalled();
  expect(escritor.confirmarNoLocal).not.toHaveBeenCalled();
  expect(stripeMock.checkout.sessions.expire).not.toHaveBeenCalled();
  expect(posConfirmacaoMock).not.toHaveBeenCalled();
};

describe("guardas", () => {
  it("reserva inexistente ⇒ 404", async () => {
    reserva = null;
    await expect(exec()).rejects.toMatchObject({ statusCode: 404, code: "RESERVA_NOT_FOUND" });
  });

  it("leituras por { id|reservaId, tenantId }", async () => {
    await exec();
    expect(prisma.reserva.findFirst.mock.calls[0]![0]).toEqual({ where: { id: "r1", tenantId: T }, include: { itens: true } });
    expect(prisma.pagamentoReserva.findFirst).toHaveBeenCalledWith({ where: { reservaId: "r1", tenantId: T } });
  });

  it("sem pagamento, com a posse provada pelo Redis ⇒ 409 PAGAMENTO_INEXISTENTE", async () => {
    pagamento = null;
    await holds.tentarSegurar(CHAVE_HOLD, SEGREDO, 60_000);
    await expect(exec()).rejects.toMatchObject({ statusCode: 409, code: "PAGAMENTO_INEXISTENTE" });
    nenhumaEscrita();
  });

  it("sem pagamento e SEM prova de posse ⇒ o mesmo 404 (não revela se há pagamento)", async () => {
    pagamento = null;
    await expect(exec()).rejects.toMatchObject({ statusCode: 404, code: "RESERVA_NOT_FOUND" });
    nenhumaEscrita();
  });

  it("segredo errado (nem hash nem Redis) ⇒ 404", async () => {
    await expect(exec("outro")).rejects.toMatchObject({ statusCode: 404, code: "RESERVA_NOT_FOUND" });
    nenhumaEscrita();
  });

  it("dono pelas travas do Redis (hash não bate) ⇒ passa", async () => {
    pagamento!.segredoHash = hashDoSegredo("antigo");
    await holds.tentarSegurar(CHAVE_HOLD, SEGREDO, 60_000);
    expect(await exec()).toBe(RESPOSTA);
  });

  it("já confirmada (pago) ⇒ responde a reserva como está, sem efeitos", async () => {
    reserva!.status = "confirmada";
    pagamento!.status = "pago";
    expect(await exec()).toEqual({ token: "tok-ja", reserva: { token: "tok-ja" } });
    nenhumaEscrita();
    expect(ofertas.execute).not.toHaveBeenCalled();
  });

  it("reserva fora de hold ⇒ 409 HOLD_EXPIRADO", async () => {
    reserva!.status = "cancelada";
    await expect(exec()).rejects.toMatchObject({ code: "HOLD_EXPIRADO" });
    nenhumaEscrita();
  });

  it("pagamento encerrado com reserva hold ⇒ 409 HOLD_EXPIRADO", async () => {
    pagamento!.status = "encerrado";
    await expect(exec()).rejects.toMatchObject({ code: "HOLD_EXPIRADO" });
  });

  it("obrigatório com oferta ⇒ 409 PAGAMENTO_OBRIGATORIO, antes de qualquer escrita", async () => {
    ofertas.execute.mockResolvedValue({ oferta: { ...OFERTA, modo: "obrigatorio" }, modoConfigurado: "obrigatorio", stripeContaId: "acct_1" });
    viva = { id: "s1", status: "aberta", checkoutSessionId: "cs_1", stripeContaId: "acct_1" };
    await expect(exec()).rejects.toMatchObject({ statusCode: 409, code: "PAGAMENTO_OBRIGATORIO" });
    nenhumaEscrita();
    expect(ofertas.execute).toHaveBeenCalledWith({ tenantId: T, itens: reserva!.itens });
  });

  it("obrigatório com oferta NULA (estado do servidor) ⇒ confirma", async () => {
    ofertas.execute.mockResolvedValue({ oferta: null, modoConfigurado: "obrigatorio", stripeContaId: null });
    expect(await exec()).toBe(RESPOSTA);
    expect(escritor.confirmarNoLocal).toHaveBeenCalled();
  });

  it("trava do pagamento ocupada ⇒ 409 PAGAMENTO_EM_ANDAMENTO", async () => {
    await holds.tentarSegurar("pagamento:p1", "outro", 60_000);
    await expect(exec()).rejects.toMatchObject({ code: "PAGAMENTO_EM_ANDAMENTO" });
    nenhumaEscrita();
  });
});

describe("com a trava", () => {
  it("sem sessão viva ⇒ confirmarNoLocal com os dados GRAVADOS e posConfirmacao", async () => {
    expect(await exec()).toBe(RESPOSTA);
    expect(escritor.confirmarNoLocal).toHaveBeenCalledWith({
      tenantId: T,
      pagamentoId: "p1",
      reservaId: "r1",
      consumidor: { nome: "Ana", telefone: "11999990000", email: "ana@ex.com" },
      agora: AGORA
    });
    expect(posConfirmacaoMock).toHaveBeenCalledWith(
      { prisma, obterConfig, holds, notificacoes },
      { tenantId: T, reservaId: "r1", segredoHold: SEGREDO, consumidor: undefined }
    );
    expect(await holds.dono("pagamento:p1")).toBeNull();
  });

  it("com a sessão do consumidor, lembra os dados", async () => {
    pagamento!.consumidorId = "c1";
    await exec();
    expect(posConfirmacaoMock.mock.calls[0]![1]).toMatchObject({
      consumidor: { id: "c1", nome: "Ana", telefone: "11999990000" }
    });
  });

  it("procura a sessão viva mais recente, por pagamento e tenantId", async () => {
    await exec();
    expect(prisma.sessaoPagamento.findFirst).toHaveBeenCalledWith({
      where: { pagamentoId: "p1", tenantId: T, status: { in: ["criando", "aberta", "processando"] } },
      orderBy: { criadoEm: "desc" }
    });
  });

  it("aberta ⇒ expire (snapshot, 4 s) e encerra SEM liberar a reserva, depois confirma", async () => {
    viva = { id: "s1", status: "aberta", checkoutSessionId: "cs_1", stripeContaId: "acct_snap" };
    expect(await exec()).toBe(RESPOSTA);
    expect(stripeMock.checkout.sessions.expire).toHaveBeenCalledWith(
      "cs_1",
      {},
      { stripeAccount: "acct_snap", timeout: 4000, maxNetworkRetries: 0 }
    );
    expect(escritor.encerrarSessao).toHaveBeenCalledWith(T, "s1");
    expect(escritor.confirmarNoLocal).toHaveBeenCalled();
  });

  it("processando (Pix com QR) ⇒ 409 PAGAMENTO_EM_PROCESSAMENTO, sem confirmar", async () => {
    viva = { id: "s1", status: "processando", checkoutSessionId: "cs_1", stripeContaId: "acct_1" };
    await expect(exec()).rejects.toMatchObject({ statusCode: 409, code: "PAGAMENTO_EM_PROCESSAMENTO" });
    nenhumaEscrita();
  });

  it("criando (o 503 do create) ⇒ encerra e conclui no local", async () => {
    viva = { id: "s1", status: "criando", checkoutSessionId: null, stripeContaId: "acct_1" };
    expect(await exec()).toBe(RESPOSTA);
    expect(escritor.encerrarSessao).toHaveBeenCalledWith(T, "s1");
    expect(stripeMock.checkout.sessions.expire).not.toHaveBeenCalled();
    expect(escritor.confirmarNoLocal).toHaveBeenCalled();
  });

  it("expire com erro de rede ⇒ 503, sem confirmar", async () => {
    viva = { id: "s1", status: "aberta", checkoutSessionId: "cs_1", stripeContaId: "acct_1" };
    stripeMock.checkout.sessions.expire.mockRejectedValue(new Error("timeout"));
    await expect(exec()).rejects.toMatchObject({ statusCode: 503, code: "PAGAMENTO_INDISPONIVEL" });
    expect(escritor.confirmarNoLocal).not.toHaveBeenCalled();
    expect(escritor.encerrarSessao).not.toHaveBeenCalled();
  });

  describe("expire recusado (já concluída) ⇒ núcleo do Finalizar", () => {
    beforeEach(() => {
      viva = { id: "s1", status: "aberta", checkoutSessionId: "cs_1", stripeContaId: "acct_1" };
      stripeMock.checkout.sessions.expire.mockRejectedValue(Object.assign(new Error("x"), { rawType: "invalid_request_error" }));
    });

    it("paga ⇒ responde a reserva paga, sem confirmar no local nem notificar de novo", async () => {
      finalizar.nucleo.mockResolvedValue("pagamento_confirmado");
      expect(await exec()).toEqual({ token: "tok-ja", reserva: { token: "tok-ja" } });
      expect(finalizar.nucleo).toHaveBeenCalledWith({ tenantId: T, sessaoId: "s1", origem: "inline", timeoutMs: 4000 });
      expect(escritor.confirmarNoLocal).not.toHaveBeenCalled();
      expect(posConfirmacaoMock).not.toHaveBeenCalled();
    });

    it("pendente ⇒ 409 PAGAMENTO_EM_PROCESSAMENTO", async () => {
      finalizar.nucleo.mockResolvedValue("pagamento_pendente");
      await expect(exec()).rejects.toMatchObject({ code: "PAGAMENTO_EM_PROCESSAMENTO" });
      expect(escritor.confirmarNoLocal).not.toHaveBeenCalled();
    });

    it("encerrada ⇒ segue e confirma no local", async () => {
      finalizar.nucleo.mockImplementation(async () => {
        viva = viva ? { ...viva, status: "encerrada" } : viva; // o núcleo encerrou a sessão
        return "pagamento_encerrado";
      });
      expect(await exec()).toBe(RESPOSTA);
      expect(escritor.confirmarNoLocal).toHaveBeenCalled();
    });

    it("sem desfecho claro e a sessão AINDA viva ⇒ 503, sem confirmar no local por cima dela", async () => {
      finalizar.nucleo.mockResolvedValue("nada");
      await expect(exec()).rejects.toMatchObject({ code: "PAGAMENTO_INDISPONIVEL" });
      expect(escritor.confirmarNoLocal).not.toHaveBeenCalled();
    });
  });

  it("confirmarNoLocal false (prazo venceu) ⇒ 409 HOLD_EXPIRADO, sem posConfirmacao", async () => {
    escritor.confirmarNoLocal.mockResolvedValue(false);
    await expect(exec()).rejects.toMatchObject({ code: "HOLD_EXPIRADO" });
    expect(posConfirmacaoMock).not.toHaveBeenCalled();
    expect(await holds.dono("pagamento:p1")).toBeNull();
  });

  it("[0034] horário sobreposto na releitura ⇒ 409 HOLD_EXPIRADO, sem posConfirmacao, trava solta", async () => {
    escritor.confirmarNoLocal.mockRejectedValue(new OcupacaoIndisponivel());
    await expect(exec()).rejects.toMatchObject({ statusCode: 409, code: "HOLD_EXPIRADO" });
    expect(posConfirmacaoMock).not.toHaveBeenCalled();
    expect(await holds.dono("pagamento:p1")).toBeNull();
  });

  it("[0034] trava da ocupação em disputa ⇒ 409 RESERVA_EM_ALTERACAO (o horário segue dele), trava solta", async () => {
    escritor.confirmarNoLocal.mockRejectedValue(new OcupacaoEmDisputa());
    await expect(exec()).rejects.toMatchObject({
      statusCode: 409,
      code: "RESERVA_EM_ALTERACAO",
      message: "Seu horário continua reservado. Tente de novo em instantes."
    });
    expect(posConfirmacaoMock).not.toHaveBeenCalled();
    expect(await holds.dono("pagamento:p1")).toBeNull();
  });
});

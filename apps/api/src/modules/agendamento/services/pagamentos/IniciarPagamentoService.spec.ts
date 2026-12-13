import "reflect-metadata";
import { describe, it, expect, beforeEach, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { calcularTaxaPagamentoOnline } from "@aurea/contracts";

const { stripeMock } = vi.hoisted(() => {
  process.env.STRIPE_SECRET_KEY = "sk_test_x";
  return {
    stripeMock: {
      checkout: { sessions: { create: vi.fn(), expire: vi.fn() } },
      paymentIntents: { cancel: vi.fn() }
    }
  };
});

vi.mock("../../../../shared/infra/stripe/StripeClient", async (orig) => ({
  ...(await orig<typeof import("../../../../shared/infra/stripe/StripeClient")>()),
  obterStripe: () => stripeMock
}));

import { env } from "../../../../env";
import { HoldStoreMemoria } from "../../../../shared/infra/contadores/HoldStoreMemoria";
import { RedisIndisponivel } from "../../../../shared/infra/redis/conexaoRedis";
import type { RelerContaStripeService } from "../../../../core/recebimentos/services/RelerContaStripeService";
import type { EscritorPagamentoReserva } from "./EscritorPagamentoReserva";
import type { FinalizarPagamentoService } from "./FinalizarPagamentoService";
import type { OfertaPagamentoService } from "./OfertaPagamentoService";
import { IniciarPagamentoService, hashConfere, hashDoSegredo } from "./IniciarPagamentoService";
import { instalarOcupacaoFake } from "../reservas/transacaoOcupacaoFake";

/** Iniciar o pagamento (agendamento/0029, plan T5; tasks A10). Prisma e Stripe falsos. */

const T = "tenant-1";
const AGORA = new Date("2026-09-25T12:00:00Z");
const MIN = 60_000;
const SEGREDO = "segredo-do-hold";
const INICIO = new Date("2026-09-26T13:00:00Z");
const CHAVE_HOLD = `hold:${T}:prof1:${INICIO.getTime()}`;
const CHAVE_IP = `pagamentoip:${T}:iphash`;
const CHAVE_TENANT = `pagamentotenant:${T}`;
const EXPIRES_AT = Math.floor(AGORA.getTime() / 1000) + 31 * 60;
const PRAZO_RESERVA = new Date(EXPIRES_AT * 1000 + 12 * MIN);
const URL_OK = "https://checkout.stripe.com/c/pay/cs_1";

const dados = { nome: "Ana", telefone: "11999990000", email: "ana@ex.com" };
const cartao = calcularTaxaPagamentoOnline(10000, "cartao");
const pix = calcularTaxaPagamentoOnline(10000, "pix");

let reserva: Record<string, unknown> | null;
let pagamentoDb: Record<string, unknown> | null;
let anterior: Record<string, unknown> | null;
let statusRelido: string;
let proximaSessao: number;

// 0034: o prolongar é numa transação, sob a trava da ocupação (concedida e livre por padrão).
const prisma = instalarOcupacaoFake({
  reserva: { findFirst: vi.fn(), updateMany: vi.fn() },
  pagamentoReserva: { findFirst: vi.fn() },
  sessaoPagamento: { findFirst: vi.fn() },
  servico: { findMany: vi.fn() },
  reservaServico: { findFirst: vi.fn() },
  $queryRaw: vi.fn()
});
const escritor = {
  abrirPagamento: vi.fn(),
  atualizarDados: vi.fn(),
  novaSessao: vi.fn(),
  registrarSessao: vi.fn(),
  encerrarSessao: vi.fn(),
  encurtarPrazoDoHold: vi.fn()
};
const ofertas = { execute: vi.fn() };
const finalizar = { nucleo: vi.fn() };
const relerConta = { execute: vi.fn() };
let holds: HoldStoreMemoria;
let servico: IniciarPagamentoService;

function pagamentoBase(extra: Record<string, unknown> = {}) {
  return {
    id: "p1",
    tenantId: T,
    reservaId: "r1",
    status: "em_andamento",
    valorServicosCentavos: 10000,
    segredoHash: hashDoSegredo(SEGREDO),
    consumidorNome: dados.nome,
    consumidorTelefone: dados.telefone,
    consumidorEmail: dados.email,
    consumidorId: null,
    prazoMaximo: new Date(AGORA.getTime() + 75 * MIN),
    sessoesCriadas: 0,
    ...extra
  };
}

const entrada = (extra: Record<string, unknown> = {}) => ({
  tenantId: T,
  tenantSlug: "barbearia-do-ze",
  reservaId: "r1",
  segredoHold: SEGREDO,
  meio: "cartao" as const,
  dados,
  ipHash: "iphash",
  ...extra
});

async function contador(chave: string): Promise<number> {
  // Lê o contador sem mexer: incrementa 0.
  return holds.incrementarPorIp(chave, 60 * MIN, 0);
}

beforeEach(async () => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  env.APP_AGENDAR_URL = "https://agendar.aurea.app/";

  reserva = {
    id: "r1",
    status: "hold",
    expiraEm: new Date(AGORA.getTime() + 10 * MIN),
    itens: [
      {
        profissionalId: "prof1",
        servicoId: "sv1",
        inicio: INICIO,
        fim: new Date(INICIO.getTime() + 30 * MIN),
        valorCentavos: 10000,
        ordem: 0
      }
    ]
  };
  pagamentoDb = null;
  anterior = null;
  statusRelido = "encerrada";
  proximaSessao = 1;

  prisma.reserva.findFirst.mockImplementation(async () => (reserva ? { ...reserva } : null));
  prisma.reserva.updateMany.mockResolvedValue({ count: 1 });
  prisma.reservaServico.findFirst.mockResolvedValue(null);
  prisma.$queryRaw.mockResolvedValue([{ ok: true }]);
  prisma.pagamentoReserva.findFirst.mockImplementation(async () => (pagamentoDb ? { ...pagamentoDb } : null));
  prisma.sessaoPagamento.findFirst.mockImplementation(async (args: { select?: unknown }) =>
    args.select ? { status: statusRelido } : anterior ? { ...anterior } : null
  );
  prisma.servico.findMany.mockResolvedValue([{ id: "sv1", nome: "Corte" }]);

  escritor.abrirPagamento.mockImplementation(async (d: Record<string, unknown>) => {
    pagamentoDb = pagamentoBase({ prazoMaximo: d.prazoMaximo, segredoHash: d.segredoHash });
    return { ...pagamentoDb };
  });
  escritor.atualizarDados.mockResolvedValue(1);
  escritor.novaSessao.mockImplementation(async (d: Record<string, unknown>) => ({
    id: `s${proximaSessao++}`,
    status: "criando",
    ...d
  }));
  escritor.registrarSessao.mockResolvedValue(1);
  escritor.encerrarSessao.mockResolvedValue(true);
  escritor.encurtarPrazoDoHold.mockResolvedValue(1);

  ofertas.execute.mockResolvedValue({
    oferta: {
      modo: "opcional",
      valorServicosCentavos: 10000,
      opcoes: [
        { meio: "cartao", taxaCentavos: cartao.taxaCentavos, totalCentavos: cartao.totalCentavos },
        { meio: "pix", taxaCentavos: pix.taxaCentavos, totalCentavos: pix.totalCentavos }
      ]
    },
    modoConfigurado: "opcional",
    stripeContaId: "acct_1"
  });
  finalizar.nucleo.mockResolvedValue("pagamento_encerrado");
  relerConta.execute.mockResolvedValue("sem_acesso_confirmado");

  stripeMock.checkout.sessions.create.mockResolvedValue({ id: "cs_1", url: URL_OK });
  stripeMock.checkout.sessions.expire.mockResolvedValue({});

  holds = new HoldStoreMemoria();
  await holds.tentarSegurar(CHAVE_HOLD, SEGREDO, 10 * MIN);

  servico = new IniciarPagamentoService(
    prisma as unknown as PrismaClient,
    escritor as unknown as EscritorPagamentoReserva,
    holds,
    { agora: () => AGORA },
    ofertas as unknown as OfertaPagamentoService,
    finalizar as unknown as FinalizarPagamentoService,
    relerConta as unknown as RelerContaStripeService
  );
});

const createArgs = (i = 0) =>
  stripeMock.checkout.sessions.create.mock.calls[i] as [Record<string, unknown>, Record<string, unknown>];

describe("hash do segredo", () => {
  it("confere só o segredo certo", () => {
    const h = hashDoSegredo(SEGREDO);
    expect(hashConfere(SEGREDO, h)).toBe(true);
    expect(hashConfere("outro", h)).toBe(false);
    expect(hashConfere(SEGREDO, "abc")).toBe(false);
  });
});

describe("parâmetros do checkout.sessions.create (T5.11)", () => {
  beforeEach(async () => {
    expect(await servico.execute(entrada())).toEqual({ url: URL_OK });
  });

  it("mode", () => expect(createArgs()[0].mode).toBe("payment"));
  it("locale", () => expect(createArgs()[0].locale).toBe("pt-BR"));
  it("expires_at igual ao gravado na sessão", () => {
    expect(createArgs()[0].expires_at).toBe(EXPIRES_AT);
    expect(escritor.novaSessao.mock.calls[0]![0].expiraEm).toEqual(new Date(EXPIRES_AT * 1000));
  });
  it("adaptive_pricing desligado", () => expect(createArgs()[0].adaptive_pricing).toEqual({ enabled: false }));
  it("payment_method_types com o meio único", () => expect(createArgs()[0].payment_method_types).toEqual(["card"]));
  it("cartão sem parcelamento", () =>
    expect(createArgs()[0].payment_method_options).toEqual({ card: { installments: { enabled: false } } }));
  it("2 line_items: preço (nome do serviço) e taxa", () =>
    expect(createArgs()[0].line_items).toEqual([
      { quantity: 1, price_data: { currency: "brl", unit_amount: 10000, product_data: { name: "Corte" } } },
      {
        quantity: 1,
        price_data: { currency: "brl", unit_amount: cartao.taxaCentavos, product_data: { name: "Taxa de pagamento online" } }
      }
    ]));
  it("application_fee_amount = 1% do preço; receipt_email", () =>
    expect(createArgs()[0].payment_intent_data).toEqual({
      application_fee_amount: cartao.tarifaPlataformaCentavos,
      receipt_email: "ana@ex.com"
    }));
  it("customer_email", () => expect(createArgs()[0].customer_email).toBe("ana@ex.com"));
  it("client_reference_id e metadata", () => {
    expect(createArgs()[0].client_reference_id).toBe("r1");
    expect(createArgs()[0].metadata).toEqual({ reservaId: "r1", tenantId: T });
  });
  it("success/cancel URL com APP_AGENDAR_URL (sem barra dupla) + slug do banco + reservaId", () => {
    expect(createArgs()[0].success_url).toBe("https://agendar.aurea.app/barbearia-do-ze/pagamento/r1?retorno=concluido");
    expect(createArgs()[0].cancel_url).toBe("https://agendar.aurea.app/barbearia-do-ze/pagamento/r1?retorno=cancelado");
  });
  it("nenhum parâmetro além dos do plano", () =>
    expect(Object.keys(createArgs()[0]).sort()).toEqual(
      [
        "adaptive_pricing",
        "cancel_url",
        "client_reference_id",
        "customer_email",
        "expires_at",
        "line_items",
        "locale",
        "metadata",
        "mode",
        "payment_intent_data",
        "payment_method_options",
        "payment_method_types",
        "success_url"
      ].sort()
    ));
  it("options: stripeAccount do snapshot, chave aurea-sessao:<id>, 8 s, sem retentativa", () =>
    expect(createArgs()[1]).toEqual({
      stripeAccount: "acct_1",
      idempotencyKey: "aurea-sessao:s1",
      timeout: 8000,
      maxNetworkRetries: 0
    }));
  it("a sessão nasce com os valores da oferta e o snapshot do acct_", () =>
    expect(escritor.novaSessao).toHaveBeenCalledWith({
      tenantId: T,
      pagamentoId: "p1",
      stripeContaId: "acct_1",
      meio: "cartao",
      taxaCentavos: cartao.taxaCentavos,
      totalCentavos: cartao.totalCentavos,
      tarifaPlataformaCentavos: cartao.tarifaPlataformaCentavos,
      tabelaTarifas: "stripe-br-2026-09",
      expiraEm: new Date(EXPIRES_AT * 1000),
      // 0030 (H2): o prazo da oferta (este fake de oferta não traz `devolucao`).
      prazoReembolsoHoras: null
    }));
  it("registra a sessão com o id e a URL", () =>
    expect(escritor.registrarSessao).toHaveBeenCalledWith(T, "s1", "cs_1", URL_OK));
  it("prolonga a reserva até expires_at + 12 min, condicional no prazo", () =>
    expect(prisma.reserva.updateMany).toHaveBeenCalledWith({
      where: { id: "r1", tenantId: T, status: "hold", expiraEm: { gt: AGORA } },
      data: { expiraEm: PRAZO_RESERVA }
    }));
  it("abre o pagamento com o hash, prazo de 75 min e sem sessão do consumidor", () =>
    expect(escritor.abrirPagamento).toHaveBeenCalledWith({
      tenantId: T,
      reservaId: "r1",
      valorServicosCentavos: 10000,
      segredoHash: hashDoSegredo(SEGREDO),
      consumidor: dados,
      consumidorId: null,
      prazoMaximo: new Date(AGORA.getTime() + 75 * MIN)
    }));
  it("conta 1 no disjuntor e 1 horário no teto por IP; a trava do pagamento é liberada", async () => {
    expect(await contador(CHAVE_TENANT)).toBe(1);
    expect(await contador(CHAVE_IP)).toBe(1);
    expect(await holds.dono("pagamento:p1")).toBeNull();
  });
});

describe("Pix", () => {
  it("payment_method_types pix e expires_after_seconds 600", async () => {
    await servico.execute(entrada({ meio: "pix" }));
    expect(createArgs()[0].payment_method_types).toEqual(["pix"]);
    expect(createArgs()[0].payment_method_options).toEqual({ pix: { expires_after_seconds: 600 } });
    expect(createArgs()[0].payment_intent_data).toMatchObject({ application_fee_amount: pix.tarifaPlataformaCentavos });
  });
});

describe("entrada e reserva", () => {
  it("reserva inexistente (por id, tenantId, hold) ⇒ 404", async () => {
    reserva = null;
    await expect(servico.execute(entrada())).rejects.toMatchObject({ statusCode: 404, code: "RESERVA_NOT_FOUND" });
    expect(prisma.reserva.findFirst).toHaveBeenCalledWith({
      where: { id: "r1", tenantId: T, status: "hold" },
      include: { itens: true }
    });
  });

  it("hold vencido ⇒ 409 HOLD_EXPIRADO", async () => {
    reserva!.expiraEm = new Date(AGORA.getTime() - 1);
    await expect(servico.execute(entrada())).rejects.toMatchObject({ statusCode: 409, code: "HOLD_EXPIRADO" });
  });

  it("segredo errado, sem pagamento ⇒ 409 HOLD_EXPIRADO, sem oferta", async () => {
    await expect(servico.execute(entrada({ segredoHold: "outro" }))).rejects.toMatchObject({ code: "HOLD_EXPIRADO" });
    expect(ofertas.execute).not.toHaveBeenCalled();
  });

  it("oferta nula ⇒ 409 PAGAMENTO_INDISPONIVEL", async () => {
    ofertas.execute.mockResolvedValue({ oferta: null, modoConfigurado: "obrigatorio", stripeContaId: null });
    await expect(servico.execute(entrada())).rejects.toMatchObject({ statusCode: 409, code: "PAGAMENTO_INDISPONIVEL" });
    expect(escritor.abrirPagamento).not.toHaveBeenCalled();
  });

  it("oferta recalculada com os itens da reserva", async () => {
    await servico.execute(entrada());
    expect(ofertas.execute).toHaveBeenCalledWith({ tenantId: T, itens: reserva!.itens });
  });

  it("meio fora da oferta ⇒ 409 MEIO_INDISPONIVEL", async () => {
    ofertas.execute.mockResolvedValue({
      oferta: { modo: "opcional", valorServicosCentavos: 10000, opcoes: [{ meio: "cartao", taxaCentavos: 1, totalCentavos: 2 }] },
      modoConfigurado: "opcional",
      stripeContaId: "acct_1"
    });
    await expect(servico.execute(entrada({ meio: "pix" }))).rejects.toMatchObject({ code: "MEIO_INDISPONIVEL" });
  });

  it("sem dados na 1ª ida ⇒ 400", async () => {
    await expect(servico.execute(entrada({ dados: undefined }))).rejects.toMatchObject({
      statusCode: 400,
      code: "VALIDATION_ERROR"
    });
    expect(escritor.abrirPagamento).not.toHaveBeenCalled();
  });

  it("com a sessão do consumidor, o e-mail PROVADO vence o do corpo", async () => {
    await servico.execute(entrada({ sessao: { consumidorId: "c1", email: "provado@ex.com" } }));
    expect(escritor.abrirPagamento).toHaveBeenCalledWith(
      expect.objectContaining({
        consumidor: { ...dados, email: "provado@ex.com" },
        consumidorId: "c1"
      })
    );
  });

  it("P2002 (clique duplo) ⇒ relê e segue com o pagamento do outro", async () => {
    escritor.abrirPagamento.mockImplementation(async () => {
      pagamentoDb = pagamentoBase({ id: "p-outro" });
      throw Object.assign(new Error("dup"), { code: "P2002" });
    });
    expect(await servico.execute(entrada())).toEqual({ url: URL_OK });
    expect(escritor.novaSessao).toHaveBeenCalledWith(expect.objectContaining({ pagamentoId: "p-outro" }));
  });

  it("outro erro do abrirPagamento propaga", async () => {
    escritor.abrirPagamento.mockRejectedValue(new Error("banco"));
    await expect(servico.execute(entrada())).rejects.toThrow("banco");
  });

  it("pagamento existente + dados ⇒ atualizarDados", async () => {
    pagamentoDb = pagamentoBase();
    await servico.execute(entrada());
    expect(escritor.atualizarDados).toHaveBeenCalledWith(T, "p1", dados);
    expect(escritor.abrirPagamento).not.toHaveBeenCalled();
  });

  it("pagamento pago ⇒ 409 PAGAMENTO_JA_CONFIRMADO; encerrado ⇒ 409 PAGAMENTO_ENCERRADO", async () => {
    pagamentoDb = pagamentoBase({ status: "pago" });
    await expect(servico.execute(entrada({ dados: undefined }))).rejects.toMatchObject({ code: "PAGAMENTO_JA_CONFIRMADO" });
    pagamentoDb = pagamentoBase({ status: "encerrado" });
    await expect(servico.execute(entrada({ dados: undefined }))).rejects.toMatchObject({ code: "PAGAMENTO_ENCERRADO" });
  });

  it("trava do pagamento ocupada ⇒ 409 PAGAMENTO_EM_ANDAMENTO, sem Stripe", async () => {
    pagamentoDb = pagamentoBase();
    await holds.tentarSegurar("pagamento:p1", "outro", 60_000);
    await expect(servico.execute(entrada())).rejects.toMatchObject({ code: "PAGAMENTO_EM_ANDAMENTO" });
    expect(stripeMock.checkout.sessions.create).not.toHaveBeenCalled();
  });
});

describe("prova de dono pelo hash (Redis perdeu as travas)", () => {
  beforeEach(async () => {
    await holds.liberar(CHAVE_HOLD, SEGREDO);
    pagamentoDb = pagamentoBase();
  });

  it("aceita pelo hash e re-trava com NX", async () => {
    expect(await servico.execute(entrada())).toEqual({ url: URL_OK });
    expect(await holds.dono(CHAVE_HOLD)).toBe(SEGREDO);
  });

  it("outro pegou o horário ⇒ NX negado ⇒ 409 HOLD_EXPIRADO, contadores devolvidos, sem sessão", async () => {
    await holds.tentarSegurar(CHAVE_HOLD, "outro-cliente", 60_000);
    await expect(servico.execute(entrada())).rejects.toMatchObject({ code: "HOLD_EXPIRADO" });
    expect(escritor.novaSessao).not.toHaveBeenCalled();
    expect(await contador(CHAVE_IP)).toBe(0);
    expect(await contador(CHAVE_TENANT)).toBe(0);
    expect(await holds.dono(CHAVE_HOLD)).toBe("outro-cliente");
  });

  it("hash errado e sem travas ⇒ 409 HOLD_EXPIRADO", async () => {
    await expect(servico.execute(entrada({ segredoHold: "outro" }))).rejects.toMatchObject({ code: "HOLD_EXPIRADO" });
  });
});

describe("sessão viva anterior", () => {
  beforeEach(() => {
    pagamentoDb = pagamentoBase();
  });

  it("aberta, mesmo meio, valendo ⇒ mesma URL, sem gastar teto nem disjuntor", async () => {
    anterior = {
      id: "s-ant",
      status: "aberta",
      meio: "cartao",
      checkoutSessionId: "cs_ant",
      checkoutUrl: "https://checkout.stripe.com/c/pay/cs_ant",
      stripeContaId: "acct_1",
      expiraEm: new Date(AGORA.getTime() + 20 * MIN)
    };
    expect(await servico.execute(entrada())).toEqual({ url: "https://checkout.stripe.com/c/pay/cs_ant" });
    expect(escritor.novaSessao).not.toHaveBeenCalled();
    expect(stripeMock.checkout.sessions.create).not.toHaveBeenCalled();
    expect(stripeMock.checkout.sessions.expire).not.toHaveBeenCalled();
    expect(await contador(CHAVE_IP)).toBe(0);
    expect(await contador(CHAVE_TENANT)).toBe(0);
  });

  it("procura a mais recente viva, por pagamento e tenantId", async () => {
    await servico.execute(entrada());
    expect(prisma.sessaoPagamento.findFirst).toHaveBeenCalledWith({
      where: { pagamentoId: "p1", tenantId: T, status: { in: ["criando", "aberta", "processando"] } },
      orderBy: { criadoEm: "desc" }
    });
  });

  describe("troca de meio (aberta, outro meio)", () => {
    beforeEach(() => {
      anterior = {
        id: "s-ant",
        status: "aberta",
        meio: "pix",
        checkoutSessionId: "cs_ant",
        checkoutUrl: "https://checkout.stripe.com/c/pay/cs_ant",
        stripeContaId: "acct_antigo",
        expiraEm: new Date(AGORA.getTime() + 20 * MIN)
      };
    });

    it("expire ok ⇒ encerra SEM liberar a reserva e cria a nova", async () => {
      expect(await servico.execute(entrada())).toEqual({ url: URL_OK });
      expect(stripeMock.checkout.sessions.expire).toHaveBeenCalledWith(
        "cs_ant",
        {},
        { stripeAccount: "acct_antigo", timeout: 4000, maxNetworkRetries: 0 }
      );
      expect(escritor.encerrarSessao).toHaveBeenCalledWith(T, "s-ant");
      expect(escritor.novaSessao).toHaveBeenCalledTimes(1);
      expect(finalizar.nucleo).not.toHaveBeenCalled();
    });

    it("mesmo meio perto de vencer (< 2 min) também expira e recria", async () => {
      anterior!.meio = "cartao";
      anterior!.expiraEm = new Date(AGORA.getTime() + MIN);
      await servico.execute(entrada());
      expect(stripeMock.checkout.sessions.expire).toHaveBeenCalled();
      expect(escritor.novaSessao).toHaveBeenCalledTimes(1);
    });

    it("expire invalid_request (já concluída) ⇒ NÚCLEO do Finalizar (inline); encerrada ⇒ segue", async () => {
      stripeMock.checkout.sessions.expire.mockRejectedValue(
        Object.assign(new Error("concluída"), { rawType: "invalid_request_error" })
      );
      expect(await servico.execute(entrada())).toEqual({ url: URL_OK });
      expect(finalizar.nucleo).toHaveBeenCalledWith({ tenantId: T, sessaoId: "s-ant", origem: "inline", timeoutMs: 4000 });
      expect(escritor.novaSessao).toHaveBeenCalledTimes(1);
    });

    it("expire invalid ⇒ núcleo confirmou ⇒ 409 PAGAMENTO_JA_CONFIRMADO, sem sessão nova", async () => {
      stripeMock.checkout.sessions.expire.mockRejectedValue(Object.assign(new Error("x"), { rawType: "invalid_request_error" }));
      finalizar.nucleo.mockResolvedValue("pagamento_confirmado");
      await expect(servico.execute(entrada())).rejects.toMatchObject({ code: "PAGAMENTO_JA_CONFIRMADO" });
      expect(escritor.novaSessao).not.toHaveBeenCalled();
    });

    it("expire invalid ⇒ núcleo pendente ⇒ 409 PAGAMENTO_EM_PROCESSAMENTO", async () => {
      stripeMock.checkout.sessions.expire.mockRejectedValue(Object.assign(new Error("x"), { rawType: "invalid_request_error" }));
      finalizar.nucleo.mockResolvedValue("pagamento_pendente");
      await expect(servico.execute(entrada())).rejects.toMatchObject({ code: "PAGAMENTO_EM_PROCESSAMENTO" });
    });

    it("expire invalid ⇒ núcleo sem desfecho e sessão ainda viva ⇒ 503, sem sessão nova", async () => {
      stripeMock.checkout.sessions.expire.mockRejectedValue(Object.assign(new Error("x"), { rawType: "invalid_request_error" }));
      finalizar.nucleo.mockResolvedValue("nada");
      statusRelido = "aberta";
      await expect(servico.execute(entrada())).rejects.toMatchObject({ statusCode: 503, code: "PAGAMENTO_INDISPONIVEL" });
      expect(escritor.novaSessao).not.toHaveBeenCalled();
    });

    it("expire com outro erro ⇒ 503 e NADA novo é criado (nem contado)", async () => {
      stripeMock.checkout.sessions.expire.mockRejectedValue(new Error("timeout"));
      await expect(servico.execute(entrada())).rejects.toMatchObject({ statusCode: 503, code: "PAGAMENTO_INDISPONIVEL" });
      expect(escritor.novaSessao).not.toHaveBeenCalled();
      expect(escritor.encerrarSessao).not.toHaveBeenCalled();
      expect(await contador(CHAVE_IP)).toBe(0);
    });
  });

  it("processando (Pix com QR) ⇒ 409 PAGAMENTO_EM_PROCESSAMENTO com os minutos, sem expire nem cancel", async () => {
    anterior = {
      id: "s-ant",
      status: "processando",
      meio: "pix",
      checkoutSessionId: "cs_ant",
      stripeContaId: "acct_1",
      pixExpiraEm: new Date(AGORA.getTime() + 4 * MIN + 10_000),
      expiraEm: new Date(AGORA.getTime() + 20 * MIN)
    };
    const erro = await servico.execute(entrada()).catch((e: unknown) => e);
    expect(erro).toMatchObject({ statusCode: 409, code: "PAGAMENTO_EM_PROCESSAMENTO" });
    expect((erro as Error).message).toContain("5 min");
    expect(stripeMock.checkout.sessions.expire).not.toHaveBeenCalled();
    expect(stripeMock.paymentIntents.cancel).not.toHaveBeenCalled();
    expect(escritor.novaSessao).not.toHaveBeenCalled();
  });

  it("criando (sem resposta) ⇒ encerra e cria outra", async () => {
    anterior = { id: "s-ant", status: "criando", meio: "cartao", checkoutSessionId: null, expiraEm: new Date(AGORA.getTime() + 20 * MIN) };
    await servico.execute(entrada());
    expect(escritor.encerrarSessao).toHaveBeenCalledWith(T, "s-ant");
    expect(stripeMock.checkout.sessions.expire).not.toHaveBeenCalled();
    expect(escritor.novaSessao).toHaveBeenCalledTimes(1);
  });
});

describe("tetos e prazos", () => {
  it("4ª sessão (novaSessao null) ⇒ 409 LIMITE_DE_TENTATIVAS, contadores devolvidos", async () => {
    escritor.novaSessao.mockResolvedValue(null);
    await expect(servico.execute(entrada())).rejects.toMatchObject({ code: "LIMITE_DE_TENTATIVAS" });
    expect(stripeMock.checkout.sessions.create).not.toHaveBeenCalled();
    expect(await contador(CHAVE_IP)).toBe(0);
    expect(await contador(CHAVE_TENANT)).toBe(0);
  });

  it("prazoMaximo estourado ⇒ 409 LIMITE_DE_TENTATIVAS antes de contar", async () => {
    pagamentoDb = pagamentoBase({ prazoMaximo: new Date(PRAZO_RESERVA.getTime() - 1) });
    await expect(servico.execute(entrada())).rejects.toMatchObject({ statusCode: 409, code: "LIMITE_DE_TENTATIVAS" });
    expect(escritor.novaSessao).not.toHaveBeenCalled();
    expect(await contador(CHAVE_IP)).toBe(0);
    expect(prisma.reserva.updateMany).not.toHaveBeenCalled();
  });

  it("prazoMaximo exatamente no prazo da reserva ⇒ passa", async () => {
    pagamentoDb = pagamentoBase({ prazoMaximo: PRAZO_RESERVA });
    expect(await servico.execute(entrada())).toEqual({ url: URL_OK });
  });

  it("teto por IP (10 horários/h) ⇒ 429 e devolvido (IP e disjuntor)", async () => {
    await holds.incrementarPorIp(CHAVE_IP, 60 * MIN, 10);
    await expect(servico.execute(entrada())).rejects.toMatchObject({ statusCode: 429, code: "MUITOS_PAGAMENTOS" });
    expect(await contador(CHAVE_IP)).toBe(10);
    expect(await contador(CHAVE_TENANT)).toBe(0);
    expect(escritor.novaSessao).not.toHaveBeenCalled();
  });

  it("o teto por IP conta por HORÁRIO (carrinho de 2 soma 2)", async () => {
    reserva!.itens = [
      { profissionalId: "prof1", servicoId: "sv1", inicio: INICIO, valorCentavos: 5000, ordem: 0 },
      { profissionalId: "prof2", servicoId: "sv1", inicio: INICIO, valorCentavos: 5000, ordem: 1 }
    ];
    await holds.tentarSegurar(`hold:${T}:prof2:${INICIO.getTime()}`, SEGREDO, 10 * MIN);
    await servico.execute(entrada());
    expect(await contador(CHAVE_IP)).toBe(2);
  });

  it("disjuntor do estabelecimento (200/h) ⇒ 429 + log, devolvido", async () => {
    await holds.incrementarPorIp(CHAVE_TENANT, 60 * MIN, 200);
    await expect(servico.execute(entrada())).rejects.toMatchObject({ statusCode: 429, code: "MUITOS_PAGAMENTOS" });
    expect(await contador(CHAVE_TENANT)).toBe(200);
    expect(await contador(CHAVE_IP)).toBe(0);
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining("disjuntor"));
  });

  it("prolongar a reserva com count 0 ⇒ 409 HOLD_EXPIRADO, devolvido", async () => {
    prisma.reserva.updateMany.mockResolvedValue({ count: 0 });
    await expect(servico.execute(entrada())).rejects.toMatchObject({ code: "HOLD_EXPIRADO" });
    expect(await contador(CHAVE_IP)).toBe(0);
  });

  it("prolonga as travas do Redis até o prazo da reserva", async () => {
    const spy = vi.spyOn(holds, "prolongar");
    await servico.execute(entrada());
    expect(spy).toHaveBeenCalledWith(CHAVE_HOLD, SEGREDO, PRAZO_RESERVA.getTime() - AGORA.getTime());
  });

  it("[0034] o prolongar relê a ocupação sob a trava, por intervalo e sem a própria reserva, ANTES de estender", async () => {
    await servico.execute(entrada());
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
    expect(prisma.reservaServico.findFirst.mock.calls[0]![0].where).toMatchObject({
      tenantId: T,
      profissionalId: "prof1",
      inicio: { lt: new Date(INICIO.getTime() + 30 * MIN) },
      fim: { gt: INICIO },
      reservaId: { not: "r1" }
    });
    expect(prisma.reservaServico.findFirst.mock.invocationCallOrder[0]!).toBeLessThan(
      prisma.reserva.updateMany.mock.invocationCallOrder[0]!
    );
  });

  it("[0034] sobreposição na releitura (hold alheio gravado com o nosso parecendo vencido) ⇒ 409 HOLD_EXPIRADO, nada estendido, devolvido", async () => {
    prisma.reservaServico.findFirst.mockResolvedValue({ id: "de-outro" });
    await expect(servico.execute(entrada())).rejects.toMatchObject({ code: "HOLD_EXPIRADO" });
    expect(prisma.reserva.updateMany).not.toHaveBeenCalled();
    expect(escritor.novaSessao).not.toHaveBeenCalled();
    expect(await contador(CHAVE_IP)).toBe(0);
  });

  it("[0034] trava da ocupação em disputa ⇒ 409 RESERVA_EM_ALTERACAO (o horário segue dele), devolvido, sem sessão", async () => {
    prisma.$queryRaw.mockResolvedValue([{ ok: false }]);
    await expect(servico.execute(entrada())).rejects.toMatchObject({
      statusCode: 409,
      code: "RESERVA_EM_ALTERACAO",
      message: "Seu horário continua reservado. Tente de novo em instantes."
    });
    expect(prisma.reserva.updateMany).not.toHaveBeenCalled();
    expect(escritor.novaSessao).not.toHaveBeenCalled();
    expect(await contador(CHAVE_IP)).toBe(0);
  });

  it("[0034] erro de banco no prolongar ⇒ propaga, contadores devolvidos", async () => {
    prisma.reserva.updateMany.mockRejectedValue(new Error("banco fora"));
    await expect(servico.execute(entrada())).rejects.toThrow("banco fora");
    expect(await contador(CHAVE_IP)).toBe(0);
  });
});

describe("resposta e erros do Stripe no create", () => {
  beforeEach(() => {
    pagamentoDb = pagamentoBase();
  });

  it("URL fora de checkout.stripe.com ⇒ expire + encerrarSessao + 503, sem registrar", async () => {
    stripeMock.checkout.sessions.create.mockResolvedValue({ id: "cs_1", url: "https://pagar.lojista.com/cs_1" });
    await expect(servico.execute(entrada())).rejects.toMatchObject({ statusCode: 503, code: "PAGAMENTO_INDISPONIVEL" });
    expect(stripeMock.checkout.sessions.expire).toHaveBeenCalledWith(
      "cs_1",
      {},
      { stripeAccount: "acct_1", timeout: 4000, maxNetworkRetries: 0 }
    );
    expect(escritor.encerrarSessao).toHaveBeenCalledWith(T, "s1");
    expect(escritor.registrarSessao).not.toHaveBeenCalled();
  });

  it("URL nula ⇒ 503", async () => {
    stripeMock.checkout.sessions.create.mockResolvedValue({ id: "cs_1", url: null });
    await expect(servico.execute(entrada())).rejects.toMatchObject({ statusCode: 503 });
  });

  it("account_invalid ⇒ releitura da 0020 (3 s) + encerrarSessao + 503; devolvido; pagamento segue", async () => {
    stripeMock.checkout.sessions.create.mockRejectedValue(Object.assign(new Error("x"), { code: "account_invalid" }));
    await expect(servico.execute(entrada())).rejects.toMatchObject({ statusCode: 503, code: "PAGAMENTO_INDISPONIVEL" });
    expect(relerConta.execute).toHaveBeenCalledWith({ tenantId: T, stripeContaId: "acct_1", timeoutMs: 3000 });
    expect(escritor.encerrarSessao).toHaveBeenCalledWith(T, "s1");
    expect(await contador(CHAVE_IP)).toBe(0);
    expect(await contador(CHAVE_TENANT)).toBe(0);
  });

  it("account_invalid com a releitura falhando ⇒ ainda 503", async () => {
    stripeMock.checkout.sessions.create.mockRejectedValue(Object.assign(new Error("x"), { code: "account_invalid" }));
    relerConta.execute.mockRejectedValue(new Error("rede"));
    await expect(servico.execute(entrada())).rejects.toMatchObject({ statusCode: 503 });
  });

  it.each(["customer_email", "payment_intent_data[receipt_email]"])(
    "invalid_request com param %s ⇒ 422 DADOS_RECUSADOS_PELO_PAGAMENTO, encerra e devolve",
    async (param) => {
      stripeMock.checkout.sessions.create.mockRejectedValue(
        Object.assign(new Error("email"), { rawType: "invalid_request_error", param })
      );
      await expect(servico.execute(entrada())).rejects.toMatchObject({
        statusCode: 422,
        code: "DADOS_RECUSADOS_PELO_PAGAMENTO"
      });
      expect(escritor.encerrarSessao).toHaveBeenCalledWith(T, "s1");
      expect(await contador(CHAVE_IP)).toBe(0);
    }
  );

  it("outro invalid_request ⇒ 503 + log de erro, encerra e devolve (não gasta as 3 do cliente no teto)", async () => {
    stripeMock.checkout.sessions.create.mockRejectedValue(
      Object.assign(new Error("pix off"), { rawType: "invalid_request_error", param: "payment_method_types" })
    );
    await expect(servico.execute(entrada())).rejects.toMatchObject({ statusCode: 503, code: "PAGAMENTO_INDISPONIVEL" });
    expect(escritor.encerrarSessao).toHaveBeenCalledWith(T, "s1");
    expect(console.error).toHaveBeenCalled();
    expect(await contador(CHAVE_IP)).toBe(0);
    expect(await contador(CHAVE_TENANT)).toBe(0);
  });

  it("erro de idempotência ⇒ 409 PAGAMENTO_EM_ANDAMENTO", async () => {
    stripeMock.checkout.sessions.create.mockRejectedValue(Object.assign(new Error("idem"), { type: "StripeIdempotencyError" }));
    await expect(servico.execute(entrada())).rejects.toMatchObject({ statusCode: 409, code: "PAGAMENTO_EM_ANDAMENTO" });
  });

  it("ramo do cache: erro replayed ⇒ UMA nova tentativa com aurea-sessao:<id>:r<n>", async () => {
    stripeMock.checkout.sessions.create
      .mockRejectedValueOnce(Object.assign(new Error("velho"), { headers: { "idempotent-replayed": "true" } }))
      .mockResolvedValueOnce({ id: "cs_1", url: URL_OK });
    expect(await servico.execute(entrada())).toEqual({ url: URL_OK });
    expect(stripeMock.checkout.sessions.create).toHaveBeenCalledTimes(2);
    expect((createArgs(1)[1] as { idempotencyKey: string }).idempotencyKey).toMatch(/^aurea-sessao:s1:r\d+$/);
  });

  it("timeout ⇒ 503, a sessão fica `criando` (não encerrada, não devolvido) e a próxima tentativa usa OUTRA linha e OUTRA chave", async () => {
    stripeMock.checkout.sessions.create.mockRejectedValueOnce(
      Object.assign(new Error("timeout"), { type: "StripeConnectionError" })
    );
    await expect(servico.execute(entrada())).rejects.toMatchObject({ statusCode: 503 });
    expect(escritor.encerrarSessao).not.toHaveBeenCalled();
    expect(escritor.registrarSessao).not.toHaveBeenCalled();
    expect(await contador(CHAVE_IP)).toBe(1);

    // A próxima ida vê a `criando` anterior, encerra e cria s2.
    anterior = { id: "s1", status: "criando", meio: "cartao", checkoutSessionId: null, expiraEm: new Date(EXPIRES_AT * 1000) };
    expect(await servico.execute(entrada())).toEqual({ url: URL_OK });
    expect(escritor.encerrarSessao).toHaveBeenCalledWith(T, "s1");
    expect(createArgs(0)[1]).toMatchObject({ idempotencyKey: "aurea-sessao:s1" });
    expect(createArgs(1)[1]).toMatchObject({ idempotencyKey: "aurea-sessao:s2" });
  });
});

describe("[0035] passo 9: Redis primeiro, banco depois, e a compensação no Redis (#167)", () => {
  const INICIO2 = new Date(INICIO.getTime() + 60 * MIN);
  const CHAVE_HOLD2 = `hold:${T}:prof2:${INICIO2.getTime()}`;
  const PRAZO_BANCO = 10 * MIN; // reserva.expiraEm − AGORA no beforeEach

  /** Carrinho de 2 horários, as duas travas deste cliente. */
  async function carrinhoDeDois() {
    (reserva!.itens as unknown[]).push({
      profissionalId: "prof2",
      servicoId: "sv1",
      inicio: INICIO2,
      fim: new Date(INICIO2.getTime() + 30 * MIN),
      valorCentavos: 10000,
      ordem: 1
    });
    await holds.tentarSegurar(CHAVE_HOLD2, SEGREDO, 10 * MIN);
  }

  /** A releitura do `restaurar` é a única `reserva.findFirst` com `select`. */
  function prazoNoBancoNaRestauracao(valor: Date | null | Error) {
    prisma.reserva.findFirst.mockImplementation(async (args: { select?: unknown }) => {
      if (!args.select) return reserva ? { ...reserva } : null;
      if (valor instanceof Error) throw valor;
      return valor ? { expiraEm: valor } : null;
    });
  }

  const vezesNoDisjuntor = (spy: { mock: { calls: unknown[][] } }) =>
    spy.mock.calls.filter(([chave]) => chave === CHAVE_TENANT).length;

  it("prolonga o Redis ANTES de tocar o banco", async () => {
    const spy = vi.spyOn(holds, "prolongar");
    await servico.execute(entrada());
    expect(spy.mock.invocationCallOrder[0]!).toBeLessThan(prisma.reserva.updateMany.mock.invocationCallOrder[0]!);
  });

  it("dono pelo Redis com o prolongar negado ⇒ 409 HOLD_EXPIRADO, banco NÃO tocado, contadores devolvidos, sem sessão", async () => {
    vi.spyOn(holds, "prolongar").mockResolvedValueOnce(false);
    await expect(servico.execute(entrada())).rejects.toMatchObject({ code: "HOLD_EXPIRADO" });
    expect(prisma.reserva.updateMany).not.toHaveBeenCalled();
    expect(escritor.novaSessao).not.toHaveBeenCalled();
    expect(await contador(CHAVE_IP)).toBe(0);
    expect(await contador(CHAVE_TENANT)).toBe(0);
  });

  it("prova pelo hash com o NX negado ⇒ banco NÃO tocado e a chave segue do outro cliente", async () => {
    await holds.liberar(CHAVE_HOLD, SEGREDO);
    pagamentoDb = pagamentoBase();
    await holds.tentarSegurar(CHAVE_HOLD, "outro-cliente", 60_000);
    await expect(servico.execute(entrada())).rejects.toMatchObject({ code: "HOLD_EXPIRADO" });
    expect(prisma.reserva.updateMany).not.toHaveBeenCalled();
    expect(await holds.dono(CHAVE_HOLD)).toBe("outro-cliente");
  });

  it("Redis lançando no prolongar ⇒ 503 PAGAMENTO_INDISPONIVEL, banco não tocado, sem sessão e sem create", async () => {
    vi.spyOn(holds, "prolongar").mockRejectedValueOnce(new RedisIndisponivel(new Error("redis fora")));
    await expect(servico.execute(entrada())).rejects.toMatchObject({ statusCode: 503, code: "PAGAMENTO_INDISPONIVEL" });
    expect(prisma.reserva.updateMany).not.toHaveBeenCalled();
    expect(escritor.novaSessao).not.toHaveBeenCalled();
    expect(stripeMock.checkout.sessions.create).not.toHaveBeenCalled();
    expect(await contador(CHAVE_IP)).toBe(0);
  });

  it("0036 (D3.4): erro que NÃO é de conexão no prolongar ⇒ compensa e sobe como veio (500), não vira 503", async () => {
    const bug = new TypeError("bug no prolongar");
    vi.spyOn(holds, "prolongar").mockRejectedValueOnce(bug);
    const devolver = vi.spyOn(holds, "devolverNaJanela");
    await expect(servico.execute(entrada())).rejects.toBe(bug);
    expect(vezesNoDisjuntor(devolver)).toBe(1);
    expect(await contador(CHAVE_IP)).toBe(0);
    expect(await contador(CHAVE_TENANT)).toBe(0);
    expect(prisma.reserva.updateMany).not.toHaveBeenCalled();
  });

  it.each([
    ["negou", false, "HOLD_EXPIRADO"],
    ["lançou", new RedisIndisponivel(new Error("redis fora")), "PAGAMENTO_INDISPONIVEL"]
  ])("Redis %s e o devolver lançando no meio ⇒ ainda o erro certo, disjuntor devolvido UMA vez", async (_n, falha, code) => {
    const prolongar = vi.spyOn(holds, "prolongar");
    if (falha instanceof Error) prolongar.mockRejectedValueOnce(falha);
    else prolongar.mockResolvedValueOnce(false);
    const original = holds.devolverNaJanela.bind(holds);
    const devolver = vi
      .spyOn(holds, "devolverNaJanela")
      .mockImplementation(async (chave: string, n: number, janela: number) => {
        if (chave === CHAVE_TENANT) return original(chave, n, janela);
        throw new RedisIndisponivel(new Error("redis caiu de novo"));
      });
    await expect(servico.execute(entrada())).rejects.toMatchObject({ code });
    expect(vezesNoDisjuntor(devolver)).toBe(1);
  });

  it("carrinho de 2: chave 1 prolongada e chave 2 negada ⇒ AS DUAS voltam ao prazo do banco", async () => {
    await carrinhoDeDois();
    const original = holds.prolongar.bind(holds);
    const spy = vi
      .spyOn(holds, "prolongar")
      .mockImplementation(async (chave: string, segredo: string, ttl: number) =>
        chave === CHAVE_HOLD2 && ttl !== PRAZO_BANCO ? false : original(chave, segredo, ttl)
      );
    await expect(servico.execute(entrada())).rejects.toMatchObject({ code: "HOLD_EXPIRADO" });
    expect(spy).toHaveBeenCalledWith(CHAVE_HOLD, SEGREDO, PRAZO_RESERVA.getTime() - AGORA.getTime());
    expect(spy).toHaveBeenCalledWith(CHAVE_HOLD, SEGREDO, PRAZO_BANCO);
    expect(spy).toHaveBeenCalledWith(CHAVE_HOLD2, SEGREDO, PRAZO_BANCO);
    expect(prisma.reserva.updateMany).not.toHaveBeenCalled();
  });

  it("carrinho de 2: a chave 2 LANÇA depois de aplicada ⇒ também é restaurada (todas as chaves)", async () => {
    await carrinhoDeDois();
    const original = holds.prolongar.bind(holds);
    let lancou = false;
    const spy = vi.spyOn(holds, "prolongar").mockImplementation(async (chave: string, segredo: string, ttl: number) => {
      const r = await original(chave, segredo, ttl);
      if (chave === CHAVE_HOLD2 && !lancou) {
        lancou = true;
        throw new RedisIndisponivel(new Error("timeout depois do PEXPIRE"));
      }
      return r;
    });
    await expect(servico.execute(entrada())).rejects.toMatchObject({ statusCode: 503 });
    expect(spy).toHaveBeenLastCalledWith(CHAVE_HOLD2, SEGREDO, PRAZO_BANCO);
    expect(spy).toHaveBeenCalledWith(CHAVE_HOLD, SEGREDO, PRAZO_BANCO);
  });

  it("carrinho de 2 com o hold vencido no banco ⇒ as duas chaves são soltas", async () => {
    await carrinhoDeDois();
    prazoNoBancoNaRestauracao(null);
    const original = holds.prolongar.bind(holds);
    vi.spyOn(holds, "prolongar").mockImplementation(async (chave: string, segredo: string, ttl: number) =>
      chave === CHAVE_HOLD2 ? false : original(chave, segredo, ttl)
    );
    await expect(servico.execute(entrada())).rejects.toMatchObject({ code: "HOLD_EXPIRADO" });
    expect(await holds.dono(CHAVE_HOLD)).toBeNull();
    expect(await holds.dono(CHAVE_HOLD2)).toBeNull();
  });

  it("a releitura do restaurar é por { id, tenantId, status: hold }", async () => {
    prisma.reserva.updateMany.mockResolvedValue({ count: 0 });
    await expect(servico.execute(entrada())).rejects.toMatchObject({ code: "HOLD_EXPIRADO" });
    expect(prisma.reserva.findFirst).toHaveBeenCalledWith({
      where: { id: "r1", tenantId: T, status: "hold" },
      select: { expiraEm: true }
    });
  });

  it.each([
    ["count 0", () => prisma.reserva.updateMany.mockResolvedValue({ count: 0 }), { code: "HOLD_EXPIRADO" }],
    ["sobreposição", () => prisma.reservaServico.findFirst.mockResolvedValue({ id: "de-outro" }), { code: "HOLD_EXPIRADO" }],
    ["disputa", () => prisma.$queryRaw.mockResolvedValue([{ ok: false }]), { code: "RESERVA_EM_ALTERACAO" }],
    ["erro de banco", () => prisma.reserva.updateMany.mockRejectedValue(new Error("banco fora")), { message: "banco fora" }]
  ])(
    "banco falhando depois do Redis (%s) ⇒ o erro de hoje, travas no prazo do banco, restaurar e devolver UMA vez",
    async (_n, preparar, erro) => {
      preparar();
      const prolongar = vi.spyOn(holds, "prolongar");
      const devolver = vi.spyOn(holds, "devolverNaJanela");
      await expect(servico.execute(entrada())).rejects.toMatchObject(erro);
      expect(prolongar).toHaveBeenLastCalledWith(CHAVE_HOLD, SEGREDO, PRAZO_BANCO);
      const releituras = prisma.reserva.findFirst.mock.calls.filter(([a]) => (a as { select?: unknown }).select);
      expect(releituras).toHaveLength(1);
      expect(vezesNoDisjuntor(devolver)).toBe(1);
      expect(await contador(CHAVE_IP)).toBe(0);
      expect(await contador(CHAVE_TENANT)).toBe(0);
      expect(escritor.novaSessao).not.toHaveBeenCalled();
    }
  );

  it("restaurar com a leitura do banco lançando ⇒ solta a chave (a prova pelo hash cobre o dono)", async () => {
    prisma.reserva.updateMany.mockResolvedValue({ count: 0 });
    prazoNoBancoNaRestauracao(new Error("banco fora"));
    await expect(servico.execute(entrada())).rejects.toMatchObject({ code: "HOLD_EXPIRADO" });
    expect(await holds.dono(CHAVE_HOLD)).toBeNull();
  });

  // core/0025 (D12, guard G2): antes parava na 1ª exceção — a 2ª chave ficava com o prazo longo aplicado tarde.
  it("restaurar com o Redis lançando ⇒ tenta TODAS as chaves e não troca o erro da resposta", async () => {
    await carrinhoDeDois();
    prisma.reserva.updateMany.mockResolvedValue({ count: 0 });
    const original = holds.prolongar.bind(holds);
    const spy = vi.spyOn(holds, "prolongar").mockImplementation(async (chave: string, segredo: string, ttl: number) => {
      if (ttl === PRAZO_BANCO) throw new Error("redis fora");
      return original(chave, segredo, ttl);
    });
    await expect(servico.execute(entrada())).rejects.toMatchObject({ code: "HOLD_EXPIRADO" });
    expect(spy.mock.calls.filter(([, , ttl]) => ttl === PRAZO_BANCO)).toHaveLength(2);
  });
});

describe("[0035] teto de sessões conferido antes de contar e de estender (#167, D2b)", () => {
  const ANTERIOR_PIX = {
    id: "s-ant",
    status: "aberta",
    meio: "pix",
    checkoutSessionId: "cs_ant",
    checkoutUrl: "https://checkout.stripe.com/c/pay/cs_ant",
    stripeContaId: "acct_1",
    expiraEm: new Date(AGORA.getTime() + 20 * MIN)
  };

  it("no teto, sem anterior ⇒ 409 LIMITE_DE_TENTATIVAS sem contar, sem estender e sem Redis", async () => {
    pagamentoDb = pagamentoBase({ sessoesCriadas: 3 });
    const prolongar = vi.spyOn(holds, "prolongar");
    await expect(servico.execute(entrada())).rejects.toMatchObject({ code: "LIMITE_DE_TENTATIVAS" });
    expect(prolongar).not.toHaveBeenCalled();
    expect(prisma.reserva.updateMany).not.toHaveBeenCalled();
    expect(escritor.novaSessao).not.toHaveBeenCalled();
    expect(await contador(CHAVE_IP)).toBe(0);
    expect(await contador(CHAVE_TENANT)).toBe(0);
  });

  it("no teto, com a anterior reaproveitável (mesmo meio, valendo) ⇒ a mesma URL", async () => {
    pagamentoDb = pagamentoBase({ sessoesCriadas: 3 });
    anterior = { ...ANTERIOR_PIX, meio: "cartao" };
    expect(await servico.execute(entrada())).toEqual({ url: ANTERIOR_PIX.checkoutUrl });
  });

  it("no teto, com a anterior aberta de OUTRO meio ⇒ LIMITE sem expirar a anterior no Stripe (ela segue pagável)", async () => {
    pagamentoDb = pagamentoBase({ sessoesCriadas: 3 });
    anterior = { ...ANTERIOR_PIX };
    await expect(servico.execute(entrada())).rejects.toMatchObject({ code: "LIMITE_DE_TENTATIVAS" });
    expect(stripeMock.checkout.sessions.expire).not.toHaveBeenCalled();
    expect(escritor.encerrarSessao).not.toHaveBeenCalled();
    expect(finalizar.nucleo).not.toHaveBeenCalled();
    expect(await contador(CHAVE_TENANT)).toBe(0);
  });

  it("a anterior encerrou o pagamento no núcleo (expired) ⇒ 409 PAGAMENTO_ENCERRADO, nada contado", async () => {
    pagamentoDb = pagamentoBase();
    anterior = { ...ANTERIOR_PIX };
    stripeMock.checkout.sessions.expire.mockRejectedValue(Object.assign(new Error("x"), { rawType: "invalid_request_error" }));
    finalizar.nucleo.mockImplementation(async () => {
      pagamentoDb = { ...pagamentoDb!, status: "encerrado" };
      return "pagamento_encerrado";
    });
    await expect(servico.execute(entrada())).rejects.toMatchObject({ code: "PAGAMENTO_ENCERRADO" });
    expect(prisma.reserva.updateMany).not.toHaveBeenCalled();
    expect(await contador(CHAVE_TENANT)).toBe(0);
  });

  it("a anterior já tinha sido paga por outra execução ⇒ 409 PAGAMENTO_JA_CONFIRMADO, nada contado", async () => {
    pagamentoDb = pagamentoBase();
    anterior = { ...ANTERIOR_PIX };
    stripeMock.checkout.sessions.expire.mockRejectedValue(Object.assign(new Error("x"), { rawType: "invalid_request_error" }));
    statusRelido = "paga";
    finalizar.nucleo.mockImplementation(async () => {
      pagamentoDb = { ...pagamentoDb!, status: "pago" };
      return "nada";
    });
    await expect(servico.execute(entrada())).rejects.toMatchObject({ code: "PAGAMENTO_JA_CONFIRMADO" });
    expect(await contador(CHAVE_TENANT)).toBe(0);
  });

  it("a releitura do pagamento é por { id, tenantId }", async () => {
    pagamentoDb = pagamentoBase();
    await servico.execute(entrada());
    expect(prisma.pagamentoReserva.findFirst).toHaveBeenCalledWith({
      where: { id: "p1", tenantId: T },
      select: { status: true, sessoesCriadas: true }
    });
  });
});

describe("[0036] Redis fora ⇒ 503 PAGAMENTO_INDISPONIVEL; desfechos decididos não viram 503 (#173, D3, D5)", () => {
  const fora = () => new RedisIndisponivel(new Error("Reached the max retries per request limit"));

  it("prova de dono pelo Redis (`dono`) fora desde o início ⇒ 503, nada criado e nenhum Stripe", async () => {
    vi.spyOn(holds, "dono").mockRejectedValue(fora());
    await expect(servico.execute(entrada())).rejects.toMatchObject({ statusCode: 503, code: "PAGAMENTO_INDISPONIVEL" });
    expect(escritor.abrirPagamento).not.toHaveBeenCalled();
    expect(escritor.novaSessao).not.toHaveBeenCalled();
    expect(prisma.reserva.updateMany).not.toHaveBeenCalled();
    expect(stripeMock.checkout.sessions.create).not.toHaveBeenCalled();
  });

  it("erro que não é de conexão no `dono` ⇒ sobe como veio (não vira 503)", async () => {
    const bug = new TypeError("bug");
    vi.spyOn(holds, "dono").mockRejectedValue(bug);
    await expect(servico.execute(entrada())).rejects.toBe(bug);
  });

  it("a trava `pagamento:<id>` com o Redis fora ⇒ 503, sem sessão", async () => {
    pagamentoDb = pagamentoBase();
    vi.spyOn(holds, "tentarSegurar").mockRejectedValue(fora());
    await expect(servico.execute(entrada())).rejects.toMatchObject({ statusCode: 503, code: "PAGAMENTO_INDISPONIVEL" });
    expect(escritor.novaSessao).not.toHaveBeenCalled();
  });

  it("incremento do IP lançando ⇒ 503; o disjuntor (incremento conhecido) volta, o IP (desconhecido) não é tocado", async () => {
    const original = holds.incrementarNaJanela.bind(holds);
    vi.spyOn(holds, "incrementarNaJanela").mockImplementation(async (chave: string, ttl: number, n: number) => {
      if (chave === CHAVE_IP) throw fora();
      return original(chave, ttl, n);
    });
    const devolver = vi.spyOn(holds, "devolverNaJanela");
    await expect(servico.execute(entrada())).rejects.toMatchObject({ statusCode: 503, code: "PAGAMENTO_INDISPONIVEL" });
    expect(await contador(CHAVE_TENANT)).toBe(0);
    expect(devolver.mock.calls.map(([c]) => c)).toEqual([CHAVE_TENANT]);
  });

  describe("devolução com o Redis fora depois de um desfecho decidido ⇒ o desfecho, não 503", () => {
    beforeEach(() => {
      vi.spyOn(holds, "devolverNaJanela").mockRejectedValue(fora());
    });

    it("teto por IP ⇒ 429 MUITOS_PAGAMENTOS", async () => {
      await holds.incrementarPorIp(CHAVE_IP, 60 * MIN, 10);
      await expect(servico.execute(entrada())).rejects.toMatchObject({ statusCode: 429, code: "MUITOS_PAGAMENTOS" });
    });

    it("disjuntor ⇒ 429 MUITOS_PAGAMENTOS", async () => {
      await holds.incrementarPorIp(CHAVE_TENANT, 60 * MIN, 200);
      await expect(servico.execute(entrada())).rejects.toMatchObject({ statusCode: 429, code: "MUITOS_PAGAMENTOS" });
    });

    it("4ª sessão ⇒ 409 LIMITE_DE_TENTATIVAS", async () => {
      escritor.novaSessao.mockResolvedValue(null);
      await expect(servico.execute(entrada())).rejects.toMatchObject({ statusCode: 409, code: "LIMITE_DE_TENTATIVAS" });
    });

    it("e-mail recusado pelo Stripe ⇒ 422 DADOS_RECUSADOS_PELO_PAGAMENTO", async () => {
      pagamentoDb = pagamentoBase();
      stripeMock.checkout.sessions.create.mockRejectedValue(
        Object.assign(new Error("email"), { rawType: "invalid_request_error", param: "customer_email" })
      );
      await expect(servico.execute(entrada())).rejects.toMatchObject({
        statusCode: 422,
        code: "DADOS_RECUSADOS_PELO_PAGAMENTO"
      });
    });
  });

  it("devolução na mesma janela: um carrinho de 2 recusado devolve 2 num comando só", async () => {
    reserva!.itens = [
      { profissionalId: "prof1", servicoId: "sv1", inicio: INICIO, valorCentavos: 5000, ordem: 0 },
      { profissionalId: "prof2", servicoId: "sv1", inicio: INICIO, valorCentavos: 5000, ordem: 1 }
    ];
    await holds.tentarSegurar(`hold:${T}:prof2:${INICIO.getTime()}`, SEGREDO, 10 * MIN);
    escritor.novaSessao.mockResolvedValue(null);
    const devolver = vi.spyOn(holds, "devolverNaJanela");
    await expect(servico.execute(entrada())).rejects.toMatchObject({ code: "LIMITE_DE_TENTATIVAS" });
    expect(devolver.mock.calls.filter(([c]) => c === CHAVE_IP).map(([, n]) => n)).toEqual([2]);
    expect(await contador(CHAVE_IP)).toBe(0);
  });
});

describe("[0037] prazo do hold depois de uma falha do create (#172)", () => {
  /** O `expiraEm` antes do 9b (o do `beforeEach`): é para ele que o prazo volta. */
  const ANTES = new Date(AGORA.getTime() + 10 * MIN);
  let agoraAtual: Date;

  const encurtou = (para: Date) =>
    expect(escritor.encurtarPrazoDoHold).toHaveBeenCalledWith({
      tenantId: T,
      pagamentoId: "p1",
      reservaId: "r1",
      gravado: PRAZO_RESERVA,
      para
    });
  const naoEncurtou = () => expect(escritor.encurtarPrazoDoHold).not.toHaveBeenCalled();

  /** O `create` falha com `erro`, e o relógio anda `passoMs` enquanto o Stripe responde. */
  function createFalha(erro: Record<string, unknown>, passoMs = 0) {
    stripeMock.checkout.sessions.create.mockImplementation(async () => {
      agoraAtual = new Date(AGORA.getTime() + passoMs);
      throw Object.assign(new Error("stripe"), erro);
    });
  }

  const CONTA = { code: "account_invalid" };
  const DADOS = { rawType: "invalid_request_error", param: "customer_email" };
  const INVALIDA = { rawType: "invalid_request_error", param: "payment_method_types" };

  beforeEach(() => {
    pagamentoDb = pagamentoBase();
    agoraAtual = AGORA;
    servico = new IniciarPagamentoService(
      prisma as unknown as PrismaClient,
      escritor as unknown as EscritorPagamentoReserva,
      holds,
      { agora: () => agoraAtual },
      ofertas as unknown as OfertaPagamentoService,
      finalizar as unknown as FinalizarPagamentoService,
      relerConta as unknown as RelerContaStripeService
    );
  });

  describe("volta (nenhum Checkout pode estar vivo — D1)", () => {
    it("U1 account_invalid (F3) ⇒ o mesmo 503; prazo ao de antes; as travas voltam a espelhar o banco", async () => {
      createFalha(CONTA);
      const prolongar = vi.spyOn(holds, "prolongar");
      await expect(servico.execute(entrada())).rejects.toMatchObject({ statusCode: 503, code: "PAGAMENTO_INDISPONIVEL" });
      encurtou(ANTES);
      // O `restaurar` relê o banco (mock: o prazo de antes) — prova a ligação, não o TTL real (CR7).
      expect(prolongar).toHaveBeenLastCalledWith(CHAVE_HOLD, SEGREDO, 10 * MIN);
    });

    it("U2 dados recusados (F5) ⇒ o mesmo 422 e encurta", async () => {
      createFalha(DADOS);
      await expect(servico.execute(entrada())).rejects.toMatchObject({
        statusCode: 422,
        code: "DADOS_RECUSADOS_PELO_PAGAMENTO"
      });
      encurtou(ANTES);
    });

    it("U3 invalid_request (F6) ⇒ o mesmo 503 e encurta", async () => {
      createFalha(INVALIDA);
      await expect(servico.execute(entrada())).rejects.toMatchObject({ statusCode: 503, code: "PAGAMENTO_INDISPONIVEL" });
      encurtou(ANTES);
    });

    it("U4 URL fora de checkout.stripe.com com o expire ACEITO (F8) ⇒ 503 e encurta", async () => {
      stripeMock.checkout.sessions.create.mockResolvedValue({ id: "cs_1", url: "https://pagar.lojista.com/cs_1" });
      await expect(servico.execute(entrada())).rejects.toMatchObject({ statusCode: 503 });
      expect(stripeMock.checkout.sessions.expire).toHaveBeenCalled();
      expect(escritor.encerrarSessao).toHaveBeenCalledWith(T, "s1");
      encurtou(ANTES);
    });

    it("U6 novaSessao null no teto (F1) ⇒ o mesmo 409, contadores devolvidos e encurta", async () => {
      escritor.novaSessao.mockResolvedValue(null);
      await expect(servico.execute(entrada())).rejects.toMatchObject({ statusCode: 409, code: "LIMITE_DE_TENTATIVAS" });
      expect(await contador(CHAVE_IP)).toBe(0);
      encurtou(ANTES);
      expect(stripeMock.checkout.sessions.create).not.toHaveBeenCalled();
    });

    it("U7 novaSessao lança (F2: o create nem foi chamado) ⇒ o mesmo erro e encurta", async () => {
      escritor.novaSessao.mockRejectedValue(new Error("banco fora"));
      await expect(servico.execute(entrada())).rejects.toThrow("banco fora");
      encurtou(ANTES);
    });
  });

  describe("NÃO volta (o Checkout pode existir e ser pago)", () => {
    it("U5 URL fora com o expire FALHANDO (F8) ⇒ 503, sem encurtar", async () => {
      stripeMock.checkout.sessions.create.mockResolvedValue({ id: "cs_1", url: "https://pagar.lojista.com/cs_1" });
      stripeMock.checkout.sessions.expire.mockRejectedValue(new Error("rede"));
      await expect(servico.execute(entrada())).rejects.toMatchObject({ statusCode: 503 });
      naoEncurtou();
    });

    it("U8 idempotência (F4) ⇒ o mesmo 409, sem encurtar", async () => {
      createFalha({ type: "StripeIdempotencyError" });
      await expect(servico.execute(entrada())).rejects.toMatchObject({ statusCode: 409, code: "PAGAMENTO_EM_ANDAMENTO" });
      naoEncurtou();
    });

    it("U9 timeout (F7) ⇒ o mesmo 503; sessão `criando`, tetos não devolvidos, sem encurtar; travas no prazo estendido", async () => {
      createFalha({ type: "StripeConnectionError" });
      const prolongar = vi.spyOn(holds, "prolongar");
      await expect(servico.execute(entrada())).rejects.toMatchObject({ statusCode: 503 });
      naoEncurtou();
      expect(escritor.encerrarSessao).not.toHaveBeenCalled();
      expect(await contador(CHAVE_IP)).toBe(1);
      expect(prolongar).toHaveBeenLastCalledWith(CHAVE_HOLD, SEGREDO, PRAZO_RESERVA.getTime() - AGORA.getTime());
    });

    it("U10 registrarSessao lança depois de um Checkout criado (F9) ⇒ o erro sobe, sem encurtar", async () => {
      escritor.registrarSessao.mockRejectedValue(new Error("banco fora"));
      await expect(servico.execute(entrada())).rejects.toThrow("banco fora");
      naoEncurtou();
    });

    it("U18 encerrarSessao lançando dentro do falhaNoCreate (F10) ⇒ o erro sobe, sem encurtar", async () => {
      createFalha(DADOS);
      escritor.encerrarSessao.mockRejectedValue(new Error("banco fora"));
      await expect(servico.execute(entrada())).rejects.toThrow("banco fora");
      naoEncurtou();
    });
  });

  describe("para qual valor (D2) e com qual relógio (D6)", () => {
    it("U11 o antes perto de vencer ⇒ piso de 5 min a partir do relógio RELIDO depois do Stripe", async () => {
      reserva!.expiraEm = new Date(AGORA.getTime() + 1 * MIN);
      createFalha(INVALIDA, 2 * MIN);
      await expect(servico.execute(entrada())).rejects.toMatchObject({ statusCode: 503 });
      encurtou(new Date(AGORA.getTime() + 7 * MIN));
    });

    it("U11b o antes JÁ passou quando o Stripe responde ⇒ piso; nunca um prazo no passado", async () => {
      reserva!.expiraEm = new Date(AGORA.getTime() + 1 * MIN);
      createFalha(INVALIDA, 3 * MIN);
      await expect(servico.execute(entrada())).rejects.toMatchObject({ statusCode: 503 });
      encurtou(new Date(AGORA.getTime() + 8 * MIN));
      const { para } = escritor.encurtarPrazoDoHold.mock.calls[0]![0] as { para: Date };
      expect(para.getTime()).toBeGreaterThan(agoraAtual.getTime());
    });

    it("U12 o piso alcança o gravado (relógio andou 40 min) ⇒ nada a encurtar, nenhuma chamada, mesma resposta", async () => {
      createFalha(INVALIDA, 40 * MIN);
      await expect(servico.execute(entrada())).rejects.toMatchObject({ statusCode: 503, code: "PAGAMENTO_INDISPONIVEL" });
      naoEncurtou();
    });

    it("U15 o antes é o relido DENTRO da transação do 9b (por id, tenantId, hold), não o do passo 1", async () => {
      const NO_9B = new Date(AGORA.getTime() + 20 * MIN);
      prisma.reserva.findFirst.mockImplementation(async (args: { include?: unknown; select?: unknown }) => {
        if (args.include || args.select) return reserva ? { ...reserva } : null;
        return { ...reserva, expiraEm: NO_9B };
      });
      createFalha(INVALIDA);
      await expect(servico.execute(entrada())).rejects.toMatchObject({ statusCode: 503 });
      encurtou(NO_9B);
      expect(prisma.reserva.findFirst).toHaveBeenCalledWith({ where: { id: "r1", tenantId: T, status: "hold" } });
    });
  });

  describe("um ponto só, melhor-esforço (D5)", () => {
    it("U13 condicional não casando (count 0) ⇒ mesma resposta; travas NÃO restauradas (seguem o banco estendido)", async () => {
      escritor.encurtarPrazoDoHold.mockResolvedValue(0);
      createFalha(DADOS);
      const prolongar = vi.spyOn(holds, "prolongar");
      await expect(servico.execute(entrada())).rejects.toMatchObject({ statusCode: 422 });
      expect(prolongar).toHaveBeenCalledTimes(1); // só o do passo 9
    });

    it("U14 o desfazer lançando ⇒ a resposta do desfecho é a MESMA, um aviso, uma chamada, sem restaurar", async () => {
      escritor.encurtarPrazoDoHold.mockRejectedValue(new Error("banco fora"));
      createFalha(DADOS);
      const prolongar = vi.spyOn(holds, "prolongar");
      await expect(servico.execute(entrada())).rejects.toMatchObject({
        statusCode: 422,
        code: "DADOS_RECUSADOS_PELO_PAGAMENTO"
      });
      expect(escritor.encurtarPrazoDoHold).toHaveBeenCalledTimes(1);
      expect(prolongar).toHaveBeenCalledTimes(1);
      expect(console.warn).toHaveBeenCalledWith(expect.stringContaining("prazo do hold não devolvido"));
    });

    it("U16 colisão de valor com sessão viva de outra execução (A1: o Escritor devolve 0) ⇒ mesma resposta, sem restaurar", async () => {
      escritor.encurtarPrazoDoHold.mockResolvedValue(0);
      createFalha(CONTA);
      const prolongar = vi.spyOn(holds, "prolongar");
      await expect(servico.execute(entrada())).rejects.toMatchObject({ statusCode: 503 });
      expect(prolongar).toHaveBeenCalledTimes(1);
    });

    it("U17 ordem no F3: encerrar ⇒ devolver os tetos ⇒ reler a conta ⇒ só então o prazo", async () => {
      createFalha(CONTA);
      const devolver = vi.spyOn(holds, "devolverNaJanela");
      await expect(servico.execute(entrada())).rejects.toMatchObject({ statusCode: 503 });
      const ordem = [
        escritor.encerrarSessao.mock.invocationCallOrder[0]!,
        devolver.mock.invocationCallOrder[0]!,
        relerConta.execute.mock.invocationCallOrder[0]!,
        escritor.encurtarPrazoDoHold.mock.invocationCallOrder[0]!
      ];
      expect(ordem).toEqual([...ordem].sort((a, b) => a - b));
    });
  });
});

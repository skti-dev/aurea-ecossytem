import "reflect-metadata";
import { describe, it, expect, beforeEach, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { calcularTaxaPagamentoOnline } from "@aurea/contracts";

vi.hoisted(() => {
  process.env.STRIPE_SECRET_KEY = "sk_test_x";
});

import { env } from "../../../../env";
import type { ObterConfigService } from "../config/ObterConfigService";
import { OfertaPagamentoService, type ItemOferta } from "./OfertaPagamentoService";

/** A oferta de pagamento (agendamento/0029, plan T4; tasks A7). Estado do servidor, e só ele. */

const T = "tenant-1";
const AGORA = new Date("2026-09-25T12:00:00Z");
const DIA = 24 * 60 * 60 * 1000;

const contaAtiva = {
  tenantId: T,
  stripeContaId: "acct_1",
  desconectadaEm: null,
  semAcessoDesde: null,
  recusada: false,
  cadastroEnviado: true,
  cobrancasHabilitadas: true,
  pendenciasAbertas: 0,
  pixAtivo: true
};

const prisma = { contaRecebimento: { findUnique: vi.fn() } };
const obterConfig = { execute: vi.fn() };
const relogio = { agora: () => AGORA };
const servico = new OfertaPagamentoService(
  prisma as unknown as PrismaClient,
  obterConfig as unknown as ObterConfigService,
  relogio
);

const item = (valorCentavos: number, diasAdiante = 1): ItemOferta => ({
  valorCentavos,
  inicio: new Date(AGORA.getTime() + diasAdiante * DIA)
});

beforeEach(() => {
  vi.clearAllMocks();
  env.STRIPE_SECRET_KEY = "sk_test_x";
  env.APP_AGENDAR_URL = "http://localhost:5174";
  obterConfig.execute.mockResolvedValue({ pagamentoOnline: "opcional" });
  prisma.contaRecebimento.findUnique.mockResolvedValue(contaAtiva);
});

describe("OfertaPagamentoService — quando NÃO há oferta (null = fluxo de hoje)", () => {
  it("modo desligado ⇒ null, sem ler a conta", async () => {
    obterConfig.execute.mockResolvedValue({ pagamentoOnline: "desligado" });
    const r = await servico.execute({ tenantId: T, itens: [item(10000)] });
    expect(r).toEqual({ oferta: null, modoConfigurado: "desligado", stripeContaId: null });
    expect(prisma.contaRecebimento.findUnique).not.toHaveBeenCalled();
  });

  it("sem conta de recebimento ⇒ null; a leitura é pela PK tenantId", async () => {
    prisma.contaRecebimento.findUnique.mockResolvedValue(null);
    const r = await servico.execute({ tenantId: T, itens: [item(10000)] });
    expect(r.oferta).toBeNull();
    expect(r.modoConfigurado).toBe("opcional");
    expect(prisma.contaRecebimento.findUnique).toHaveBeenCalledWith({ where: { tenantId: T } });
  });

  it("conta sem acesso (semAcessoDesde) ⇒ null", async () => {
    prisma.contaRecebimento.findUnique.mockResolvedValue({ ...contaAtiva, semAcessoDesde: AGORA });
    expect((await servico.execute({ tenantId: T, itens: [item(10000)] })).oferta).toBeNull();
  });

  it("conta desconectada ⇒ null", async () => {
    prisma.contaRecebimento.findUnique.mockResolvedValue({ ...contaAtiva, desconectadaEm: AGORA });
    expect((await servico.execute({ tenantId: T, itens: [item(10000)] })).oferta).toBeNull();
  });

  it("conta sem cobranças habilitadas ⇒ null", async () => {
    prisma.contaRecebimento.findUnique.mockResolvedValue({ ...contaAtiva, cobrancasHabilitadas: false });
    expect((await servico.execute({ tenantId: T, itens: [item(10000)] })).oferta).toBeNull();
  });

  it.each(["sk_live_x", "rk_live_x"])("chave de produção (%s) + APP_AGENDAR_URL http ⇒ null", async (chave) => {
    env.STRIPE_SECRET_KEY = chave;
    env.APP_AGENDAR_URL = "http://localhost:5174";
    expect((await servico.execute({ tenantId: T, itens: [item(10000)] })).oferta).toBeNull();
    expect(prisma.contaRecebimento.findUnique).not.toHaveBeenCalled();
  });

  it("chave de produção + https público ⇒ há oferta", async () => {
    env.STRIPE_SECRET_KEY = "sk_live_x";
    env.APP_AGENDAR_URL = "https://agendar.aurea.app";
    expect((await servico.execute({ tenantId: T, itens: [item(10000)] })).oferta).not.toBeNull();
  });

  it("sem chave do Stripe ⇒ null", async () => {
    env.STRIPE_SECRET_KEY = undefined;
    expect((await servico.execute({ tenantId: T, itens: [item(10000)] })).oferta).toBeNull();
  });

  it("preço zero ⇒ null", async () => {
    expect((await servico.execute({ tenantId: T, itens: [item(0)] })).oferta).toBeNull();
  });

  it("sem itens ⇒ null", async () => {
    expect((await servico.execute({ tenantId: T, itens: [] })).oferta).toBeNull();
  });

  it("total < 50 nos dois meios ⇒ null", async () => {
    expect(calcularTaxaPagamentoOnline(1, "cartao").totalCentavos).toBeLessThan(50);
    expect(calcularTaxaPagamentoOnline(1, "pix").totalCentavos).toBeLessThan(50);
    expect((await servico.execute({ tenantId: T, itens: [item(1)] })).oferta).toBeNull();
  });

  it("modo obrigatório com conta sem poder cobrar ⇒ null (o /confirmar aceita, E4)", async () => {
    obterConfig.execute.mockResolvedValue({ pagamentoOnline: "obrigatorio" });
    prisma.contaRecebimento.findUnique.mockResolvedValue(null);
    const r = await servico.execute({ tenantId: T, itens: [item(10000)] });
    expect(r).toEqual({ oferta: null, modoConfigurado: "obrigatorio", stripeContaId: null });
  });
});

describe("OfertaPagamentoService — meios e valores", () => {
  it("R$ 100: cartão 10561 e Pix 10222, batendo com calcularTaxaPagamentoOnline", async () => {
    const r = await servico.execute({ tenantId: T, itens: [item(6000), item(4000)] });
    const cartao = calcularTaxaPagamentoOnline(10000, "cartao");
    const pix = calcularTaxaPagamentoOnline(10000, "pix");
    expect(cartao.totalCentavos).toBe(10561);
    expect(pix.totalCentavos).toBe(10222);
    expect(r).toEqual({
      oferta: {
        modo: "opcional",
        valorServicosCentavos: 10000,
        opcoes: [
          { meio: "cartao", taxaCentavos: cartao.taxaCentavos, totalCentavos: cartao.totalCentavos },
          { meio: "pix", taxaCentavos: pix.taxaCentavos, totalCentavos: pix.totalCentavos }
        ],
        // 0030 (H2): a regra de devolução — a config deste fake não traz o prazo, vale o padrão (24 h).
        devolucao: { prazoHoras: 24, valorCentavos: 10000 }
      },
      modoConfigurado: "opcional",
      stripeContaId: "acct_1"
    });
  });

  it("0030: a regra de devolução vem do prazo da config e devolve o PREÇO", async () => {
    obterConfig.execute.mockResolvedValue({ pagamentoOnline: "opcional", prazoReembolsoHoras: 48 });
    const r = await servico.execute({ tenantId: T, itens: [item(10000)] });
    expect(r.oferta?.devolucao).toEqual({ prazoHoras: 48, valorCentavos: 10000 });
  });

  it("modo obrigatório vai na oferta", async () => {
    obterConfig.execute.mockResolvedValue({ pagamentoOnline: "obrigatorio" });
    const r = await servico.execute({ tenantId: T, itens: [item(10000)] });
    expect(r.oferta?.modo).toBe("obrigatorio");
    expect(r.modoConfigurado).toBe("obrigatorio");
  });

  it("sem pixAtivo ⇒ só cartão", async () => {
    prisma.contaRecebimento.findUnique.mockResolvedValue({ ...contaAtiva, pixAtivo: false });
    const r = await servico.execute({ tenantId: T, itens: [item(10000)] });
    expect(r.oferta?.opcoes.map((o) => o.meio)).toEqual(["cartao"]);
  });

  it("Pix acima de R$ 3.000 fica fora; no limite fica dentro", async () => {
    // O maior preço com o total do Pix ≤ 300000.
    let limite = 290000;
    while (calcularTaxaPagamentoOnline(limite + 1, "pix").totalCentavos <= 300000) limite++;
    const dentro = await servico.execute({ tenantId: T, itens: [item(limite)] });
    expect(dentro.oferta?.opcoes.map((o) => o.meio)).toEqual(["cartao", "pix"]);
    const fora = await servico.execute({ tenantId: T, itens: [item(limite + 1)] });
    expect(fora.oferta?.opcoes.map((o) => o.meio)).toEqual(["cartao"]);
  });

  it("Pix com o ÚLTIMO atendimento a 81 dias fica fora; a 80 dias, dentro", async () => {
    const fora = await servico.execute({ tenantId: T, itens: [item(5000, 1), item(5000, 81)] });
    expect(fora.oferta?.opcoes.map((o) => o.meio)).toEqual(["cartao"]);
    const dentro = await servico.execute({ tenantId: T, itens: [item(5000, 1), item(5000, 80)] });
    expect(dentro.oferta?.opcoes.map((o) => o.meio)).toEqual(["cartao", "pix"]);
  });

  it("total do Pix < 50 mas cartão ≥ 50 ⇒ só cartão", async () => {
    let preco = 1;
    while (calcularTaxaPagamentoOnline(preco, "cartao").totalCentavos < 50) preco++;
    expect(calcularTaxaPagamentoOnline(preco, "pix").totalCentavos).toBeLessThan(50);
    const r = await servico.execute({ tenantId: T, itens: [item(preco)] });
    expect(r.oferta?.opcoes.map((o) => o.meio)).toEqual(["cartao"]);
  });
});

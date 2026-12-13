import { describe, it, expect } from "vitest";
// Pelo BARRIL RAIZ, de propósito: prova que `pagamento.ts` (folha) chega lá sem ciclo e sem nome colidindo.
import {
  AgendamentoConfig,
  AgendamentoConfigInput,
  DadosConsumidor,
  DefinirPagamentoOnlineInput,
  HoldCriado,
  IniciarPagamentoInput,
  PagamentoIniciado,
  PagarNoLocalInput,
  SituacaoPagamento,
  SituacaoPagamentoInput,
  TABELA_TARIFAS_PAGAMENTO_ONLINE,
  calcularTaxaPagamentoOnline,
  urlCheckoutValida,
  urlInstrucoesPixValida
} from "../../index.js";

const SEGREDO = "a".repeat(32);
const DADOS = { nome: "Ana Souza", telefone: "+5511999998888", email: "ana@x.com" };

/** O líquido do lojista pela tabela, com a tarifa do Stripe arredondada para cima. */
function liquido(preco: number, meio: "cartao" | "pix") {
  const { bp, fixoCentavos } = TABELA_TARIFAS_PAGAMENTO_ONLINE.meios[meio];
  const r = calcularTaxaPagamentoOnline(preco, meio);
  const stripe = Math.ceil((r.totalCentavos * bp) / 10000) + fixoCentavos;
  return r.totalCentavos - stripe - r.tarifaPlataformaCentavos;
}

describe("calcularTaxaPagamentoOnline (0029, D2)", () => {
  it("exemplos que o painel mostra", () => {
    expect(calcularTaxaPagamentoOnline(10000, "cartao")).toEqual({
      tarifaPlataformaCentavos: 100,
      taxaCentavos: 561,
      totalCentavos: 10561
    });
    expect(calcularTaxaPagamentoOnline(10000, "pix")).toEqual({
      tarifaPlataformaCentavos: 100,
      taxaCentavos: 222,
      totalCentavos: 10222
    });
    expect(calcularTaxaPagamentoOnline(3500, "cartao").totalCentavos).toBe(3723);
  });

  it("o 1% da plataforma é sobre o PREÇO e arredonda para cima", () => {
    expect(calcularTaxaPagamentoOnline(150, "pix").tarifaPlataformaCentavos).toBe(2);
    expect(calcularTaxaPagamentoOnline(10000, "cartao").tarifaPlataformaCentavos).toBe(100);
  });

  it("pela tabela, o lojista recebe o preço ou o preço + 1 centavo — nunca menos (amostra de 1 a R$ 4.000)", () => {
    const fora: string[] = [];
    for (let preco = 1; preco <= 400000; preco += 7) {
      for (const meio of ["cartao", "pix"] as const) {
        const l = liquido(preco, meio);
        if (l < preco || l - preco > 1) fora.push(`${meio}:${preco}`);
      }
    }
    expect(fora).toEqual([]);
  });

  it("o total é o MENOR que cumpre a regra", () => {
    // Com um centavo a menos, o lojista receberia abaixo do preço.
    const r = calcularTaxaPagamentoOnline(10000, "cartao");
    const menos = r.totalCentavos - 1;
    const stripe = Math.ceil((menos * 399) / 10000) + 39;
    expect(menos - stripe - r.tarifaPlataformaCentavos).toBeLessThan(10000);
  });

  it.each([0, -1, 1.5, Number.NaN])("preço inválido (%s) é erro, nunca um total", (preco) => {
    expect(() => calcularTaxaPagamentoOnline(preco, "cartao")).toThrow(RangeError);
  });
});

describe("entradas das rotas de pagamento: estritas e sem valor", () => {
  it("iniciar aceita segredo + meio, com ou sem dados", () => {
    expect(IniciarPagamentoInput.parse({ segredoHold: SEGREDO, meio: "pix" })).toEqual({
      segredoHold: SEGREDO,
      meio: "pix"
    });
    expect(
      IniciarPagamentoInput.parse({ segredoHold: SEGREDO, meio: "cartao", dados: DADOS }).dados
    ).toEqual(DADOS);
  });

  it.each([
    ["total", { totalCentavos: 1 }],
    ["valor", { valor: 1 }],
    ["taxa", { taxaCentavos: 0 }],
    ["tenantId", { tenantId: "x" }],
    ["url de retorno", { successUrl: "https://mal.com" }]
  ])("iniciar recusa campo extra: %s", (_n, extra) => {
    expect(() =>
      IniciarPagamentoInput.parse({ segredoHold: SEGREDO, meio: "cartao", ...extra })
    ).toThrow();
  });

  it("dados do consumidor também são estritos", () => {
    expect(() => DadosConsumidor.parse({ ...DADOS, admin: true })).toThrow();
    expect(() =>
      IniciarPagamentoInput.parse({ segredoHold: SEGREDO, meio: "pix", dados: { ...DADOS, x: 1 } })
    ).toThrow();
  });

  it("meio desconhecido e segredo fora do formato são recusados", () => {
    expect(() => IniciarPagamentoInput.parse({ segredoHold: SEGREDO, meio: "boleto" })).toThrow();
    expect(() => IniciarPagamentoInput.parse({ segredoHold: "curto", meio: "pix" })).toThrow();
  });

  it("situação, no-local e o modo do painel aceitam só o necessário", () => {
    expect(() => SituacaoPagamentoInput.parse({ segredoHold: SEGREDO, reservaId: "x" })).toThrow();
    expect(() => PagarNoLocalInput.parse({ segredoHold: SEGREDO, meio: "pix" })).toThrow();
    expect(DefinirPagamentoOnlineInput.parse({ modo: "obrigatorio" })).toEqual({ modo: "obrigatorio" });
    expect(() => DefinirPagamentoOnlineInput.parse({ modo: "obrigatorio", podeCobrar: true })).toThrow();
  });
});

describe("respostas e URLs", () => {
  it("a URL do Checkout só vale em https://checkout.stripe.com", () => {
    expect(urlCheckoutValida("https://checkout.stripe.com/c/pay/cs_test_1")).toBe(true);
    expect(urlCheckoutValida("http://checkout.stripe.com/c/pay/cs_test_1")).toBe(false);
    expect(urlCheckoutValida("https://checkout.stripe.com.mal.com/x")).toBe(false);
    expect(urlCheckoutValida("https://mal.com/?checkout.stripe.com")).toBe(false);
    expect(urlCheckoutValida("não é url")).toBe(false);
    expect(urlCheckoutValida("https://checkout.stripe.com@mal.com/x")).toBe(false);
    expect(urlCheckoutValida("https://checkout.stripe.com:8443/x")).toBe(false);
    expect(() => PagamentoIniciado.parse({ url: "https://evil.example/pay" })).toThrow();
    expect(PagamentoIniciado.parse({ url: "https://checkout.stripe.com/c/pay/cs_1" }).url).toContain(
      "cs_1"
    );
  });

  it("o link de instruções do Pix só vale em https num host do Stripe", () => {
    expect(urlInstrucoesPixValida("https://payments.stripe.com/pix/instructions/x")).toBe(true);
    expect(urlInstrucoesPixValida("https://stripe.com/x")).toBe(true);
    expect(urlInstrucoesPixValida("http://payments.stripe.com/x")).toBe(false);
    expect(urlInstrucoesPixValida("https://stripe.com.mal.com/x")).toBe(false);
    expect(urlInstrucoesPixValida("https://notstripe.com/x")).toBe(false);
    expect(urlInstrucoesPixValida("https://stripe.com@mal.com/x")).toBe(false);
  });

  it("as respostas aceitam campo a mais (api publicada antes do agendar não quebra a tela)", () => {
    const s = SituacaoPagamento.parse({
      situacao: "aguardando_pagamento",
      modo: "opcional",
      meio: null,
      totalCentavos: null,
      campoNovo: 1
    });
    expect(s.situacao).toBe("aguardando_pagamento");
    expect("campoNovo" in s).toBe(false);
    expect(() =>
      SituacaoPagamento.parse({
        situacao: "aguardando_pix",
        modo: null,
        meio: "pix",
        totalCentavos: 100,
        pixInstrucoesUrl: "https://mal.com/qr"
      })
    ).toThrow();
  });

  it("o HoldCriado carrega a oferta (ou null)", () => {
    const base = { reservaId: "5f0c7c1e-8a52-4b8e-9d1f-2f1a6a3c9b10", expiraEm: "2026-10-01T10:00:00.000-03:00", segredoHold: SEGREDO, itens: [], valorTotalCentavos: 0 };
    expect(HoldCriado.parse({ ...base, pagamento: null }).pagamento).toBeNull();
    const oferta = {
      modo: "opcional",
      valorServicosCentavos: 10000,
      opcoes: [{ meio: "cartao", taxaCentavos: 561, totalCentavos: 10561 }]
    };
    expect(HoldCriado.parse({ ...base, pagamento: oferta }).pagamento).toEqual(oferta);
  });
});

describe("config: o modo não entra pelo PUT geral", () => {
  it("a ENTRADA descarta `pagamentoOnline` (qualquer papel salva a config sem ligar a cobrança)", () => {
    expect("pagamentoOnline" in AgendamentoConfigInput.parse({ pagamentoOnline: "obrigatorio" })).toBe(
      false
    );
  });

  it("a SAÍDA tem o modo, com `desligado` por padrão", () => {
    expect(AgendamentoConfig.parse({}).pagamentoOnline).toBe("desligado");
    expect(AgendamentoConfig.parse({ pagamentoOnline: "opcional" }).pagamentoOnline).toBe("opcional");
  });
});

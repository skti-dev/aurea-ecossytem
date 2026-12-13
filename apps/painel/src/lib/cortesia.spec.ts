import { describe, expect, it } from "vitest";
import { MotivoReembolsoPagamento, SituacaoPagamentoResumo, type PagamentoResumo } from "@aurea/contracts";
import { reaisParaTexto, textoParaCentavos } from "./dinheiro";
import { textoParaCentavos as reexportado } from "./promocoes";
import {
  dicaValorCortesia,
  linhaPagamentoReserva,
  podeDevolverCortesia,
  rotuloDoPagamento,
  tetoCortesia,
  textoCortesiaDestino,
  textoErroCortesia,
  textoEventoHistorico,
  toastCortesia,
  validarValorCortesia
} from "./pagamentoOnline";

/** Devolução de cortesia (agendamento/0050, #141) — as regras puras do painel. */

/** O `moedaBRL` usa o `Intl` (espaço inquebrável depois do "R$"): compara com espaço comum. */
const n = (texto: string | null | undefined) => (texto ?? "").replace(/\s/g, " ");

const base: PagamentoResumo = {
  situacao: "sem_devolucao",
  meio: "cartao",
  valorServicosCentavos: 10000,
  taxaCentavos: 561,
  totalCentavos: 10561,
  valorDevolvidoCentavos: null,
  contestacao: null
};

describe("dinheiro", () => {
  it("converte o texto do campo e volta", () => {
    expect(textoParaCentavos("100,00")).toBe(10000);
    expect(textoParaCentavos("1.234,50")).toBe(123450);
    expect(textoParaCentavos("12.5")).toBe(1250);
    expect(textoParaCentavos("12,345")).toBeNaN();
    expect(textoParaCentavos("abc")).toBeNaN();
    expect(reaisParaTexto(10000)).toBe("100,00");
    expect(reaisParaTexto(5)).toBe("0,05");
  });

  it("promoções continua importando a mesma função", () => {
    expect(reexportado).toBe(textoParaCentavos);
  });
});

describe("quem vê o botão", () => {
  it("só o dono, só sem devolução, sem contestação nenhuma e com algo a devolver", () => {
    expect(podeDevolverCortesia(base, true)).toBe(true);
    expect(podeDevolverCortesia(base, false)).toBe(false);
    expect(podeDevolverCortesia(null, true)).toBe(false);
    for (const situacao of SituacaoPagamentoResumo.options.filter((s) => s !== "sem_devolucao")) {
      expect(podeDevolverCortesia({ ...base, situacao }, true), situacao).toBe(false);
    }
    // AJ-2: a consulta sai `sem_devolucao`, mas o servidor recusaria.
    for (const situacao of ["consulta", "ganha", "encerrada"] as const) {
      expect(podeDevolverCortesia({ ...base, contestacao: { situacao, prazoRespostaEm: null } }, true)).toBe(false);
    }
    expect(podeDevolverCortesia({ ...base, valorServicosCentavos: 0 }, true)).toBe(false);
  });
});

describe("o valor", () => {
  it("o teto é o preço, limitado ao total", () => {
    expect(tetoCortesia(base)).toBe(10000);
    expect(tetoCortesia({ valorServicosCentavos: 10000, totalCentavos: 8000 })).toBe(8000);
  });

  it("valida o campo com mensagens curtas", () => {
    expect(validarValorCortesia(10000, 10000)).toEqual({ ok: true });
    expect(validarValorCortesia(1, 10000)).toEqual({ ok: true });
    expect(validarValorCortesia(Number.NaN, 10000)).toEqual({ ok: false, mensagem: "Valor inválido." });
    expect(validarValorCortesia(0, 10000)).toMatchObject({ ok: false });
    const acima = validarValorCortesia(10001, 10000);
    expect(acima.ok).toBe(false);
    expect(n(acima.ok ? "" : acima.mensagem)).toBe("O máximo é R$ 100,00.");
  });

  it("a dica diz o teto e a taxa que não volta", () => {
    expect(n(dicaValorCortesia(base))).toBe(
      "Até R$ 100,00 (o valor dos serviços). A taxa de pagamento online (R$ 5,61) não volta."
    );
    expect(n(dicaValorCortesia({ valorServicosCentavos: 10000, totalCentavos: 10000 }))).toBe(
      "Até R$ 100,00 (o valor dos serviços)."
    );
  });

  it("o destino pelo meio, e que não dá para desfazer", () => {
    expect(textoCortesiaDestino("pix")).toContain("Pix do cliente");
    expect(textoCortesiaDestino("cartao")).toContain("cartão do cliente. Não dá para desfazer.");
  });
});

describe("depois de devolver", () => {
  it("toast pelo resumo", () => {
    const feita = toastCortesia({ ...base, situacao: "reembolsado_parcial" }, 5000);
    expect(feita.tipo).toBe("sucesso");
    expect(n(feita.texto)).toBe("Devolução feita: R$ 50,00 voltam para o cliente.");
    expect(toastCortesia({ ...base, situacao: "reembolso_em_andamento" }, 5000).tipo).toBe("info");
    expect(toastCortesia({ ...base, situacao: "reembolso_falhou" }, 5000).tipo).toBe("erro");
  });

  it("recusas em linguagem leiga; código desconhecido usa a mensagem do servidor", () => {
    for (const c of [
      "DEVOLUCAO_INDISPONIVEL",
      "REEMBOLSO_EM_CONTESTACAO",
      "DEVOLUCAO_JA_FEITA_NO_STRIPE",
      "DEVOLUCAO_ACIMA_DO_PRECO"
    ]) {
      expect(textoErroCortesia(c), c).toBeTruthy();
    }
    expect(textoErroCortesia("OUTRO")).toBeNull();
    expect(textoErroCortesia(undefined)).toBeNull();
  });

  it("AJ-8: devolvido menor que o preço diz quanto ficou, não 'a taxa não volta'", () => {
    const cortesia = { ...base, situacao: "reembolsado_parcial" as const, valorDevolvidoCentavos: 5000 };
    expect(n(rotuloDoPagamento(cortesia))).toBe("Devolvido ao cliente (R$ 55,61 não foi devolvido)");
    expect(n(linhaPagamentoReserva(cortesia).texto)).toBe(
      "Devolvido ao cliente (R$ 55,61 não foi devolvido) · R$ 105,61 · cartão · devolvido R$ 50,00"
    );
    // A parcial do cliente dentro do prazo (o preço inteiro) segue como na 0030.
    expect(rotuloDoPagamento({ ...cortesia, valorDevolvidoCentavos: 10000 })).toBe(
      "Devolvido ao cliente (a taxa não volta)"
    );
  });

  it("o histórico tem texto para todo motivo, inclusive a cortesia", () => {
    for (const motivo of MotivoReembolsoPagamento.options) {
      const texto = textoEventoHistorico({
        quando: "2026-11-12T12:00:00.000-03:00",
        tipo: "devolucao_pedida",
        meio: "cartao",
        valorCentavos: 5000,
        motivoReembolso: motivo,
        motivoFalha: null,
        motivoContestacao: null,
        situacaoContestacao: null
      });
      expect(texto, motivo).not.toContain("undefined");
    }
  });
});

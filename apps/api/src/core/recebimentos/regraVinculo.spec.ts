import "reflect-metadata";
import { describe, expect, it, vi } from "vitest";
import { podeVincular, podeVincularLinha, type LinhaParaVinculo } from "./services/regraVinculo";
import { EscritorContaRecebimento } from "./services/EscritorContaRecebimento";
import { criarContaRecebimentoFalsa } from "../../shared/testing/contaRecebimentoFalsa";

/** core/0041 (C9, E1): onde dá para trocar a conta de recebimento pela que o lojista já tem. */

const CARIMBO = new Date("2026-10-01T00:00:00.000Z");

const linha = (over: Partial<LinhaParaVinculo> = {}): LinhaParaVinculo => ({
  stripeContaId: "acct_atual",
  desconectadaEm: null,
  cobrancasHabilitadas: false,
  cobrancasHabilitadasDesde: null,
  ...over
});

/** [nome, linha extra (colunas da linha do banco), pode?] */
const CASOS: Array<[string, Record<string, unknown>, boolean]> = [
  ["nunca cobrou (criada pendente)", {}, true],
  ["nunca cobrou, vinculada", { origem: "vinculada" }, true],
  ["cobranças habilitadas agora", { cobrancasHabilitadas: true }, false],
  ["já cobrou (carimbo), hoje desabilitada", { cobrancasHabilitadasDesde: CARIMBO }, false],
  ["sem acesso inferido, mas já cobrou", { semAcessoDesde: new Date(), cobrancasHabilitadasDesde: CARIMBO }, false],
  ["sem acesso inferido e nunca cobrou", { semAcessoDesde: new Date() }, true],
  ["desconectada pelo evento, mesmo tendo cobrado", { desconectadaEm: new Date(), cobrancasHabilitadasDesde: CARIMBO }, true]
];

describe("podeVincularLinha — a regra pura", () => {
  it("sem linha ⇒ pode (o primeiro vínculo)", () => {
    expect(podeVincularLinha(null)).toBe(true);
  });

  it.each(CASOS)("%s", (_nome, extra, pode) => {
    expect(podeVincularLinha(linha(extra as Partial<LinhaParaVinculo>))).toBe(pode);
  });
});

describe("a regra pura é a MESMA do `where` de `trocarPorVinculada` (equivalência)", () => {
  it.each(CASOS)("%s", async (_nome, extra, pode) => {
    const falsa = criarContaRecebimentoFalsa();
    falsa.semear("t1", "acct_atual", extra);
    const escritor = new EscritorContaRecebimento({ contaRecebimento: falsa } as never);

    const count = await escritor.trocarPorVinculada("t1", "acct_atual", "acct_nova", new Date());
    expect(count === 1).toBe(pode);
  });
});

describe("podeVincular — a regra inteira, com a porta das sessões de pagamento", () => {
  const historico = (houve: boolean) => ({ houveCobranca: vi.fn().mockResolvedValue(houve) });

  it("conta viva que parece nunca ter cobrado, mas TEM sessão de pagamento ⇒ não pode", async () => {
    const h = historico(true);
    expect(await podeVincular(linha(), "t1", h)).toBe(false);
    expect(h.houveCobranca).toHaveBeenCalledWith("t1", "acct_atual");
  });

  it("nunca cobrou de verdade ⇒ pode", async () => {
    expect(await podeVincular(linha(), "t1", historico(false))).toBe(true);
  });

  it("sem linha ou desconectada ⇒ nem consulta a porta", async () => {
    const h = historico(true);
    expect(await podeVincular(null, "t1", h)).toBe(true);
    expect(await podeVincular(linha({ desconectadaEm: new Date() }), "t1", h)).toBe(true);
    expect(h.houveCobranca).not.toHaveBeenCalled();
  });

  it("a regra pura já recusou ⇒ nem consulta a porta", async () => {
    const h = historico(false);
    expect(await podeVincular(linha({ cobrancasHabilitadas: true }), "t1", h)).toBe(false);
    expect(h.houveCobranca).not.toHaveBeenCalled();
  });
});

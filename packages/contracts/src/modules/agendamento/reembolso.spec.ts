import { describe, it, expect } from "vitest";
// Pelo BARRIL RAIZ (como o `pagamento.spec.ts`): prova que os schemas da 0030 chegam lá sem ciclo.
import {
  AgendamentoConfig,
  AgendamentoConfigInput,
  CancelarReservaPorTokenInput,
  DefinirPagamentoOnlineInput,
  ListarPagamentosQuery,
  MAX_REEMBOLSO_ESPERADO_CENTAVOS,
  OfertaPagamento,
  PRAZO_REEMBOLSO_HORAS,
  PagamentoOnlineDefinido,
  PrazoReembolsoHoras,
  PreviaCancelamento,
  ReservaPublica,
  TipoEventoNotificacao
} from "../../index.js";

describe("0030 — prazo de devolução", () => {
  it("aceita de 0 a 720 horas, inteiro", () => {
    expect(PrazoReembolsoHoras.parse(0)).toBe(0);
    expect(PrazoReembolsoHoras.parse(720)).toBe(720);
    for (const ruim of [-1, 721, 1.5, "24"]) {
      expect(PrazoReembolsoHoras.safeParse(ruim).success).toBe(false);
    }
    expect(PRAZO_REEMBOLSO_HORAS.padrao).toBe(24);
  });

  it("a config de SAÍDA tem o prazo (padrão 24); a de ENTRADA o descarta (só o dono muda)", () => {
    expect(AgendamentoConfig.parse({}).prazoReembolsoHoras).toBe(24);
    const entrada = AgendamentoConfigInput.parse({ prazoReembolsoHoras: 0 }) as Record<string, unknown>;
    expect("prazoReembolsoHoras" in entrada).toBe(false);
  });

  it("o PUT do modo leva o prazo opcional, estrito", () => {
    expect(DefinirPagamentoOnlineInput.parse({ modo: "opcional" })).toEqual({ modo: "opcional" });
    expect(DefinirPagamentoOnlineInput.parse({ modo: "desligado", prazoReembolsoHoras: 48 })).toEqual({
      modo: "desligado",
      prazoReembolsoHoras: 48
    });
    expect(DefinirPagamentoOnlineInput.safeParse({ modo: "opcional", prazoReembolsoHoras: 721 }).success).toBe(
      false
    );
    expect(PagamentoOnlineDefinido.parse({ pagamentoOnline: "opcional", prazoReembolsoHoras: 24 })).toBeTruthy();
  });

  it("a oferta aceita a regra de devolução, e continua válida SEM ela (api anterior)", () => {
    const base = {
      modo: "opcional",
      valorServicosCentavos: 10000,
      opcoes: [{ meio: "cartao", taxaCentavos: 561, totalCentavos: 10561 }]
    };
    expect(OfertaPagamento.parse(base).devolucao).toBeUndefined();
    expect(
      OfertaPagamento.parse({ ...base, devolucao: { prazoHoras: 24, valorCentavos: 10000 } }).devolucao
    ).toEqual({ prazoHoras: 24, valorCentavos: 10000 });
  });
});

describe("0030 — cancelamento pelo cliente", () => {
  it("o corpo é estrito, com teto, e vazio é válido (reserva não paga)", () => {
    expect(CancelarReservaPorTokenInput.parse({})).toEqual({});
    expect(CancelarReservaPorTokenInput.parse({ reembolsoEsperadoCentavos: 0 })).toEqual({
      reembolsoEsperadoCentavos: 0
    });
    for (const ruim of [
      { reembolsoEsperadoCentavos: -1 },
      { reembolsoEsperadoCentavos: 1.5 },
      { reembolsoEsperadoCentavos: MAX_REEMBOLSO_ESPERADO_CENTAVOS + 1 },
      { reembolsoEsperadoCentavos: "10000" },
      { reembolsoEsperadoCentavos: 10000, valor: 1 }
    ]) {
      expect(CancelarReservaPorTokenInput.safeParse(ruim).success).toBe(false);
    }
  });

  it("a prévia tem os três tipos e o prazo nulo só na contestação", () => {
    expect(
      PreviaCancelamento.parse({
        tipo: "com_devolucao",
        reembolsoCentavos: 10000,
        taxaRetidaCentavos: 561,
        prazoAte: "2026-10-10T09:00:00-03:00"
      }).tipo
    ).toBe("com_devolucao");
    expect(
      PreviaCancelamento.safeParse({ tipo: "devolve_tudo", reembolsoCentavos: 0, taxaRetidaCentavos: 0, prazoAte: null })
        .success
    ).toBe(false);
  });

  it("a reserva pública aceita a prévia e continua válida sem ela (leitura tolerante)", () => {
    const campo = ReservaPublica.shape.cancelamento;
    expect(campo.safeParse(undefined).success).toBe(true);
    expect(campo.safeParse(null).success).toBe(true);
    expect(campo.safeParse({ tipo: "contestado", reembolsoCentavos: 0, taxaRetidaCentavos: 0, prazoAte: null }).success).toBe(true);
  });
});

describe("0030 — lista de pagamentos e notificação", () => {
  it("a query é estrita, com filtro e página limitados", () => {
    expect(ListarPagamentosQuery.parse({})).toEqual({ filtro: "todos", pagina: 1 });
    expect(ListarPagamentosQuery.parse({ filtro: "parcial", pagina: "3" })).toEqual({ filtro: "parcial", pagina: 3 });
    for (const ruim of [{ filtro: "tudo" }, { pagina: "0" }, { pagina: "501" }, { filtro: "pago", tenantId: "x" }]) {
      expect(ListarPagamentosQuery.safeParse(ruim).success).toBe(false);
    }
  });

  it("o evento de notificação 'reembolso' existe", () => {
    expect(TipoEventoNotificacao.parse("reembolso")).toBe("reembolso");
  });
});

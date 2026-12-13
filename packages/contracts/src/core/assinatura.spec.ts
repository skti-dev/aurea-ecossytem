import { describe, expect, it } from "vitest";
import {
  carveOutAtiva,
  derivarEstadoAssinatura,
  diasAte,
  DIAS_CARVE_OUT,
  DIAS_GRACA,
  STATUS_STRIPE,
  traduzirStatusStripe
} from "./assinatura.js";

const DIA_MS = 24 * 60 * 60 * 1000;
const AGORA = new Date("2026-08-18T12:00:00.000Z");
const dias = (n: number) => new Date(AGORA.getTime() + n * DIA_MS);

describe("derivarEstadoAssinatura", () => {
  it("assinatura paga: liberada e sem data-limite", () => {
    expect(
      derivarEstadoAssinatura({ status: "ativa", trialEndsAt: null, agora: AGORA })
    ).toEqual({
      estado: "ativa",
      liberado: true,
      fimDoAcesso: null,
      origemDoPrazo: null
    });
  });

  it.each(["suspensa", "cancelada"] as const)("%s: encerrada e bloqueada", (status) => {
    expect(
      derivarEstadoAssinatura({ status, trialEndsAt: dias(10), agora: AGORA })
    ).toMatchObject({ estado: "encerrada", liberado: false });
  });

  it("teste dentro do prazo: liberado, com fim do acesso = prazo + graça", () => {
    const fimTeste = dias(5);
    const r = derivarEstadoAssinatura({
      status: "trial",
      trialEndsAt: fimTeste,
      agora: AGORA
    });
    expect(r.estado).toBe("em_teste");
    expect(r.liberado).toBe(true);
    expect(r.fimDoAcesso).toEqual(new Date(fimTeste.getTime() + DIAS_GRACA * DIA_MS));
  });

  it("teste vencido, dentro da graça: CONTINUA liberado (graça é aviso, não bloqueio)", () => {
    const r = derivarEstadoAssinatura({
      status: "trial",
      trialEndsAt: dias(-3),
      agora: AGORA
    });
    expect(r.estado).toBe("em_graca");
    expect(r.liberado).toBe(true);
  });

  it("teste e graça esgotados: vencida e bloqueada", () => {
    const r = derivarEstadoAssinatura({
      status: "trial",
      trialEndsAt: dias(-(DIAS_GRACA + 1)),
      agora: AGORA
    });
    expect(r.estado).toBe("vencida");
    expect(r.liberado).toBe(false);
  });

  // --- Bordas: o dia do vencimento ainda vale, dos dois lados ---

  it("no instante exato do fim do teste ainda está em teste", () => {
    expect(
      derivarEstadoAssinatura({ status: "trial", trialEndsAt: AGORA, agora: AGORA }).estado
    ).toBe("em_teste");
  });

  it("no instante exato do fim da graça ainda está liberado", () => {
    const r = derivarEstadoAssinatura({
      status: "trial",
      trialEndsAt: dias(-DIAS_GRACA),
      agora: AGORA
    });
    expect(r.estado).toBe("em_graca");
    expect(r.liberado).toBe(true);
  });

  it("um milissegundo depois da graça, corta", () => {
    const r = derivarEstadoAssinatura({
      status: "trial",
      trialEndsAt: new Date(AGORA.getTime() - DIAS_GRACA * DIA_MS - 1),
      agora: AGORA
    });
    expect(r.liberado).toBe(false);
  });

  /**
   * DECISÃO DELIBERADA, não descuido: uma linha `trial` sem prazo só existe por falha nossa
   * de backfill, e cortar o lojista por um dado que NÓS não gravamos seria puni-lo por erro
   * alheio. Este é um portão de cobrança — isolamento e superfície não dependem dele.
   * Se alguém "consertar" isto para fail-closed, que seja por decisão, com este teste na mão.
   */
  it("teste SEM prazo libera (fail-open deliberado — ver 0004 risco 2)", () => {
    const r = derivarEstadoAssinatura({
      status: "trial",
      trialEndsAt: null,
      agora: AGORA
    });
    expect(r).toEqual({
      estado: "em_teste",
      liberado: true,
      fimDoAcesso: null,
      origemDoPrazo: null
    });
  });
});

describe("carveOutAtiva", () => {
  it("vale enquanto o acesso está válido", () => {
    expect(carveOutAtiva({ fimDoAcesso: dias(5), agora: AGORA })).toBe(true);
  });

  it("sobrevive ao fim do acesso pelo prazo da carve-out", () => {
    expect(
      carveOutAtiva({ fimDoAcesso: dias(-(DIAS_CARVE_OUT - 1)), agora: AGORA })
    ).toBe(true);
  });

  it("no último dia ainda vale", () => {
    expect(carveOutAtiva({ fimDoAcesso: dias(-DIAS_CARVE_OUT), agora: AGORA })).toBe(true);
  });

  it("passado o prazo, a exceção morre — é o teto que limita a cauda", () => {
    expect(
      carveOutAtiva({ fimDoAcesso: dias(-(DIAS_CARVE_OUT + 1)), agora: AGORA })
    ).toBe(false);
  });

  it("sem âncora de data não há exceção (não teria como ser limitada)", () => {
    expect(carveOutAtiva({ fimDoAcesso: null, agora: AGORA })).toBe(false);
  });
});

describe("diasAte", () => {
  it("conta por data civil, não por diferença de milissegundos", () => {
    // Datas montadas no fuso LOCAL de propósito: a regra é "dia civil de quem olha".
    // Só 2h separam os dois instantes, mas eles caem em dias diferentes ⇒ 1, não 0.
    const quase = new Date(2026, 7, 18, 23, 0);
    const amanha = new Date(2026, 7, 19, 1, 0);
    expect(diasAte(quase, amanha)).toBe(1);
  });

  it("mesmo dia = 0", () => {
    expect(diasAte(AGORA, new Date("2026-08-18T23:59:00.000Z"))).toBe(0);
  });

  it("data passada = negativo", () => {
    expect(diasAte(AGORA, dias(-2))).toBe(-2);
  });
});

/**
 * 0005 — o teto do período pago (ajuste A1 do `critique.md`).
 *
 * Sem estes casos, `status = "ativa"` liberava incondicionalmente e um `past_due` que nunca
 * termina (opção de configuração da conta do Stripe, fora do repositório) daria acesso
 * gratuito por prazo indeterminado — o bug §1 da 0004, reencarnado por outro caminho.
 */
describe("derivarEstadoAssinatura: teto do período pago (0005)", () => {
  it("assinatura paga com o período correndo: liberada, sem data-limite", () => {
    expect(
      derivarEstadoAssinatura({
        status: "ativa",
        trialEndsAt: null,
        fimDoPeriodo: dias(20),
        agora: AGORA
      })
    ).toEqual({
      estado: "ativa",
      liberado: true,
      fimDoAcesso: null,
      origemDoPrazo: null
    });
  });

  it("período vencido, dentro da graça: AINDA liberado (o Stripe pode estar retentando)", () => {
    const fimDoPeriodo = dias(-(DIAS_GRACA - 4));
    expect(
      derivarEstadoAssinatura({
        status: "ativa",
        trialEndsAt: null,
        fimDoPeriodo,
        agora: AGORA
      })
    ).toEqual({
      estado: "em_graca",
      liberado: true,
      fimDoAcesso: new Date(fimDoPeriodo.getTime() + DIAS_GRACA * DIA_MS),
      // 0013: a graça é a MESMA regra do teste, mas a origem não — e é ela que faz a tela
      // parar de dizer "seu teste terminou" para quem pagou.
      origemDoPrazo: "periodo_pago"
    });
  });

  it("período vencido além da graça: CORTA, mesmo com status ativa", () => {
    expect(
      derivarEstadoAssinatura({
        status: "ativa",
        trialEndsAt: null,
        fimDoPeriodo: dias(-(DIAS_GRACA + 1)),
        agora: AGORA
      })
    ).toMatchObject({ estado: "vencida", liberado: false });
  });

  it("a borda exata do teto ainda libera (graça é inclusiva, como no teste)", () => {
    expect(
      derivarEstadoAssinatura({
        status: "ativa",
        trialEndsAt: null,
        fimDoPeriodo: dias(-DIAS_GRACA),
        agora: AGORA
      })
    ).toMatchObject({ estado: "em_graca", liberado: true });
  });

  /**
   * A propriedade que faz o teto ser seguro de ligar: o caminho saudável nunca encosta nele.
   * Toda renovação bem-sucedida empurra `fimDoPeriodo` para frente por webhook.
   */
  it("renovação empurra o prazo e o teto não morde", () => {
    const renovado = derivarEstadoAssinatura({
      status: "ativa",
      trialEndsAt: null,
      fimDoPeriodo: dias(30),
      agora: AGORA
    });
    expect(renovado).toMatchObject({ estado: "ativa", liberado: true });
  });

  it("chamada sem `fimDoPeriodo` (assinaturas da 0004) segue com o comportamento antigo", () => {
    expect(
      derivarEstadoAssinatura({ status: "ativa", trialEndsAt: null, agora: AGORA })
    ).toEqual({
      estado: "ativa",
      liberado: true,
      fimDoAcesso: null,
      origemDoPrazo: null
    });
  });
});

/**
 * 0005 — a âncora da carve-out para quem PAGOU e cancelou.
 *
 * Antes disso, `cancelada` devolvia `fimDoAcesso: null` e `carveOutAtiva` recusava por falta de
 * âncora: o cliente que pagou meses perdia os lembretes das reservas já marcadas no ato, e era
 * tratado pior do que o que só usou o teste. Era a dívida que a 0004 deixou nomeada.
 */
describe("carve-out de assinatura encerrada (0005)", () => {
  it("cancelada COM período pago: a âncora existe e a carve-out vale", () => {
    const fimDoPeriodo = dias(-10);
    const situacao = derivarEstadoAssinatura({
      status: "cancelada",
      trialEndsAt: null,
      fimDoPeriodo,
      agora: AGORA
    });

    expect(situacao).toEqual({
      estado: "encerrada",
      liberado: false,
      fimDoAcesso: fimDoPeriodo,
      // ⚠️ 0013: `null`, e não "periodo_pago". A data aqui é ÂNCORA DE CARVE-OUT, não prazo
      // corrente — ver `origemDoPrazo` em `SituacaoAssinatura`. O teste abaixo é o que prova
      // que os dois papéis da data continuam separados.
      origemDoPrazo: null
    });
    expect(carveOutAtiva({ fimDoAcesso: situacao.fimDoAcesso, agora: AGORA })).toBe(true);
  });

  it("e ela expira nos mesmos 90 dias — o teto continua valendo", () => {
    const situacao = derivarEstadoAssinatura({
      status: "cancelada",
      trialEndsAt: null,
      fimDoPeriodo: dias(-(DIAS_CARVE_OUT + 1)),
      agora: AGORA
    });

    expect(carveOutAtiva({ fimDoAcesso: situacao.fimDoAcesso, agora: AGORA })).toBe(false);
  });

  it("cancelada SEM período pago: sem âncora, carve-out desligada (comportamento de hoje)", () => {
    const situacao = derivarEstadoAssinatura({
      status: "cancelada",
      trialEndsAt: dias(-30),
      agora: AGORA
    });

    expect(situacao.fimDoAcesso).toBeNull();
    expect(carveOutAtiva({ fimDoAcesso: situacao.fimDoAcesso, agora: AGORA })).toBe(false);
  });
});

describe("traduzirStatusStripe (0005)", () => {
  it.each([
    ["active", "ativa"],
    ["trialing", "ativa"],
    ["past_due", "ativa"],
    ["unpaid", "cancelada"],
    ["canceled", "cancelada"],
    ["incomplete_expired", "cancelada"],
    ["paused", "cancelada"]
  ] as const)("%s ⇒ %s", (stripe, nosso) => {
    expect(traduzirStatusStripe(stripe)).toBe(nosso);
  });

  it("`past_due` mantém o acesso: quem retenta é o Stripe, e o teto do período já limita", () => {
    expect(traduzirStatusStripe("past_due")).toBe("ativa");
  });

  it("`incomplete` não mexe no acesso — checkout começado não é checkout pago", () => {
    expect(traduzirStatusStripe("incomplete")).toBeNull();
  });

  /**
   * INVARIANTE 2: `suspensa` é o freio de PLATAFORMA (abuso), escrito por operação. Um webhook
   * de cobrança capaz de suspender tenant seria alavanca de moderação nas mãos do gateway.
   */
  it("nenhum status do Stripe alcança `suspensa`", () => {
    expect(Object.values(STATUS_STRIPE)).not.toContain("suspensa");
  });

  it("status desconhecido não mexe no acesso (fail-safe para o lojista)", () => {
    expect(traduzirStatusStripe("algo_que_o_stripe_inventou")).toBeNull();
  });
});

/**
 * 0013 — a ORIGEM do prazo.
 *
 * O bug que originou esta suíte: o `demo` renovou no Stripe, o webhook da renovação nunca foi
 * entregue, o `fimDoPeriodo` congelou no passado, o teto do A1 disparou — e o painel disse ao
 * lojista PAGANTE que o **teste** dele tinha acabado. A regra estava certa; a linguagem é que
 * era compartilhada indevidamente.
 *
 * Estes testes travam a metade que o contrato passa a carregar: qual dos dois prazos está
 * correndo. Nenhum comportamento depende dela — só a cópia.
 */
describe("origemDoPrazo (0013)", () => {
  it("graça de TESTE diz 'teste'", () => {
    const situacao = derivarEstadoAssinatura({
      status: "trial",
      trialEndsAt: dias(-1),
      agora: AGORA
    });
    expect(situacao).toMatchObject({ estado: "em_graca", origemDoPrazo: "teste" });
  });

  it("graça de PERÍODO PAGO diz 'periodo_pago' — é o caso do `demo`", () => {
    const situacao = derivarEstadoAssinatura({
      status: "ativa",
      // ⚠️ `null` de propósito: o `demo` NUNCA teve teste. Se a tela inferisse a origem de
      // `trialEndsAt !== null`, acertaria aqui por acidente — e erraria no tenant que testou
      // e depois assinou (que tem os dois preenchidos). Ver o caso logo abaixo.
      trialEndsAt: null,
      fimDoPeriodo: dias(-1),
      agora: AGORA
    });
    expect(situacao).toMatchObject({ estado: "em_graca", origemDoPrazo: "periodo_pago" });
  });

  /**
   * ⚠️ O contraexemplo que derruba o atalho `trialEndsAt !== null`, com um tenant REAL por trás
   * (`consultorio-dentario-2`, que testou em agosto e assinou no mesmo dia): assinatura paga,
   * `trialEndsAt` preenchido, e o prazo que está correndo é o do PERÍODO, não o do teste.
   */
  it("quem testou e DEPOIS assinou: o prazo corrente é o do período, não o do teste", () => {
    const situacao = derivarEstadoAssinatura({
      status: "ativa",
      trialEndsAt: dias(-30),
      fimDoPeriodo: dias(-2),
      agora: AGORA
    });
    expect(situacao.origemDoPrazo).toBe("periodo_pago");
  });

  it.each([
    ["teste", { status: "trial" as const, trialEndsAt: dias(-(DIAS_GRACA + 1)) }],
    [
      "periodo_pago",
      {
        status: "ativa" as const,
        trialEndsAt: null,
        fimDoPeriodo: dias(-(DIAS_GRACA + 1))
      }
    ]
  ])("`vencida` também carrega a origem (%s)", (origem, entrada) => {
    const situacao = derivarEstadoAssinatura({ ...entrada, agora: AGORA });
    expect(situacao).toMatchObject({ estado: "vencida", origemDoPrazo: origem });
  });

  it("sem prazo correndo (paga em dia, teste sem data) ⇒ null", () => {
    expect(
      derivarEstadoAssinatura({ status: "ativa", trialEndsAt: null, agora: AGORA })
        .origemDoPrazo
    ).toBeNull();
    expect(
      derivarEstadoAssinatura({ status: "trial", trialEndsAt: null, agora: AGORA })
        .origemDoPrazo
    ).toBeNull();
  });

  /**
   * `encerrada` tem `fimDoAcesso` e mesmo assim não tem origem — e os três sabores explicam
   * por quê. O webhook grava `fimDoPeriodo` INCONDICIONALMENTE (`...(status ? { status } : {})`
   * contra `fimDoPeriodo: fimDoPeriodoDe(...)`), então a âncora aparece em casos onde ninguém
   * pagou nada. Rotulá-la "período pago" seria mentir sobre dinheiro.
   */
  it.each([
    ["cancelou depois de pagar", "cancelada" as const],
    ["suspenso pela plataforma (freio de abuso, não de cobrança)", "suspensa" as const]
  ])("`encerrada` (%s) ⇒ null, porque a data ali é âncora de carve-out", (_caso, status) => {
    const fimDoPeriodo = dias(-3);
    const situacao = derivarEstadoAssinatura({
      status,
      trialEndsAt: null,
      fimDoPeriodo,
      agora: AGORA
    });

    expect(situacao).toMatchObject({ estado: "encerrada", origemDoPrazo: null });
    // A âncora continua fazendo o trabalho dela — separar os dois papéis da data é o ponto.
    expect(situacao.fimDoAcesso).toEqual(fimDoPeriodo);
    expect(carveOutAtiva({ fimDoAcesso: situacao.fimDoAcesso, agora: AGORA })).toBe(true);
  });

  it("checkout abandonado que expirou: âncora sem ninguém ter pagado ⇒ null", () => {
    // `incomplete` não muda o `status` (traduz para null) mas o webhook JÁ gravou o
    // `fimDoPeriodo`; depois `incomplete_expired ⇒ cancelada`. Resultado: `encerrada` com
    // âncora, de um tenant que nunca pagou um centavo.
    const situacao = derivarEstadoAssinatura({
      status: "cancelada",
      trialEndsAt: null,
      fimDoPeriodo: dias(-10),
      agora: AGORA
    });
    expect(situacao.origemDoPrazo).toBeNull();
  });

  /**
   * A INVARIANTE do campo, varrida sobre todas as combinações que a regra aceita em vez de um
   * exemplo escolhido a dedo: se há graça ou vencimento, há um prazo — e portanto uma origem.
   * Se algum dia alguém produzir `em_graca` fora de `graca()`, é aqui que estoura.
   */
  it("INVARIANTE: em_graca|vencida ⇒ origemDoPrazo nunca é null", () => {
    const status = ["trial", "ativa", "suspensa", "cancelada"] as const;
    const prazos = [null, dias(-(DIAS_GRACA + 1)), dias(-1), dias(1), dias(30)];

    for (const s of status) {
      for (const trialEndsAt of prazos) {
        for (const fimDoPeriodo of prazos) {
          const situacao = derivarEstadoAssinatura({
            status: s,
            trialEndsAt,
            fimDoPeriodo,
            agora: AGORA
          });

          if (situacao.estado === "em_graca" || situacao.estado === "vencida") {
            expect(situacao.origemDoPrazo).not.toBeNull();
          }
          // O outro lado da bicondicional: origem definida ⇒ existe prazo correndo.
          if (situacao.origemDoPrazo !== null) {
            expect(situacao.fimDoAcesso).not.toBeNull();
          }
        }
      }
    }
  });
});

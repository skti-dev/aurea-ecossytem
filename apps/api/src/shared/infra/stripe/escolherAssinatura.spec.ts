import { describe, expect, it } from "vitest";
import type Stripe from "stripe";
import { carimboDaResposta, escolherAssinatura, STATUS_VIVOS } from "./StripeClient";

/**
 * 0013 — a escolha da assinatura quando NÃO temos o `stripeSubscriptionId`.
 *
 * Este é o ponto mais perigoso da fatia A, e os testes abaixo nascem de cenários concretos que
 * o `invariantes-guard` construiu contra a primeira versão do plano. Cada um deles produzia uma
 * escrita errada — e escrita errada aqui não é "dado velho na tela": é entitlement concedido
 * pelo módulo errado, ou uma superfície ANÔNIMA mudando de comportamento.
 *
 * A regra de fundo é a mesma de `resolverAlvo` no webhook: **recusar, nunca adivinhar**.
 */

const AGORA = Math.floor(Date.parse("2026-09-24T12:00:00Z") / 1000);

function sub(over: Partial<Stripe.Subscription> = {}): Stripe.Subscription {
  return {
    id: "sub_x",
    status: "active",
    created: AGORA,
    metadata: {},
    ...over
  } as Stripe.Subscription;
}

describe("escolherAssinatura (0013)", () => {
  it("lista vazia ou só com mortas ⇒ null (não é erro: é 'nada a ressincronizar')", () => {
    expect(escolherAssinatura([], "agendamento")).toBeNull();
    expect(
      escolherAssinatura(
        [sub({ id: "sub_morta", status: "canceled" })],
        "agendamento"
      )
    ).toBeNull();
  });

  /**
   * O cenário que quebraria a feature de forma permanente: gravar o `sub_…` do checkout
   * abandonado faz o caminho rápido (`retrieve`) seguir a assinatura fantasma daí em diante, e
   * a `active` de verdade nunca mais é lida.
   */
  it("ignora o checkout abandonado, mesmo sendo o mais RECENTE", () => {
    const escolhida = escolherAssinatura(
      [
        sub({ id: "sub_boa", status: "active", created: AGORA - 30 * 86400 }),
        sub({ id: "sub_abandonada", status: "incomplete", created: AGORA - 600 })
      ],
      "agendamento"
    );

    expect(escolhida?.id).toBe("sub_boa");
  });

  /**
   * ⚠️ A divergência deliberada com `STATUS_VIVOS`: `incomplete` está lá (o checkout precisa
   * barrar, para não cobrar duas vezes) e NÃO é candidata aqui (nunca houve acesso por essa
   * via). Se alguém um dia "arrumar" isso reusando a lista, este teste estoura.
   */
  it("`incomplete` é vivo para o checkout e inexistente para a ressincronização", () => {
    expect(STATUS_VIVOS).toContain("incomplete");
    expect(
      escolherAssinatura([sub({ status: "incomplete" })], "agendamento")
    ).toBeNull();
  });

  /**
   * Escolher uma assinatura morta gravaria o `fimDoPeriodo` dela — que é a ÂNCORA DA
   * CARVE-OUT. Isso reabriria (ou fecharia) as rotas anônimas de self-service do
   * consumidor-final a partir de um `GET` do painel. É a única forma de esta feature tocar a
   * superfície pública, e ela está fechada aqui.
   */
  it.each(["canceled", "unpaid", "incomplete_expired"] as const)(
    "descarta `%s` — o `fimDoPeriodo` dela é âncora de carve-out, não verdade corrente",
    (status) => {
      expect(escolherAssinatura([sub({ status })], "agendamento")).toBeNull();
    }
  );

  /**
   * ⚠️ Os dois casos de desempate carregam `metadata` de propósito. Sem ela, duas candidatas
   * caem na regra de ambiguidade (`null`) antes de qualquer desempate — como aconteceu na
   * primeira escrita destes testes. Que a recusa vença a prioridade é o comportamento certo:
   * o desempate só existe DEPOIS de saber que as candidatas são do módulo certo.
   */
  const doModulo = (over: Partial<Stripe.Subscription>) =>
    sub({ metadata: { moduleKey: "agendamento" }, ...over });

  it("prefere `active` a `past_due`, mesmo a `past_due` sendo mais recente", () => {
    const escolhida = escolherAssinatura(
      [
        doModulo({ id: "sub_atrasada", status: "past_due", created: AGORA }),
        doModulo({ id: "sub_ok", status: "active", created: AGORA - 86400 })
      ],
      "agendamento"
    );

    expect(escolhida?.id).toBe("sub_ok");
  });

  it("entre iguais, a mais recente", () => {
    const escolhida = escolherAssinatura(
      [
        doModulo({ id: "sub_velha", created: AGORA - 86400 }),
        doModulo({ id: "sub_nova", created: AGORA })
      ],
      "agendamento"
    );

    expect(escolhida?.id).toBe("sub_nova");
  });

  describe("metadata.moduleKey — o discriminador do 2º módulo", () => {
    it("com metadata, escolhe a do módulo pedido", () => {
      const escolhida = escolherAssinatura(
        [
          sub({ id: "sub_outro", metadata: { moduleKey: "fidelidade" }, created: AGORA }),
          sub({
            id: "sub_certa",
            metadata: { moduleKey: "agendamento" },
            created: AGORA - 86400
          })
        ],
        "agendamento"
      );

      expect(escolhida?.id).toBe("sub_certa");
    });

    it("assinatura de OUTRO módulo, sozinha, não é escolhida", () => {
      expect(
        escolherAssinatura(
          [sub({ metadata: { moduleKey: "fidelidade" } })],
          "agendamento"
        )
      ).toBeNull();
    });

    /**
     * Assinaturas criadas fora do nosso checkout (dashboard, migração, anteriores à 0005) não
     * têm metadata. Aceitá-las quando há só uma candidata é pragmático — é o caso do tenant de
     * um módulo só, que é todo mundo hoje.
     */
    it("sem metadata e candidata ÚNICA: aceita", () => {
      const escolhida = escolherAssinatura([sub({ id: "sub_legada" })], "agendamento");
      expect(escolhida?.id).toBe("sub_legada");
    });

    /**
     * ⚠️ O cenário do `invariantes-guard` (V1.3/V2.2): duas vivas sem metadata, uma delas de
     * outro módulo. Escolher a mais recente casaria a linha de `agendamento` com a assinatura
     * de `fidelidade` — e o entitlement de um módulo passaria a ser concedido pelo pagamento
     * de outro. Pior: quando o webhook legítimo da outra chegasse, bateria no `@unique` global.
     */
    it("sem metadata e MAIS DE UMA candidata: recusa em vez de adivinhar", () => {
      expect(
        escolherAssinatura(
          [
            sub({ id: "sub_a", created: AGORA }),
            sub({ id: "sub_b", created: AGORA - 86400 })
          ],
          "agendamento"
        )
      ).toBeNull();
    });

    it("havendo a do módulo, a sem-metadata não compete", () => {
      const escolhida = escolherAssinatura(
        [
          sub({ id: "sub_sem_meta", created: AGORA }),
          sub({
            id: "sub_do_modulo",
            metadata: { moduleKey: "agendamento" },
            created: AGORA - 86400
          })
        ],
        "agendamento"
      );

      expect(escolhida?.id).toBe("sub_do_modulo");
    });
  });
});

describe("carimboDaResposta (0013)", () => {
  const ENVIO = Date.parse("2026-09-24T12:00:00.437Z");

  it("usa o relógio do STRIPE (header `date`), truncado a segundos", () => {
    const carimbo = carimboDaResposta(
      { lastResponse: { headers: { date: "Thu, 24 Sep 2026 11:59:58 GMT" } } },
      ENVIO
    );

    expect(carimbo).toBe(Math.floor(Date.parse("2026-09-24T11:59:58Z") / 1000));
  });

  /**
   * O truncamento é o que preserva a tolerância de empate de `foraDeOrdem`. Com
   * milissegundos, um evento nascido no MESMO segundo do carimbo seria descartado — e seriam
   * eventos reais morrendo em silêncio.
   */
  it("nunca devolve milissegundos", () => {
    const carimbo = carimboDaResposta({ lastResponse: { headers: {} } }, ENVIO);
    expect(carimbo * 1000).toBe(Math.floor(ENVIO / 1000) * 1000);
    expect(carimbo * 1000).toBeLessThan(ENVIO);
  });

  it.each([
    ["sem header", { lastResponse: { headers: {} } }],
    ["header ilegível", { lastResponse: { headers: { date: "ontem à tarde" } } }],
    ["sem lastResponse", {}]
  ])("fallback (%s): o instante do ENVIO, nunca o da chegada", (_caso, resposta) => {
    expect(carimboDaResposta(resposta, ENVIO)).toBe(Math.floor(ENVIO / 1000));
  });
});

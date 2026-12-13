import "reflect-metadata";
import { describe, it, expect } from "vitest";
import type { Router } from "express";

import { stripeWebhookRoutes } from "./webhookRoutes";
import { rateLimitWebhook } from "./http/rateLimitWebhook";

/**
 * GUARDA DA SUPERFÍCIE PÚBLICA DO WEBHOOK (0005) — invariante 3.
 *
 * Mesmo espírito do ajuste A3 da 0004 (`publicRoutes.gate.spec.ts`), pelo mesmo motivo. O
 * risco que este teste fecha NÃO é a rota de hoje — é a erosão de amanhã: alguém adiciona um
 * endpoint aqui (um "health do billing", um reprocessador manual, um receptor de outro
 * gateway) e a superfície pública anônima que escreve estado de COBRANÇA cresce sem
 * rate-limit ou sem verificação de assinatura, e ninguém percebe.
 *
 * Por isso ele percorre o STACK REAL do router em vez de conferir uma lista escrita à mão:
 * lista documenta, stack guarda.
 *
 * ⚠️ Diferença deliberada em relação ao guarda da 0004: lá os portões são reconhecidos pelo
 * NOME da função (`ensureEntitlement` devolve uma função nomeada de propósito). Aqui isso não
 * serviria — o middleware do `express-rate-limit` é anônimo, e um teste que casasse por nome
 * ou passaria a valer nada, ou dependeria de um detalhe interno da biblioteca. A comparação é
 * por IDENTIDADE de referência, que é exata e não depende de nome nenhum.
 */

/** Nome do handler do webhook — é ele que verifica a assinatura antes de tocar no banco. */
const HANDLER_VERIFICADO = "webhookStripe";

interface CamadaRota {
  route?: {
    path: string;
    methods: Record<string, boolean>;
    stack: { name: string; handle: unknown }[];
  };
}

function rotasDoRouter(router: Router) {
  return (router.stack as unknown as CamadaRota[])
    .filter((camada) => camada.route)
    .map((camada) => {
      const route = camada.route!;
      const metodo = Object.keys(route.methods)[0]!.toUpperCase();
      return {
        assinatura: `${metodo} ${route.path}`,
        nomes: route.stack.map((m) => m.name),
        handles: route.stack.map((m) => m.handle)
      };
    });
}

const rotas = rotasDoRouter(stripeWebhookRoutes);

describe("Webhook do Stripe: guarda do endurecimento (0005)", () => {
  it("o router expõe rotas (o teste não passa por vacuidade)", () => {
    expect(rotas.length).toBeGreaterThan(0);
  });

  it("TODA rota tem o rate-limit do webhook", () => {
    const semLimite = rotas
      .filter((r) => !r.handles.includes(rateLimitWebhook))
      .map((r) => r.assinatura);

    expect(semLimite).toEqual([]);
  });

  /**
   * A verificação de assinatura é a autenticação REAL desta superfície. Uma rota nova que não
   * passe pelo handler verificado estaria aceitando corpo anônimo não autenticado — e é o
   * único jeito de escrever cobrança sem credencial nenhuma.
   */
  it("TODA rota passa pelo handler que verifica a assinatura", () => {
    const semVerificacao = rotas
      .filter((r) => !r.nomes.includes(HANDLER_VERIFICADO))
      .map((r) => r.assinatura);

    expect(semVerificacao).toEqual([]);
  });

  it("o rate-limit vem ANTES do handler (não adianta limitar depois de trabalhar)", () => {
    for (const rota of rotas) {
      expect(rota.handles.indexOf(rateLimitWebhook)).toBeLessThan(
        rota.nomes.indexOf(HANDLER_VERIFICADO)
      );
    }
  });

  /**
   * O webhook é POST por natureza. Um GET aqui seria alcançável por navegação e por prefetch
   * de navegador — e não teria como carregar assinatura válida.
   */
  it("não existe rota de LEITURA nesta superfície", () => {
    expect(rotas.filter((r) => r.assinatura.startsWith("GET"))).toEqual([]);
  });
});

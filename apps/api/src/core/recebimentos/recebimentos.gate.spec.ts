import "reflect-metadata";
import { describe, it, expect, vi } from "vitest";
import type { Router } from "express";

vi.hoisted(() => {
  process.env.STRIPE_SECRET_KEY = "sk_test_0020_gate";
});

import { recebimentosRoutes } from "./routes";
import { stripeConnectWebhookRoutes } from "./webhookRoutes";
import {
  rateLimitCadastroRecebimento,
  rateLimitConfirmarVinculo,
  rateLimitIniciarVinculo,
  rateLimitRecebimentos
} from "./http/rateLimitRecebimentos";
import { rateLimitWebhookConnect } from "./http/rateLimitWebhookConnect";
import { ensureAuthenticated } from "../../shared/http/middlewares/ensureAuthenticated";
import { withTenant } from "../../shared/http/middlewares/withTenant";

/**
 * GUARDAS ESTRUTURAIS da core/0020 — percorrem o STACK REAL dos routers (lista documenta, stack
 * guarda). Comparação por IDENTIDADE onde a função é importável, e por NOME onde ela é fabricada
 * (`ensurePapel(...)` devolve `exigirPapel`; `ensureEntitlement(...)` devolve `portaoEntitlement`).
 */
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

describe("[core/0020] rotas privadas de recebimentos", () => {
  const rotas = rotasDoRouter(recebimentosRoutes);
  const rota = (assinatura: string) => rotas.find((r) => r.assinatura === assinatura)!;

  it("expõe exatamente GET /, POST /cadastro e as duas do vínculo (core/0041)", () => {
    expect(rotas.map((r) => r.assinatura).sort()).toEqual([
      "GET /",
      "POST /cadastro",
      "POST /vinculo",
      "POST /vinculo/confirmar"
    ]);
  });

  it.each([
    ["POST /vinculo", rateLimitIniciarVinculo],
    ["POST /vinculo/confirmar", rateLimitConfirmarVinculo]
  ])("%s (core/0041): pilha EXATA autenticar → tenant → papel (owner) → limitador da rota → handler", (assinatura, limite) => {
    const { handles, nomes } = rota(assinatura);
    expect(handles[0]).toBe(ensureAuthenticated);
    expect(handles[1]).toBe(withTenant);
    expect(nomes[2]).toBe("exigirPapel");
    expect(handles[3]).toBe(limite);
    expect(handles).toHaveLength(5);
  });

  it("os dois limitadores do vínculo são instâncias SEPARADAS (cancelar várias vezes não trava o confirmar)", () => {
    expect(rateLimitIniciarVinculo).not.toBe(rateLimitConfirmarVinculo);
  });

  it("GET: ensureAuthenticated → withTenant → rateLimitRecebimentos → handler", () => {
    const { handles } = rota("GET /");
    expect(handles.slice(0, 3)).toEqual([ensureAuthenticated, withTenant, rateLimitRecebimentos]);
    expect(handles).toHaveLength(4);
  });

  it("POST: ensureAuthenticated → withTenant → ensurePapel(owner) → rateLimitCadastroRecebimento → handler", () => {
    const { handles, nomes } = rota("POST /cadastro");
    expect(handles[0]).toBe(ensureAuthenticated);
    expect(handles[1]).toBe(withTenant);
    expect(nomes[2]).toBe("exigirPapel");
    expect(handles[3]).toBe(rateLimitCadastroRecebimento);
    expect(handles).toHaveLength(5);
  });

  /**
   * ⚠️ AUSÊNCIA DECLARADA, e travada: a conta é do ESTABELECIMENTO, não de um módulo (spec 0020
   * § Invariantes 2 e o docstring de `routes.ts`). Quem acrescentar o portão "por segurança"
   * quebra este teste — e o de comportamento em `recebimentos.http.spec.ts` — e precisa ler a
   * justificativa antes de mudar a decisão.
   */
  it("NENHUMA rota passa por ensureEntitlement", () => {
    for (const r of rotas) {
      expect(r.nomes).not.toContain("portaoEntitlement");
      expect(r.nomes).not.toContain("ensureEntitlement");
    }
  });
});

describe("[core/0020] webhook Connect — irmão do guarda da 0005", () => {
  const rotas = rotasDoRouter(stripeConnectWebhookRoutes);
  const HANDLER_VERIFICADO = "webhookStripeConnect";

  it("o router expõe rotas (sem vacuidade)", () => {
    expect(rotas.length).toBeGreaterThan(0);
  });

  it("TODA rota tem o rate-limit do webhook Connect", () => {
    expect(rotas.filter((r) => !r.handles.includes(rateLimitWebhookConnect)).map((r) => r.assinatura)).toEqual([]);
  });

  it("TODA rota passa pelo handler que verifica a assinatura", () => {
    expect(rotas.filter((r) => !r.nomes.includes(HANDLER_VERIFICADO)).map((r) => r.assinatura)).toEqual([]);
  });

  it("o rate-limit vem ANTES do handler", () => {
    for (const r of rotas) {
      expect(r.handles.indexOf(rateLimitWebhookConnect)).toBeLessThan(r.nomes.indexOf(HANDLER_VERIFICADO));
    }
  });

  it("não existe rota de LEITURA nesta superfície", () => {
    expect(rotas.filter((r) => r.assinatura.startsWith("GET"))).toEqual([]);
  });
});

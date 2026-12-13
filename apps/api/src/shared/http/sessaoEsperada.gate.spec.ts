import "reflect-metadata";
import type { Router } from "express";
import { describe, expect, it } from "vitest";
import { routes } from "./routes";
import { authRoutes } from "../../core/auth/routes";
import { subscriptionsRoutes } from "../../core/subscriptions/routes";
import { estabelecimentoRoutes } from "../../core/tenants/routes";
import { recebimentosRoutes } from "../../core/recebimentos/routes";
import { agendamentoRoutes } from "../../modules/agendamento/routes";
import {
  ensureAuthenticated,
  ensureAuthenticatedSemSessaoEsperada
} from "./middlewares/ensureAuthenticated";

/**
 * Guardas ESTRUTURAIS da sessão esperada (core/0018), lidas da PILHA REAL dos routers — por
 * identidade de função, não por texto: um import com alias ou uma rota nova não escapam.
 *
 * - **G-api1:** a variante que NÃO confere (`ensureAuthenticatedSemSessaoEsperada`) só existe no
 *   `GET /auth/me`, a porta de reconciliação. Em qualquer outra rota, ela reabriria a janela em
 *   que a tela de A grava no tenant de B.
 * - **G-api2:** toda rota dos routers privados do assinante passa pelo `ensureAuthenticated` (o que
 *   confere), seja no `router.use` do módulo, seja na própria rota.
 */

interface Camada {
  name: string;
  handle: unknown;
  route?: { path: string; methods: Record<string, boolean>; stack: Camada[] };
}

interface RotaMontada {
  router: Router;
  metodos: string[];
  caminho: string;
  /** Os `router.use` antes dela, dos ancestrais para baixo, e depois a pilha da própria rota. */
  cadeia: unknown[];
}

function ehRouter(handle: unknown): handle is Router {
  return typeof handle === "function" && Array.isArray((handle as { stack?: unknown }).stack);
}

/** Todas as rotas alcançáveis a partir de `router`, com a cadeia de middlewares de cada uma. */
function rotasDe(router: Router, herdada: unknown[] = []): RotaMontada[] {
  const saida: RotaMontada[] = [];
  const cadeia = [...herdada];
  for (const camada of router.stack as unknown as Camada[]) {
    if (camada.route) {
      saida.push({
        router,
        metodos: Object.keys(camada.route.methods),
        caminho: camada.route.path,
        cadeia: [...cadeia, ...camada.route.stack.map((m) => m.handle)]
      });
    } else if (ehRouter(camada.handle)) {
      saida.push(...rotasDe(camada.handle, cadeia));
    } else {
      cadeia.push(camada.handle);
    }
  }
  return saida;
}

const todas = rotasDe(routes);

describe("o varredor", () => {
  it("enxerga as rotas dos routers privados e o `/me` (não passa por vacuidade)", () => {
    for (const r of [authRoutes, subscriptionsRoutes, estabelecimentoRoutes, agendamentoRoutes]) {
      expect(todas.some((rota) => rota.router === r)).toBe(true);
    }
    expect(todas.length).toBeGreaterThan(30);
  });
});

describe("G-api1 — a variante sem conferência só no `GET /auth/me`", () => {
  it("exatamente uma rota a usa, e é o `/me`", () => {
    const usam = todas.filter((r) => r.cadeia.includes(ensureAuthenticatedSemSessaoEsperada));

    expect(usam.map((r) => `${r.metodos.join(",")} ${r.caminho}`)).toEqual(["get /me"]);
    expect(usam[0]?.router).toBe(authRoutes);
  });

  it("o `/me` não passa TAMBÉM pelo que confere (senão a porta de reconciliação fecha)", () => {
    const me = todas.find((r) => r.router === authRoutes && r.caminho === "/me");
    expect(me?.cadeia).not.toContain(ensureAuthenticated);
  });
});

describe("G-api2 — toda rota privada do assinante confere a sessão esperada", () => {
  it.each([
    ["/assinatura", subscriptionsRoutes],
    ["/estabelecimento", estabelecimentoRoutes],
    // core/0041: o vínculo da conta Stripe entrou aqui (a conta de recebimento estava fora desta lista).
    ["/recebimentos", recebimentosRoutes],
    ["/modules/agendamento", agendamentoRoutes]
  ])("%s: toda rota tem o `ensureAuthenticated`", (_prefixo, router) => {
    const doRouter = todas.filter((r) => r.router === router);

    expect(doRouter.length).toBeGreaterThan(0);
    const sem = doRouter.filter((r) => !r.cadeia.includes(ensureAuthenticated));
    expect(sem.map((r) => `${r.metodos.join(",")} ${r.caminho}`)).toEqual([]);
  });

  it("o `ensureAuthenticated` vem antes de qualquer outro middleware nomeado da rota", () => {
    // O 409 tem de sair antes do `withTenant`/`ensurePapel`/`ensureEntitlement`/limiters que
    // dependem de `req.user` — e ele só existe depois do `ensureAuthenticated`.
    for (const rota of todas.filter((r) => r.cadeia.includes(ensureAuthenticated))) {
      const i = rota.cadeia.indexOf(ensureAuthenticated);
      const nomes = rota.cadeia.slice(0, i).map((h) => (h as { name?: string }).name);
      expect(nomes).not.toContain("withTenant");
      expect(nomes).not.toContain("exigirPapel");
    }
  });
});

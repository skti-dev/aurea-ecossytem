import "reflect-metadata";
import type { Router } from "express";
import { describe, expect, it } from "vitest";
import { createApp } from "../../app";
import { routes } from "./routes";
import { errorHandler } from "./errorHandler";
import { corsPorOrigem } from "./cors";
import { exigeCabecalhoProprio } from "./middlewares/exigeCabecalhoProprio";
import { stripeWebhookRoutes } from "../../core/billing/webhookRoutes";
import { stripeConnectWebhookRoutes } from "../../core/recebimentos/webhookRoutes";

/**
 * Gate de stack do CSRF de requisição simples (core/0034, #158).
 *
 * O `exigeCabecalhoProprio` é UM filtro global, e a garantia é a POSIÇÃO dele na pilha do app: tudo
 * que vem depois passa por ele; o que vem antes, não. Este gate lê a pilha REAL do `createApp()` — por
 * `name` da camada (medidos na express 4.22) e, nos routers, pela identidade da `stack` — e prende:
 *
 * - **G1:** o filtro aparece exatamente uma vez no app e em nenhum router (a regra é única).
 * - **G2:** a ordem `corsPorOrigem` < webhooks < filtro < `jsonParser` < `cookieParser` < `routes` <
 *   `errorHandler`.
 * - **G3:** antes do filtro só há uma lista FECHADA — infraestrutura e as quatro camadas dos webhooks do
 *   Stripe (que não recebem cookie). Uma rota montada antes dele quebra aqui.
 * - **G4:** o `errorHandler` é a única camada de 4 argumentos no app e nos routers. Um middleware de erro
 *   que chamasse `next()` sem erro retomaria a cadeia DEPOIS do 403 (A1 do guard).
 *
 * ⚠️ Por que não `camada.handle === função`: o `express-async-errors` (importado pelo `app.ts`) embrulha
 * todo handle num `newFn` ao montar. O `name` da camada é lido ANTES do embrulho, e o embrulho copia as
 * propriedades do original — a `stack` de um router continua o mesmo array.
 *
 * O app é montado COM `desligando` para a camada anônima do `Connection: close` (core/0024) entrar na
 * pilha e na lista fechada.
 */

interface Camada {
  name: string;
  handle: ((...args: unknown[]) => unknown) & { stack?: unknown };
  regexp?: RegExp;
  route?: { path: string; stack: Camada[] };
}

const app = createApp({ desligando: () => false });
const pilha = (app as unknown as { _router: { stack: Camada[] } })._router.stack;

function ehRouter(handle: unknown): handle is Router {
  return typeof handle === "function" && Array.isArray((handle as { stack?: unknown }).stack);
}

/** Toda camada alcançável a partir de uma pilha: as dos routers e as das rotas, recursivamente. */
function todasAsCamadas(stack: Camada[]): Camada[] {
  const saida: Camada[] = [];
  for (const camada of stack) {
    saida.push(camada);
    if (camada.route) saida.push(...todasAsCamadas(camada.route.stack));
    else if (ehRouter(camada.handle)) {
      saida.push(...todasAsCamadas((camada.handle as unknown as { stack: Camada[] }).stack));
    }
  }
  return saida;
}

const indice = (achar: (c: Camada) => boolean): number => pilha.findIndex(achar);

/** A camada é esta função? (pelo `name` — ver o docblock). */
const eh = (fn: { name: string }) => (c: Camada): boolean => c.name === fn.name;

/** A camada é este router? (pela `stack`, que o embrulho copia por referência). */
const ehOProprio = (router: unknown) => (c: Camada): boolean =>
  ehRouter(c.handle) && (c.handle as unknown as { stack: unknown }).stack === (router as { stack: unknown }).stack;

/** Montada sob `/webhooks/stripe*` — e não em `/`, que casa qualquer caminho. */
const ehWebhook = (c: Camada): boolean =>
  !!c.regexp &&
  !c.regexp.test("/") &&
  (c.regexp.test("/webhooks/stripe") || c.regexp.test("/webhooks/stripe-connect"));

it("os nomes são únicos o bastante para a comparação por `name`", () => {
  expect(exigeCabecalhoProprio.name).toBe("exigeCabecalhoProprio");
  expect(corsPorOrigem.name).toBe("corsPorOrigem");
  expect(errorHandler.name).toBe("errorHandler");
});

describe("G1 — um filtro só, no app", () => {
  it("aparece exatamente uma vez na pilha do app", () => {
    expect(pilha.filter(eh(exigeCabecalhoProprio))).toHaveLength(1);
  });

  it("nenhum router o monta de novo", () => {
    const dentro = pilha
      .filter((c) => ehRouter(c.handle))
      .flatMap((c) => todasAsCamadas((c.handle as unknown as { stack: Camada[] }).stack));
    expect(dentro.length).toBeGreaterThan(30); // o varredor enxerga as rotas (não passa por vacuidade)
    expect(dentro.filter(eh(exigeCabecalhoProprio))).toHaveLength(0);
  });
});

describe("G2 — a ordem", () => {
  it("cors < webhooks < filtro < json < cookieParser < routes < errorHandler", () => {
    const cors = indice(eh(corsPorOrigem));
    const webhookBilling = indice(ehOProprio(stripeWebhookRoutes));
    const webhookConnect = indice(ehOProprio(stripeConnectWebhookRoutes));
    const filtro = indice(eh(exigeCabecalhoProprio));
    const json = indice((c) => c.name === "jsonParser");
    const cookies = indice((c) => c.name === "cookieParser");
    const rotas = indice(ehOProprio(routes));
    const erro = indice(eh(errorHandler));

    for (const i of [cors, webhookBilling, webhookConnect, filtro, json, cookies, rotas, erro]) {
      expect(i).toBeGreaterThanOrEqual(0);
    }
    expect(cors).toBeLessThan(webhookBilling);
    expect(webhookBilling).toBeLessThan(filtro);
    expect(webhookConnect).toBeLessThan(filtro);
    expect(filtro).toBeLessThan(json);
    expect(json).toBeLessThan(cookies);
    expect(cookies).toBeLessThan(rotas);
    expect(rotas).toBeLessThan(erro);
  });
});

describe("G3 — antes do filtro, só a lista fechada", () => {
  it("infraestrutura + as quatro camadas dos webhooks (rawParser + router de cada um)", () => {
    const filtro = indice(eh(exigeCabecalhoProprio));
    const antes = pilha.slice(0, filtro);

    const infra = antes.filter((c) => !ehWebhook(c)).map((c) => c.name);
    expect(infra).toEqual(["query", "expressInit", "<anonymous>", "helmetMiddleware", "corsPorOrigem"]);

    const webhooks = antes.filter(ehWebhook);
    expect(webhooks.map((c) => c.name)).toEqual(["rawParser", "router", "rawParser", "router"]);
    expect(ehOProprio(stripeWebhookRoutes)(webhooks[1]!)).toBe(true);
    expect(ehOProprio(stripeConnectWebhookRoutes)(webhooks[3]!)).toBe(true);
  });
});

describe("G4 — o errorHandler é o único middleware de erro", () => {
  it("nenhuma outra camada de 4 argumentos no app nem nos routers", () => {
    const deErro = todasAsCamadas(pilha).filter((c) => c.handle.length === 4);
    expect(deErro.map((c) => c.name)).toEqual(["errorHandler"]);
  });
});

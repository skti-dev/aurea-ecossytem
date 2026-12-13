import "reflect-metadata";
import { describe, it, expect, beforeEach, vi } from "vitest";
import request from "supertest";
import { CODIGO_REQUISICAO_SEM_CABECALHO } from "@aurea/contracts";

/**
 * CSRF de requisição simples (core/0034, #158) pelo app REAL — `createApp()`, Prisma mockado.
 *
 * Um `<form>` ou um `fetch` sem header próprio de outra página do mesmo site sai com o cookie e não tem
 * preflight. O que trava:
 * (a) mutação COM cookie e SEM `x-aurea-cliente` ⇒ `403 REQUISICAO_SEM_CABECALHO`, antes da autenticação
 *     (o `user.findUnique` do `ensureAuthenticated` não roda) e sem `Set-Cookie` — nas rotas que o
 *     `express.json()` não protegia: sem corpo, `{}` estrito, `multipart` e `text/plain`;
 * (b) com o header, o caminho de hoje (aqui, o `401` do cookie inválido);
 * (c) sem cookie nada muda — anônima e bearer;
 * (d) `GET` e o preflight `OPTIONS` passam;
 * (e) o `403` sai com o CORS da origem permitida (o painel lê o `code`).
 */
const { prismaMock } = vi.hoisted(() => ({
  prismaMock: {
    tenant: { findUnique: vi.fn() },
    user: { findUnique: vi.fn(), findFirst: vi.fn() },
    subscription: { findUnique: vi.fn() }
  }
}));

vi.mock("../infra/prisma/client", () => ({ prisma: prismaMock }));

import { container } from "../../container";
container.registerInstance("PrismaClient", prismaMock);

import { createApp } from "../../app";
import { CABECALHO_PROPRIO } from "../testing/cabecalhoProprio";

const app = createApp();
const COOKIE_LOJISTA = "aurea.token=qualquer-coisa";
const COOKIE_CONSUMIDOR = "aurea.consumidor=qualquer-coisa";
const ORIGEM_PAINEL = "http://localhost:5173";
const AG = "/modules/agendamento";

/** As mutações que o `express.json()` NÃO protegia (spec, critério 1). */
const casos: Array<{ nome: string; cookie: string; montar: () => request.Test }> = [
  { nome: "POST /auth/logout (sem corpo)", cookie: COOKIE_LOJISTA, montar: () => request(app).post("/auth/logout") },
  {
    nome: "POST reservas/:id/cancelar (sem corpo)",
    cookie: COOKIE_LOJISTA,
    montar: () => request(app).post(`${AG}/reservas/r1/cancelar`)
  },
  {
    nome: "POST reembolso-manual (`{}` estrito)",
    cookie: COOKIE_LOJISTA,
    montar: () => request(app).post(`${AG}/pagamentos/sessoes/s1/reembolso-manual`)
  },
  { nome: "DELETE bloqueios/:id", cookie: COOKIE_LOJISTA, montar: () => request(app).delete(`${AG}/bloqueios/b1`) },
  {
    nome: "POST personalizacao/imagem (multipart)",
    cookie: COOKIE_LOJISTA,
    montar: () =>
      request(app)
        .post(`${AG}/personalizacao/imagem`)
        .field("tipo", "logo")
        .attach("arquivo", Buffer.from("png falso"), "logo.png")
  },
  {
    nome: "PUT /estabelecimento/nome (text/plain)",
    cookie: COOKIE_LOJISTA,
    montar: () => request(app).put("/estabelecimento/nome").set("Content-Type", "text/plain").send('{"nome":"x"}')
  },
  { nome: "POST /assinatura/portal (sem corpo)", cookie: COOKIE_LOJISTA, montar: () => request(app).post("/assinatura/portal") },
  {
    nome: "PATCH servicos/:id/ativo",
    cookie: COOKIE_LOJISTA,
    montar: () => request(app).patch(`${AG}/servicos/x/ativo`).set("Content-Type", "text/plain").send("ativo=false")
  },
  {
    nome: "POST public/:slug/consumidor/sair (cookie do consumidor)",
    cookie: COOKIE_CONSUMIDOR,
    montar: () => request(app).post(`${AG}/public/loja/consumidor/sair`)
  }
];

beforeEach(() => {
  vi.clearAllMocks();
  prismaMock.user.findUnique.mockResolvedValue(null);
});

describe("(a) com cookie e sem o header ⇒ 403, antes de tudo", () => {
  it.each(casos)("$nome", async ({ cookie, montar }) => {
    const res = await montar().set("Cookie", cookie);

    expect(res.status).toBe(403);
    expect(res.body.code).toBe(CODIGO_REQUISICAO_SEM_CABECALHO);
    expect(res.headers["set-cookie"]).toBeUndefined();
    expect(prismaMock.user.findUnique).not.toHaveBeenCalled();
    expect(prismaMock.tenant.findUnique).not.toHaveBeenCalled();
  });

  it("qualquer cookie conta — não só os nossos", async () => {
    const res = await request(app).post(`${AG}/reservas/r1/cancelar`).set("Cookie", "__cf_bm=abc");
    expect(res.status).toBe(403);
    expect(res.body.code).toBe(CODIGO_REQUISICAO_SEM_CABECALHO);
  });

  it("a resposta é a mesma para cookie válido ou não (não é oráculo da sessão)", async () => {
    const a = await request(app).post("/auth/logout").set("Cookie", COOKIE_LOJISTA);
    const b = await request(app).post("/auth/logout").set("Cookie", "aurea.token=");
    expect(a.status).toBe(b.status);
    expect(a.body).toEqual(b.body);
  });
});

describe("(b) com o header, o caminho de hoje", () => {
  it.each(casos.filter((c) => c.cookie === COOKIE_LOJISTA && !c.nome.includes("logout")))(
    "$nome ⇒ 401 do cookie inválido, não o 403 deste filtro",
    async ({ cookie, montar }) => {
      const res = await montar().set(CABECALHO_PROPRIO).set("Cookie", cookie);
      expect(res.status).toBe(401);
      expect(res.body.code).not.toBe(CODIGO_REQUISICAO_SEM_CABECALHO);
    }
  );

  it("POST /auth/logout ⇒ 204", async () => {
    const res = await request(app).post("/auth/logout").set(CABECALHO_PROPRIO).set("Cookie", COOKIE_LOJISTA);
    expect(res.status).toBe(204);
  });
});

describe("(c) sem cookie, nada muda", () => {
  it("anônima: POST /auth/logout ⇒ 204", async () => {
    const res = await request(app).post("/auth/logout");
    expect(res.status).toBe(204);
  });

  it("bearer: POST reservas/:id/cancelar ⇒ 401 do token inválido, não o 403", async () => {
    const res = await request(app).post(`${AG}/reservas/r1/cancelar`).set("Authorization", "Bearer invalido");
    expect(res.status).toBe(401);
  });
});

describe("(d) métodos seguros passam", () => {
  it("GET /auth/me com cookie e sem o header ⇒ 401, não o 403", async () => {
    const res = await request(app).get("/auth/me").set("Cookie", COOKIE_LOJISTA);
    expect(res.status).toBe(401);
  });

  it("o preflight OPTIONS com cookie responde e libera o header", async () => {
    const res = await request(app)
      .options(`${AG}/reservas/r1/cancelar`)
      .set("Origin", ORIGEM_PAINEL)
      .set("Access-Control-Request-Method", "POST")
      .set("Access-Control-Request-Headers", "x-aurea-cliente")
      .set("Cookie", COOKIE_LOJISTA);
    expect(res.status).toBe(204);
    expect(res.headers["access-control-allow-headers"]).toContain("x-aurea-cliente");
  });
});

describe("(e) o 403 é legível pela origem permitida", () => {
  it("sai com Access-Control-Allow-Origin e credenciais", async () => {
    const res = await request(app)
      .post(`${AG}/reservas/r1/cancelar`)
      .set("Origin", ORIGEM_PAINEL)
      .set("Cookie", COOKIE_LOJISTA);
    expect(res.status).toBe(403);
    expect(res.headers["access-control-allow-origin"]).toBe(ORIGEM_PAINEL);
    expect(res.headers["access-control-allow-credentials"]).toBe("true");
  });
});

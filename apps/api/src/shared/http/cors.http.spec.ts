import "reflect-metadata";
import { describe, expect, it } from "vitest";
import request from "supertest";

/**
 * CORS POR ORIGEM (core/0022, item #54) — teste HTTP sobre a cadeia REAL do `createApp()`.
 *
 * O que trava, em ordem de importância:
 *
 * 1. **A origem do admin NÃO recebe `Access-Control-Allow-Credentials`** — é o que tira dela o
 *    direito de mandar o cookie do lojista e ler a resposta.
 * 2. **Painel e agendar continuam recebendo** — o cookie de sessão depende disso.
 * 3. **`/admin` é exclusivo das origens do admin** (D2b), e o admin não recebe CORS fora dele.
 *
 * As listas vêm do `vitest.config.ts` (fixas, para o `.env` local não decidir o resultado).
 * Nenhum teste toca o banco: as requisições reais usam corpo inválido, barrado pelo zod (CR7).
 */

import { createApp } from "../../app";
import { politicaCors } from "./cors";

const app = createApp();

const PAINEL = "http://localhost:5173";
const AGENDAR = "http://localhost:5174";
const ADMIN = "http://localhost:5175";
const ESTRANHA = "https://atacante.exemplo";

const ACAO = "access-control-allow-origin";
const ACAC = "access-control-allow-credentials";

function preflight(caminho: string, origem: string, metodo = "POST") {
  return request(app)
    .options(caminho)
    .set("Origin", origem)
    .set("Access-Control-Request-Method", metodo)
    .set("Access-Control-Request-Headers", "content-type");
}

describe("[0022] origem do ADMIN — sem credenciais, só em /admin", () => {
  it("C1 preflight de /admin/login: origem refletida, SEM Allow-Credentials, Vary: Origin", async () => {
    const res = await preflight("/admin/login", ADMIN);

    expect(res.status).toBe(204);
    expect(res.headers[ACAO]).toBe(ADMIN);
    expect(res.headers[ACAC]).toBeUndefined();
    expect(res.headers["vary"]).toContain("Origin");
  });

  it("C2 requisição REAL a /admin/login: origem refletida, SEM Allow-Credentials", async () => {
    const res = await request(app)
      .post("/admin/login")
      .set("Origin", ADMIN)
      .send({ email: "nao-e-email", senha: "x" });

    expect(res.status).toBe(400);
    expect(res.headers[ACAO]).toBe(ADMIN);
    expect(res.headers[ACAC]).toBeUndefined();
  });

  it("C5 fora de /admin a origem do admin é desconhecida: nenhum header CORS", async () => {
    for (const caminho of ["/auth/me", "/modules/agendamento/config"]) {
      const pre = await preflight(caminho, ADMIN, "GET");
      expect(pre.headers[ACAO]).toBeUndefined();
      expect(pre.headers[ACAC]).toBeUndefined();

      const real = await request(app).get(caminho).set("Origin", ADMIN);
      expect(real.headers[ACAO]).toBeUndefined();
      expect(real.headers[ACAC]).toBeUndefined();
    }
  });

  it("C8 /administracao não é /admin; /ADMIN/login é (o Express casa sem caixa)", async () => {
    const vizinho = await preflight("/administracao", ADMIN);
    expect(vizinho.headers[ACAO]).toBeUndefined();

    const maiusculo = await preflight("/ADMIN/login", ADMIN);
    expect(maiusculo.headers[ACAO]).toBe(ADMIN);
    expect(maiusculo.headers[ACAC]).toBeUndefined();

    const painelMaiusculo = await preflight("/ADMIN/login", PAINEL);
    expect(painelMaiusculo.headers[ACAO]).toBeUndefined();
    expect(painelMaiusculo.headers[ACAC]).toBeUndefined();
  });
});

describe("[0022] painel e agendar — credenciais continuam, mas não em /admin", () => {
  it("C3 preflight de rotas do painel: origem refletida E Allow-Credentials: true", async () => {
    for (const caminho of ["/auth/me", "/modules/agendamento/config"]) {
      const res = await preflight(caminho, PAINEL, "PUT");

      expect(res.status).toBe(204);
      expect(res.headers[ACAO]).toBe(PAINEL);
      expect(res.headers[ACAC]).toBe("true");
    }
  });

  it("C3 requisição real do painel também leva Allow-Credentials", async () => {
    const res = await request(app).get("/auth/me").set("Origin", PAINEL);

    expect(res.headers[ACAO]).toBe(PAINEL);
    expect(res.headers[ACAC]).toBe("true");
  });

  it("C4 preflight de rota pública do agendar: origem refletida E Allow-Credentials: true", async () => {
    const res = await preflight("/modules/agendamento/public/demo/servicos", AGENDAR, "GET");

    expect(res.status).toBe(204);
    expect(res.headers[ACAO]).toBe(AGENDAR);
    expect(res.headers[ACAC]).toBe("true");
  });

  it("C6 origem do painel/agendar em /admin: nenhum header CORS (D2b)", async () => {
    for (const origem of [PAINEL, AGENDAR]) {
      const pre = await preflight("/admin/login", origem);
      expect(pre.headers[ACAO]).toBeUndefined();
      expect(pre.headers[ACAC]).toBeUndefined();

      const real = await request(app)
        .post("/admin/login")
        .set("Origin", origem)
        .send({ email: "nao-e-email", senha: "x" });
      expect(real.headers[ACAO]).toBeUndefined();
      expect(real.headers[ACAC]).toBeUndefined();
    }
  });
});

describe("[0022] origem desconhecida", () => {
  it("C7 nenhum header CORS em rota nenhuma; preflight termina em 204 como antes; Vary sempre", async () => {
    for (const caminho of ["/admin/login", "/auth/me", "/modules/agendamento/config"]) {
      const pre = await preflight(caminho, ESTRANHA);
      expect(pre.status).toBe(204);
      expect(pre.headers[ACAO]).toBeUndefined();
      expect(pre.headers[ACAC]).toBeUndefined();
      expect(pre.headers["vary"]).toContain("Origin");

      const real = await request(app).get(caminho).set("Origin", ESTRANHA);
      expect(real.headers[ACAO]).toBeUndefined();
      expect(real.headers["vary"]).toContain("Origin");
    }
  });
});

describe("[0022] politicaCors — a tabela origem × caminho", () => {
  const listas = { CORS_ORIGINS: [PAINEL, AGENDAR], CORS_ORIGINS_ADMIN: [ADMIN] };

  it.each([
    [undefined, "/admin/login", { origin: false }],
    [undefined, "/auth/me", { origin: false }],
    [ADMIN, "/admin", { origin: ADMIN, credentials: false }],
    [ADMIN, "/admin/tenants", { origin: ADMIN, credentials: false }],
    [ADMIN, "/auth/me", { origin: false }],
    [ADMIN, "/administracao", { origin: false }],
    [PAINEL, "/auth/me", { origin: PAINEL, credentials: true }],
    [AGENDAR, "/modules/agendamento/public/x/servicos", { origin: AGENDAR, credentials: true }],
    [PAINEL, "/admin/login", { origin: false }],
    [ESTRANHA, "/admin/login", { origin: false }],
    [ESTRANHA, "/auth/me", { origin: false }]
  ])("C9 origem %s em %s", (origem, caminho, esperado) => {
    expect(politicaCors(origem, caminho, listas)).toMatchObject(esperado);
  });

  it("C9 o admin NUNCA recebe credentials: true, em caminho nenhum", () => {
    for (const caminho of ["/admin", "/admin/login", "/ADMIN/x", "/auth/me", "/"]) {
      expect(politicaCors(ADMIN, caminho, listas).credentials).not.toBe(true);
    }
  });
});

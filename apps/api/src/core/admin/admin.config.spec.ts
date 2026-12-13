import "reflect-metadata";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";

/**
 * O fail-closed de CONFIGURAÇÃO da área administrativa (0008).
 *
 * Arquivo separado do `admin.http.spec.ts` porque o `env.ts` valida na **importação**: para
 * exercer "e se a env faltar", é preciso reimportar o módulo com o ambiente trocado
 * (`vi.resetModules` + `vi.stubEnv`), e isso contamina o resto da suíte se dividir arquivo.
 *
 * As três recusas, e o que cada uma impede:
 *
 * 1. **sem `ADMIN_JWT_SECRET`** — não há como assinar sessão de admin;
 * 2. **sem `ADMIN_TOTP_KEY`** — o segredo do segundo fator ficaria em claro no banco, e isso não
 *    é uma degradação aceitável para ESTA conta;
 * 3. **`ADMIN_JWT_SECRET === JWT_SECRET`** — achado **A3** do `invariantes-guard`.
 *
 * ⚠️ A terceira é a menos óbvia e a mais importante. A decisão **D8** justifica o segredo
 * próprio dizendo que um token do painel "não passa nem no `jwt.verify`". Isso depende de um
 * fato que nada verificava: que os dois valores são diferentes. Copiar o segredo do assinante
 * para a env nova é o caminho MAIS PROVÁVEL de configuração — é o que alguém faz para "fazer
 * subir" —, e com os dois iguais a separação criptográfica silenciosamente vira uma comparação
 * de claim, exatamente o que ela existe para não ser.
 */

const { prismaMock } = vi.hoisted(() => ({
  prismaMock: {
    platformAdmin: { findUnique: vi.fn() },
    auditoriaAdmin: { create: vi.fn() }
  }
}));

vi.mock("../../shared/infra/prisma/client", () => ({ prisma: prismaMock }));

/** Sobe a app com o ambiente trocado. `resetModules` força o `env.ts` a reavaliar. */
async function appCom(envs: Record<string, string | undefined>) {
  vi.resetModules();
  for (const [chave, valor] of Object.entries(envs)) {
    if (valor === undefined) {
      vi.stubEnv(chave, "");
    } else {
      vi.stubEnv(chave, valor);
    }
  }
  const { createApp } = await import("../../app");
  return createApp();
}

const BASE = {
  DATABASE_URL: "postgresql://test:test@localhost:5432/test",
  JWT_SECRET: "test-secret-please-change",
  JWT_EXPIRES_IN: "7d",
  ADMIN_TOTP_KEY: "MDEyMzQ1Njc4OTAxMjM0NTY3ODkwMTIzNDU2Nzg5MDE="
};

/** Toda a superfície, inclusive a rota ANÔNIMA — que é a que mais importa. */
const ROTAS = [
  ["post", "/admin/login"],
  ["post", "/admin/login/totp"],
  ["get", "/admin/tenants"],
  ["get", "/admin/resumo"],
  ["get", "/admin/auditoria"]
] as const;

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("[0008] fail-closed de configuração da área administrativa", () => {
  it("sem ADMIN_JWT_SECRET: 503 em TODA rota de /admin, inclusive /login", async () => {
    const app = await appCom({ ...BASE, ADMIN_JWT_SECRET: undefined });

    for (const [metodo, rota] of ROTAS) {
      const res = await (metodo === "get"
        ? request(app).get(rota)
        : request(app).post(rota).send({}));

      expect(res.status, rota).toBe(503);
      expect(res.body.code, rota).toBe("ADMIN_INDISPONIVEL");
    }
  });

  it("sem ADMIN_TOTP_KEY: 503 — segredo de 2FA em claro não é degradação aceitável", async () => {
    const app = await appCom({
      ...BASE,
      ADMIN_JWT_SECRET: "um-segredo-proprio",
      ADMIN_TOTP_KEY: undefined
    });

    const res = await request(app).post("/admin/login").send({ email: "a@b.co", senha: "x" });
    expect(res.status).toBe(503);
  });

  it("🔴 ADMIN_JWT_SECRET IGUAL ao JWT_SECRET: 503 — a separação seria só uma claim", async () => {
    // ⚠️ Sem esta recusa, a decisão D8 seria intenção e não garantia. Ver o cabeçalho.
    const app = await appCom({ ...BASE, ADMIN_JWT_SECRET: BASE.JWT_SECRET });

    const res = await request(app).post("/admin/login").send({ email: "a@b.co", senha: "x" });

    expect(res.status).toBe(503);
    expect(res.body.code).toBe("ADMIN_INDISPONIVEL");
  });

  it("a api continua funcionando sem as envs de admin — só a superfície some", async () => {
    // Mesmo padrão do Stripe (0005) e do R2: a ausência não derruba o processo, e o que não
    // pode funcionar com segurança fica indisponível. A api sobe, o resto atende.
    const app = await appCom({ ...BASE, ADMIN_JWT_SECRET: undefined });

    const health = await request(app).get("/health");
    expect(health.status).toBe(200);
  });

  it("com as envs corretas, a superfície responde (não é 503 permanente)", async () => {
    const app = await appCom({ ...BASE, ADMIN_JWT_SECRET: "um-segredo-proprio-e-distinto" });
    prismaMock.platformAdmin.findUnique.mockResolvedValue(null);
    prismaMock.auditoriaAdmin.create.mockResolvedValue({});

    const res = await request(app)
      .post("/admin/login")
      .send({ email: "naoexiste@x.co", senha: "qualquer" });

    // 401 e não 503: o portão de configuração deixou passar, e quem recusou foi a credencial.
    expect(res.status).toBe(401);
  });
});

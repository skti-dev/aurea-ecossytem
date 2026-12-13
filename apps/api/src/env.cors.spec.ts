import { describe, expect, it } from "vitest";
import { schemaEnv } from "./env";

/**
 * Validação das listas de CORS no boot (core/0022, D3).
 *
 * A api NÃO sobe com configuração contraditória (origem nas duas listas) nem com origem fora da
 * forma exata do header `Origin` — que nunca casaria e escaparia da checagem de sobreposição.
 */

const BASE = {
  DATABASE_URL: "postgresql://test:test@localhost:5432/test",
  JWT_SECRET: "x"
};

function validar(extra: Record<string, string>) {
  return schemaEnv.safeParse({ ...BASE, ...extra });
}

function mensagens(r: ReturnType<typeof validar>): string {
  return r.success ? "" : r.error.issues.map((i) => i.message).join("\n");
}

describe("[0022] env — listas de CORS", () => {
  it("default: admin vazio (produção sem admin não abre origem nenhuma)", () => {
    const r = validar({});
    expect(r.success).toBe(true);
    if (r.success) {
      expect(r.data.CORS_ORIGINS_ADMIN).toEqual([]);
      expect(r.data.CORS_ORIGINS).toEqual(["http://localhost:5173", "http://localhost:5174"]);
    }
  });

  it('`CORS_ORIGINS_ADMIN=""` vira [] e a api sobe', () => {
    const r = validar({ CORS_ORIGINS_ADMIN: "" });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.CORS_ORIGINS_ADMIN).toEqual([]);
  });

  it("listas separadas e canônicas passam (com espaços e vírgula sobrando)", () => {
    const r = validar({
      CORS_ORIGINS: "http://localhost:5173, https://painel.exemplo.dev,",
      CORS_ORIGINS_ADMIN: "http://localhost:5175,https://admin.exemplo.dev"
    });
    expect(r.success).toBe(true);
    if (r.success) {
      expect(r.data.CORS_ORIGINS).toEqual(["http://localhost:5173", "https://painel.exemplo.dev"]);
      expect(r.data.CORS_ORIGINS_ADMIN).toEqual(["http://localhost:5175", "https://admin.exemplo.dev"]);
    }
  });

  it("origem nas DUAS listas derruba o boot, e a mensagem diz o que fazer", () => {
    const r = validar({
      CORS_ORIGINS: "http://localhost:5173,http://localhost:5175",
      CORS_ORIGINS_ADMIN: "http://localhost:5175"
    });
    expect(r.success).toBe(false);
    expect(mensagens(r)).toContain("tire a origem do admin de CORS_ORIGINS");
  });

  it.each([
    "*",
    "null",
    "https://painel.exemplo.dev/",
    "HTTPS://painel.exemplo.dev",
    "https://Painel.exemplo.dev",
    "https://painel.exemplo.dev:443",
    "http://localhost:80",
    "https://painel.exemplo.dev/caminho",
    "https://painel.exemplo.dev?x=1",
    "ftp://painel.exemplo.dev",
    "file:///tmp",
    "painel.exemplo.dev"
  ])("origem não canônica %s derruba o boot — nas duas listas", (origem) => {
    expect(validar({ CORS_ORIGINS: origem }).success).toBe(false);
    expect(validar({ CORS_ORIGINS_ADMIN: origem }).success).toBe(false);
  });
});

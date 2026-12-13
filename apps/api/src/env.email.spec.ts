import { describe, expect, it } from "vitest";
import { schemaEnv } from "./env";

/**
 * Transporte de e-mail em produção (core/0034, #111): só `ses`.
 *
 * O `log` (padrão quando a env falta) imprime códigos de acesso e links de redefinição no log, e o
 * `ethereal` loga a URL que abre o e-mail. Com `NODE_ENV=production`, a api não sobe com nenhum dos dois;
 * fora de produção, nada muda (o dev segue offline).
 */

const BASE = {
  DATABASE_URL: "postgresql://test:test@localhost:5432/test",
  JWT_SECRET: "x"
};

/** Os dois endereços que a core/0035 exige em produção. */
const ENDERECOS = {
  SUPORTE_EMAIL: "suporte@seabra.tech",
  ALERTA_OPERACAO_EMAIL: "operacao@seabra.tech"
};

function validar(extra: Record<string, string>) {
  return schemaEnv.safeParse({ ...BASE, ...extra });
}

function falhaEmTransporte(r: ReturnType<typeof validar>): string | null {
  if (r.success) return null;
  const issue = r.error.issues.find((i) => i.path[0] === "EMAIL_TRANSPORTE");
  return issue?.message ?? null;
}

describe("[0034] env — EMAIL_TRANSPORTE em produção", () => {
  it("produção sem EMAIL_TRANSPORTE (vira `log`) não sobe", () => {
    const r = validar({ NODE_ENV: "production" });
    expect(r.success).toBe(false);
    expect(falhaEmTransporte(r)).toContain("EMAIL_TRANSPORTE=ses");
  });

  it.each(["log", "ethereal"])("produção com `%s` não sobe", (transporte) => {
    const r = validar({ NODE_ENV: "production", EMAIL_TRANSPORTE: transporte });
    expect(r.success).toBe(false);
    expect(falhaEmTransporte(r)).toContain(`EMAIL_TRANSPORTE=${transporte} em produção`);
  });

  it("produção com `ses` (e os endereços da 0035) sobe", () => {
    expect(validar({ NODE_ENV: "production", EMAIL_TRANSPORTE: "ses", ...ENDERECOS }).success).toBe(
      true
    );
  });

  it.each([
    ["development", "log"],
    ["development", "ethereal"],
    ["test", "log"]
  ])("%s com `%s` sobe (dev offline)", (ambiente, transporte) => {
    expect(validar({ NODE_ENV: ambiente, EMAIL_TRANSPORTE: transporte }).success).toBe(true);
  });

  it("sem NODE_ENV (vira development) e sem transporte sobe — o R-2 da spec, declarado", () => {
    expect(validar({}).success).toBe(true);
  });
});

describe("[0035] env — os endereços de suporte e de alerta em produção (D9)", () => {
  function falhaEm(r: ReturnType<typeof validar>, campo: string): string | null {
    if (r.success) return null;
    return r.error.issues.find((i) => i.path[0] === campo)?.message ?? null;
  }

  it.each(["SUPORTE_EMAIL", "ALERTA_OPERACAO_EMAIL"])("produção sem %s não sobe", (campo) => {
    const enderecos: Record<string, string> = { ...ENDERECOS };
    delete enderecos[campo];
    const r = validar({ NODE_ENV: "production", EMAIL_TRANSPORTE: "ses", ...enderecos });
    expect(r.success).toBe(false);
    expect(falhaEm(r, campo)).toContain(`${campo} ausente em produção`);
  });

  it("vazio conta como ausente (`SUPORTE_EMAIL=` no .env)", () => {
    const r = validar({
      NODE_ENV: "production",
      EMAIL_TRANSPORTE: "ses",
      ...ENDERECOS,
      SUPORTE_EMAIL: ""
    });
    expect(falhaEm(r, "SUPORTE_EMAIL")).toContain("ausente em produção");
  });

  it("endereço inválido não sobe em ambiente nenhum", () => {
    expect(validar({ ALERTA_OPERACAO_EMAIL: "não-é-email" }).success).toBe(false);
  });

  it("fora de produção os dois são opcionais", () => {
    expect(validar({ NODE_ENV: "development" }).success).toBe(true);
  });
});

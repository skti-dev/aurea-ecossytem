import { describe, it, expect } from "vitest";
import { createHash, createHmac } from "node:crypto";
import { CodigoAcesso } from "@aurea/contracts";
import { env } from "../../../../env";
import { codigoConfere, gerarCodigo, hashCodigo } from "./codigoAcesso";

describe("codigoAcesso (0023, D3)", () => {
  it("gera sempre 6 dígitos que passam no contrato, inclusive com zero à esquerda", () => {
    const amostras = Array.from({ length: 10_000 }, gerarCodigo);
    for (const c of amostras) expect(CodigoAcesso.safeParse(c).success).toBe(true);
    // Em 10 000 amostras, a chance de nenhuma começar com 0 é (0,9)^10000 ≈ 0.
    expect(amostras.some((c) => c.startsWith("0"))).toBe(true);
  });

  it("o hash amarra tenant, e-mail e código", () => {
    const base = hashCodigo("t1", "a@b.com", "123456");
    expect(hashCodigo("t2", "a@b.com", "123456")).not.toBe(base);
    expect(hashCodigo("t1", "c@d.com", "123456")).not.toBe(base);
    expect(hashCodigo("t1", "a@b.com", "123457")).not.toBe(base);
    expect(hashCodigo("t1", "a@b.com", "123456")).toBe(base);
  });

  it("não é o SHA-256 puro do código, nem um HMAC com o JWT_SECRET cru", () => {
    const h = hashCodigo("t1", "a@b.com", "123456");
    expect(h).not.toBe(createHash("sha256").update("123456").digest("hex"));
    expect(h).not.toBe(createHash("sha256").update("t1:a@b.com:123456").digest("hex"));
    expect(h).not.toBe(
      createHmac("sha256", env.JWT_SECRET).update("t1:a@b.com:123456").digest("hex")
    );
  });

  it("codigoConfere aceita o certo e recusa o errado ou de outro tenant", () => {
    const h = hashCodigo("t1", "a@b.com", "123456");
    expect(codigoConfere(h, "t1", "a@b.com", "123456")).toBe(true);
    expect(codigoConfere(h, "t1", "a@b.com", "654321")).toBe(false);
    expect(codigoConfere(h, "t2", "a@b.com", "123456")).toBe(false);
  });

  it("hash gravado de outro tamanho vira 'não confere', sem lançar", () => {
    expect(codigoConfere("abcd", "t1", "a@b.com", "123456")).toBe(false);
    expect(codigoConfere("", "t1", "a@b.com", "123456")).toBe(false);
  });
});

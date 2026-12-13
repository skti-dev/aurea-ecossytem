import jwt from "jsonwebtoken";
import { describe, expect, it } from "vitest";
import { emitirDesafioAdmin } from "./tokenAdmin";

/**
 * core/0049 (invariantes-guard, superfície): a validade do desafio passou a vir de `MINUTOS_DESAFIO_ADMIN`, uma
 * constante de `@aurea/contracts` que o front também lê para desenhar o anel do login.
 *
 * ⚠️ O número aqui é **literal de propósito**. Se ele viesse da constante, um "ajuste do anel" no contracts alargaria
 * em silêncio a janela entre a senha e o segundo fator, e este teste continuaria verde. Mudar a janela é decisão de
 * segurança: tem de quebrar esta suíte também.
 *
 * Pega ainda o `dist` velho do contracts: com a constante `undefined`, o `expiresIn` vira `"undefinedm"`, o
 * `jwt.sign` lança e todo login do admin responderia 500.
 */
describe("emitirDesafioAdmin", () => {
  it("emite um desafio que vale exatamente 300 segundos", () => {
    const token = emitirDesafioAdmin("3f9c2a71-5b8e-4d02-9a41-7c6e1b20d5aa");
    const payload = jwt.decode(token) as { typ: string; iat: number; exp: number; sub: string };

    expect(payload.typ).toBe("desafio");
    expect(payload.sub).toBe("3f9c2a71-5b8e-4d02-9a41-7c6e1b20d5aa");
    expect(payload.exp - payload.iat).toBe(300);
  });
});

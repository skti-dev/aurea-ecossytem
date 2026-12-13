import { describe, it, expect } from "vitest";
import { TOKEN_OPACO_TAMANHO, TokenOpaco } from "@aurea/contracts";
import { gerarTokenOpaco } from "./tokens";

/**
 * Trava o GERADOR contra o CONTRATO (0021). A borda da api e o `agendar` recusam qualquer token
 * fora de `TokenOpaco`. Se alguém mudar o tamanho do `randomBytes` aqui, este teste quebra antes
 * que os links dos e-mails parem de abrir e os holds parem de confirmar.
 */
describe("gerarTokenOpaco × TokenOpaco", () => {
  it("todo token gerado casa com o contrato", () => {
    for (let i = 0; i < 200; i++) {
      const token = gerarTokenOpaco();
      expect(token).toHaveLength(TOKEN_OPACO_TAMANHO);
      expect(TokenOpaco.safeParse(token).success).toBe(true);
    }
  });

  it("os tokens não se repetem", () => {
    const vistos = new Set(Array.from({ length: 200 }, () => gerarTokenOpaco()));
    expect(vistos.size).toBe(200);
  });
});

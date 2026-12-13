import { describe, expect, it } from "vitest";
import { CODIGOS_SESSAO_MORTA, decidirPor401 } from "./sessao401.js";

/**
 * Cada `it` aqui corresponde a uma linha da tabela §N7 da `spec.md` da 0010. O ponto do arquivo
 * não é cobrir uma função de cinco linhas — é travar a decisão de que **`401` não é um evento
 * só**, que é o que a tarefa `x-4` da 0008 errava.
 */
describe("decidirPor401", () => {
  describe("os dois que encerram", () => {
    it("`UNAUTHENTICATED` — sessão expirada, admin desativado ou token inválido", () => {
      expect(decidirPor401(401, "UNAUTHENTICATED")).toEqual({
        encerrarSessao: true,
        motivo: "expirada"
      });
    });

    it("`SESSAO_REVOGADA` — a senha foi trocada pelo CLI", () => {
      expect(decidirPor401(401, "SESSAO_REVOGADA")).toEqual({
        encerrarSessao: true,
        motivo: "revogada"
      });
    });

    it("os dois, e só os dois, estão na allowlist", () => {
      expect([...CODIGOS_SESSAO_MORTA]).toEqual(["UNAUTHENTICATED", "SESSAO_REVOGADA"]);
    });
  });

  describe("os 401 do login, que NÃO encerram", () => {
    // ⚠️ É o ponto do arquivo. Encerrar aqui limparia uma sessão inexistente e re-renderizaria
    // o login, engolindo a mensagem do formulário.
    it("`INVALID_CREDENTIALS` — senha errada fica no formulário", () => {
      expect(decidirPor401(401, "INVALID_CREDENTIALS").encerrarSessao).toBe(false);
    });

    it("`DESAFIO_INVALIDO` — o desafio de 5 min expirou; volta ao passo 1, não ao zero", () => {
      expect(decidirPor401(401, "DESAFIO_INVALIDO").encerrarSessao).toBe(false);
    });

    it("`CODIGO_INVALIDO` — o código do TOTP erra o campo, sem sair do passo", () => {
      expect(decidirPor401(401, "CODIGO_INVALIDO").encerrarSessao).toBe(false);
    });
  });

  describe("o que não é 401", () => {
    it.each([
      [429, "ADMIN_BLOQUEADO", "bloqueio por conta"],
      [429, "RATE_LIMITED", "cota de IP"],
      [503, "ADMIN_INDISPONIVEL", "envs de admin ausentes ou iguais ao JWT_SECRET"],
      [400, "VALIDATION_ERROR", "zod"],
      [404, "TENANT_NOT_FOUND", "estabelecimento inexistente"]
    ])("%i %s (%s) não encerra a sessão", (status, code) => {
      expect(decidirPor401(status, code).encerrarSessao).toBe(false);
    });
  });

  describe("os dois casos que a defensividade ingênua erraria", () => {
    it("um 401 de código DESCONHECIDO não encerra — a regra é allowlist, não denylist", () => {
      // Se um dia a api inventar um `401 TOKEN_DE_OUTRA_COISA`, ele chega a quem chamou em vez
      // de derrubar a sessão em silêncio. Mesmo raciocínio do CR2 da 0008.
      expect(decidirPor401(401, "ALGO_QUE_AINDA_NAO_EXISTE").encerrarSessao).toBe(false);
    });

    it("resposta sem `code` não encerra — o 500 genérico da api não tem o campo", () => {
      expect(decidirPor401(500, undefined).encerrarSessao).toBe(false);
      expect(decidirPor401(401, undefined).encerrarSessao).toBe(false);
    });
  });
});

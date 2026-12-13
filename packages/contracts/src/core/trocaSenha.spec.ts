import { describe, it, expect } from "vitest";
import {
  MAX_FALHAS_TROCA_SENHA,
  TrocarSenhaCampos,
  TrocarSenhaInput
} from "./trocaSenha.js";
import { SENHA_MAX } from "./senha.js";

const NOVA = "cavalo bateria grampo";
const BASE = { senhaAtual: "demo1234", senha: NOVA, confirmacaoSenha: NOVA };

function caminhosDoErro(r: ReturnType<typeof TrocarSenhaInput.safeParse>): string[] {
  return r.success ? [] : r.error.issues.map((i) => i.path.join(".") || i.code);
}

describe("troca de senha logado — contrato (core/0021)", () => {
  it("aceita a entrada completa", () => {
    expect(TrocarSenhaInput.safeParse(BASE).success).toBe(true);
    expect(TrocarSenhaCampos.safeParse(BASE).success).toBe(true);
  });

  it("a rota RECUSA userId e tenantId no corpo (.strict) — o alvo é sempre a sessão", () => {
    for (const extra of [{ userId: "u2" }, { tenantId: "t2" }]) {
      const r = TrocarSenhaInput.safeParse({ ...BASE, ...extra });
      expect(r.success).toBe(false);
      expect(caminhosDoErro(r)).toContain("unrecognized_keys");
    }
  });

  it("a senha ATUAL não passa pela política de força (contas anteriores à 0006)", () => {
    // `demo1234` tem 8 caracteres e seria recusada como senha NOVA.
    expect(TrocarSenhaInput.safeParse({ ...BASE, senhaAtual: "demo1234" }).success).toBe(true);
  });

  it("senha atual vazia ou acima do teto do bcrypt é recusada", () => {
    expect(caminhosDoErro(TrocarSenhaInput.safeParse({ ...BASE, senhaAtual: "" }))).toContain(
      "senhaAtual"
    );
    expect(
      caminhosDoErro(TrocarSenhaInput.safeParse({ ...BASE, senhaAtual: "x".repeat(SENHA_MAX + 1) }))
    ).toContain("senhaAtual");
  });

  it("a senha NOVA passa pela política da 0006", () => {
    const r = TrocarSenhaInput.safeParse({ ...BASE, senha: "123456", confirmacaoSenha: "123456" });
    expect(caminhosDoErro(r)).toContain("senha");
  });

  it("confirmação divergente cai no campo da confirmação", () => {
    const r = TrocarSenhaInput.safeParse({ ...BASE, confirmacaoSenha: NOVA + "x" });
    expect(caminhosDoErro(r)).toEqual(["confirmacaoSenha"]);
  });

  it("o teto de falhas é 5", () => {
    expect(MAX_FALHAS_TROCA_SENHA).toBe(5);
  });
});

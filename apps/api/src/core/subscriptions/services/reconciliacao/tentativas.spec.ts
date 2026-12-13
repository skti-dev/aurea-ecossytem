import { describe, it, expect } from "vitest";
import { Prisma } from "@prisma/client";
import {
  TENTATIVAS_POR_RODADA,
  ehBancoIndisponivel,
  esperaAposTentativa,
  linhaDeFalha,
  resumirErro
} from "./tentativas";

/** O erro real visto no dev: várias linhas, trecho de código, causa na última. */
const ERRO_PRISMA_SUBINDO = new Error(
  [
    "",
    "Invalid `this.prisma.stripeWebhookEvent.findFirst()` invocation in",
    "C:\\...\\ReconciliarAssinaturasService.ts:244:57",
    "",
    "  243 private async silencioDeWebhook(agora: Date): Promise<number | null> {",
    "→ 244   const ultimo = await this.prisma.stripeWebhookEvent.findFirst(",
    "Error querying the database: FATAL: the database system is starting up"
  ].join("\n")
);

describe("reconciliação — retentativas da rodada", () => {
  it("espera cresce 15s, 30s, 60s", () => {
    expect([1, 2, 3].map(esperaAposTentativa)).toEqual([15_000, 30_000, 60_000]);
  });

  it("reconhece banco fora: Postgres subindo, P1001 e erro de inicialização", () => {
    expect(ehBancoIndisponivel(ERRO_PRISMA_SUBINDO)).toBe(true);
    expect(
      ehBancoIndisponivel(
        new Prisma.PrismaClientKnownRequestError("x", { code: "P1001", clientVersion: "t" })
      )
    ).toBe(true);
    expect(ehBancoIndisponivel(new Prisma.PrismaClientInitializationError("x", "t"))).toBe(
      true
    );
  });

  it("erro de consulta/dado NÃO é banco fora", () => {
    expect(
      ehBancoIndisponivel(
        new Prisma.PrismaClientKnownRequestError("x", { code: "P2002", clientVersion: "t" })
      )
    ).toBe(false);
    expect(ehBancoIndisponivel(new Error("Stripe: chave inválida"))).toBe(false);
  });

  it("resume o erro de várias linhas do Prisma numa linha só, com a causa", () => {
    const r = resumirErro(ERRO_PRISMA_SUBINDO);
    expect(r).not.toContain("\n");
    expect(r).toBe(
      "banco indisponível (Error querying the database: FATAL: the database system is starting up)"
    );
  });

  it("tentativa intermediária diz qual foi e quando é a próxima", () => {
    expect(linhaDeFalha(ERRO_PRISMA_SUBINDO, 1, 60)).toMatch(
      new RegExp(`tentativa 1/${TENTATIVAS_POR_RODADA}\\).*nova tentativa em 15s\\.$`)
    );
  });

  it("última tentativa desiste alto e aponta o próximo intervalo e a saída manual", () => {
    const linha = linhaDeFalha(new Error("boom"), TENTATIVAS_POR_RODADA, 60);
    expect(linha).toContain("DESISTIU");
    expect(linha).toContain("60 min");
    expect(linha).toContain("pnpm --filter @aurea/api reconciliar");
    expect(linha).not.toContain("nova tentativa");
  });
});

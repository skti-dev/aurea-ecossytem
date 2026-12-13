import { describe, expect, it } from "vitest";
import { conferirCodigoTotp, gerarCodigoTotp, gerarSegredoTotp, montarUriTotp } from "./totp";

/** Instante fixo — o relógio entra por parâmetro justamente para o teste não depender de "agora". */
const AGORA = new Date("2026-08-18T12:00:00.000Z");
const PASSO_MS = 30_000;

describe("[0008] TOTP do super-admin", () => {
  it("o código gerado confere no mesmo instante", () => {
    const segredo = gerarSegredoTotp();
    expect(conferirCodigoTotp(gerarCodigoTotp(segredo, AGORA), segredo, AGORA)).toBe(true);
  });

  it("aceita UM passo de atraso — a pessoa digita no último segundo da janela", () => {
    const segredo = gerarSegredoTotp();
    const codigoAnterior = gerarCodigoTotp(segredo, new Date(AGORA.getTime() - PASSO_MS));
    expect(conferirCodigoTotp(codigoAnterior, segredo, AGORA)).toBe(true);
  });

  it("aceita UM passo de adiantamento — relógio de celular adiantado", () => {
    const segredo = gerarSegredoTotp();
    const codigoSeguinte = gerarCodigoTotp(segredo, new Date(AGORA.getTime() + PASSO_MS));
    expect(conferirCodigoTotp(codigoSeguinte, segredo, AGORA)).toBe(true);
  });

  it("RECUSA dois passos — a janela não é elástica", () => {
    // Cada passo a mais multiplica por 2 a chance de quem chuta. Este teste é o que impede a
    // tolerância de ser alargada "para reduzir suporte".
    const segredo = gerarSegredoTotp();
    const velho = gerarCodigoTotp(segredo, new Date(AGORA.getTime() - 2 * PASSO_MS));
    const futuro = gerarCodigoTotp(segredo, new Date(AGORA.getTime() + 2 * PASSO_MS));
    expect(conferirCodigoTotp(velho, segredo, AGORA)).toBe(false);
    expect(conferirCodigoTotp(futuro, segredo, AGORA)).toBe(false);
  });

  it("recusa código de OUTRO segredo", () => {
    const codigo = gerarCodigoTotp(gerarSegredoTotp(), AGORA);
    expect(conferirCodigoTotp(codigo, gerarSegredoTotp(), AGORA)).toBe(false);
  });

  it("recusa lixo sem explodir", () => {
    const segredo = gerarSegredoTotp();
    expect(conferirCodigoTotp("000000", segredo, AGORA)).toBe(false);
    expect(conferirCodigoTotp("", segredo, AGORA)).toBe(false);
    expect(conferirCodigoTotp("abcdef", segredo, AGORA)).toBe(false);
  });

  it("o código tem 6 dígitos — é o que o contrato exige na entrada", () => {
    expect(gerarCodigoTotp(gerarSegredoTotp(), AGORA)).toMatch(/^\d{6}$/);
  });

  it("segredos são distintos a cada geração", () => {
    expect(gerarSegredoTotp()).not.toBe(gerarSegredoTotp());
  });

  it("a URI carrega emissor, segredo e o e-mail como rótulo", () => {
    // O rótulo é o e-mail para quem tem mais de uma conta distinguir na lista do aplicativo.
    const segredo = gerarSegredoTotp();
    const uri = montarUriTotp(segredo, "admin@seabratech.com");
    expect(uri.startsWith("otpauth://totp/")).toBe(true);
    expect(uri).toContain(`secret=${segredo}`);
    expect(uri).toContain(encodeURIComponent("admin@seabratech.com"));
  });

  it("⚠️ a URI carrega o segredo em claro — nunca vai para log ou trilha", () => {
    // Trava de leitura, não de comportamento: quem for logar a resposta da ativação está
    // logando o segundo fator. A trilha registra `admin.totp.ativado`, nunca o payload.
    const segredo = gerarSegredoTotp();
    expect(montarUriTotp(segredo, "a@b.co")).toContain(segredo);
  });
});

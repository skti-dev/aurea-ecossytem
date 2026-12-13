import { describe, it, expect, vi, beforeEach } from "vitest";

/**
 * Timeouts do transporte de e-mail (agendamento/0023, ajuste da 3ª passada do invariantes-guard).
 *
 * O pedido de código roda fora da resposta, sob um limite de serviços em voo. Sem timeout no
 * transporte, um SMTP/SES lento prenderia as vagas (ou, com um `Promise.race` na chamada, deixaria
 * conexões abertas por até 10 min). O que este teste trava é que o timeout chega AO TRANSPORTE.
 */
const { envMock, createTransport, createTestAccount, sesClientOpcoes } = vi.hoisted(() => ({
  envMock: { EMAIL_TRANSPORTE: "ses", AWS_REGION: "us-east-1" } as Record<string, string>,
  createTransport: vi.fn((opcoes: unknown) => ({ opcoes })),
  createTestAccount: vi.fn(async () => ({
    smtp: { host: "smtp.ethereal.email", port: 587, secure: false },
    user: "u",
    pass: "p"
  })),
  sesClientOpcoes: [] as unknown[]
}));

vi.mock("../../../env", () => ({ env: envMock }));
vi.mock("nodemailer", () => ({ default: { createTransport, createTestAccount } }));
vi.mock("@aws-sdk/client-sesv2", () => ({
  SESv2Client: class {
    constructor(opcoes: unknown) {
      sesClientOpcoes.push(opcoes);
    }
  },
  SendEmailCommand: class {}
}));

import { criarTransporteEmail, TIMEOUT_EMAIL_MS } from "./transporteEmail";

beforeEach(() => {
  createTransport.mockClear();
  sesClientOpcoes.length = 0;
});

describe("transporteEmail — timeouts (0023)", () => {
  it("é de 10 s", () => {
    expect(TIMEOUT_EMAIL_MS).toBe(10_000);
  });

  it("SES: o timeout vai no requestHandler do cliente (HTTP, não SMTP)", async () => {
    envMock.EMAIL_TRANSPORTE = "ses";
    await criarTransporteEmail();

    expect(sesClientOpcoes).toEqual([
      {
        region: "us-east-1",
        requestHandler: { requestTimeout: TIMEOUT_EMAIL_MS, connectionTimeout: TIMEOUT_EMAIL_MS }
      }
    ]);
  });

  it("ethereal: connection, greeting e socket timeout no transporte SMTP", async () => {
    envMock.EMAIL_TRANSPORTE = "ethereal";
    await criarTransporteEmail();

    expect(createTransport).toHaveBeenCalledWith(
      expect.objectContaining({
        connectionTimeout: TIMEOUT_EMAIL_MS,
        greetingTimeout: TIMEOUT_EMAIL_MS,
        socketTimeout: TIMEOUT_EMAIL_MS
      })
    );
  });
});

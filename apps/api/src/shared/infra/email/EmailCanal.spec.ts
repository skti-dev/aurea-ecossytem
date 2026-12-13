import "reflect-metadata";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { sendMail } = vi.hoisted(() => ({ sendMail: vi.fn(async (_opcoes: unknown) => ({})) }));

vi.mock("../../../env", () => ({ env: { EMAIL_FROM: "Aurea <nao-responda@aurea.app>" } }));
vi.mock("./transporteEmail", () => ({ criarTransporteEmail: async () => ({ sendMail }) }));
vi.mock("nodemailer", () => ({ default: { getTestMessageUrl: () => false } }));

import { EmailCanal } from "./EmailCanal";

const conteudo = { assunto: "a", texto: "t", html: "<p>t</p>" };

beforeEach(() => sendMail.mockClear());

describe("EmailCanal — remetente (core/0037, D5)", () => {
  it("sem `remetente` ⇒ o EMAIL_FROM como string, igual a antes", async () => {
    await new EmailCanal().enviar("x@y.z", conteudo);
    expect(sendMail).toHaveBeenCalledWith(expect.objectContaining({ from: "Aurea <nao-responda@aurea.app>" }));
  });

  it("com `remetente` ⇒ objeto { name, address }, que o nodemailer codifica no cabeçalho", async () => {
    await new EmailCanal().enviar("x@y.z", { ...conteudo, remetente: "Salão X" });
    expect(sendMail).toHaveBeenCalledWith(
      expect.objectContaining({ from: { name: "Salão X via Aurea", address: "nao-responda@aurea.app" } })
    );
  });
});

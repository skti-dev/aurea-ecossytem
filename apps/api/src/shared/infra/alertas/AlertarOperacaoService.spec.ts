import "reflect-metadata";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

/** core/0035 — o alerta à operação (D7, #73): dedupe, devolução na falha e os fallbacks para o log. */

const { envMock } = vi.hoisted(() => ({
  envMock: { ALERTA_OPERACAO_EMAIL: "operacao@seabra.tech" as string | undefined }
}));
vi.mock("../../../env", () => ({ env: envMock }));

import { AlertarOperacaoService, montarEmailAlerta } from "./AlertarOperacaoService";

const contadores = { incrementarPorIp: vi.fn(), devolver: vi.fn() };
const email = { execute: vi.fn() };

function servico() {
  return new AlertarOperacaoService(contadores as never, email as never);
}

const ALERTA = { chave: "contestacao:dp_1", assunto: "Contestação aberta", linhas: ["slug: ze"] };

async function drenar() {
  for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
}

let aviso: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.clearAllMocks();
  envMock.ALERTA_OPERACAO_EMAIL = "operacao@seabra.tech";
  contadores.incrementarPorIp.mockResolvedValue(1);
  contadores.devolver.mockResolvedValue(undefined);
  email.execute.mockResolvedValue("enviada");
  aviso = vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => aviso.mockRestore());

describe("AlertarOperacaoService", () => {
  it("o primeiro da chave envia para a SeabraTech, com orçamento próprio", async () => {
    await servico().executeAguardando(ALERTA);

    expect(contadores.incrementarPorIp).toHaveBeenCalledWith(
      "alerta:operacao:contestacao:dp_1",
      24 * 60 * 60 * 1000
    );
    expect(email.execute).toHaveBeenCalledTimes(1);
    const [destino, conteudo, orcamento] = email.execute.mock.calls[0]!;
    expect(destino).toBe("operacao@seabra.tech");
    expect(conteudo.assunto).toBe("[Aurea · operação] Contestação aberta");
    expect(orcamento.rotulo).toBe("email:alerta-operacao");
  });

  it("o segundo da mesma chave na janela não envia (dedupe)", async () => {
    contadores.incrementarPorIp.mockResolvedValue(2);

    await servico().executeAguardando(ALERTA);

    expect(email.execute).not.toHaveBeenCalled();
  });

  it("C1 — falha de envio devolve a chave e, no aguardado, propaga", async () => {
    email.execute.mockRejectedValue(new Error("SES fora"));

    await expect(servico().executeAguardando(ALERTA)).rejects.toThrow("SES fora");
    expect(contadores.devolver).toHaveBeenCalledWith("alerta:operacao:contestacao:dp_1");
  });

  it("C1 — `throttle` devolve a chave e vira log, sem lançar", async () => {
    email.execute.mockResolvedValue("throttle");

    await servico().executeAguardando(ALERTA);

    expect(contadores.devolver).toHaveBeenCalled();
    expect(aviso).toHaveBeenCalledWith(expect.stringContaining("teto de alertas"));
  });

  it("destacado: falha de envio vira log e nunca lança", async () => {
    email.execute.mockRejectedValue(new Error("SES fora"));

    expect(servico().execute(ALERTA)).toBeUndefined();
    await drenar();

    expect(aviso).toHaveBeenCalledWith(expect.stringContaining("falha no envio: SES fora"));
    expect(contadores.devolver).toHaveBeenCalled();
  });

  it("sem destinatário ⇒ log, sem envio", async () => {
    envMock.ALERTA_OPERACAO_EMAIL = undefined;

    await servico().executeAguardando(ALERTA);

    expect(email.execute).not.toHaveBeenCalled();
    expect(aviso).toHaveBeenCalledWith(expect.stringContaining("ALERTA_OPERACAO_EMAIL ausente"));
  });

  it("sem Redis ⇒ log, sem lançar (nem no aguardado)", async () => {
    contadores.incrementarPorIp.mockRejectedValue(new Error("redis fora"));

    await expect(servico().executeAguardando(ALERTA)).resolves.toBeUndefined();
    expect(email.execute).not.toHaveBeenCalled();
    expect(aviso).toHaveBeenCalledWith(expect.stringContaining("sem Redis"));
  });
});

describe("montarEmailAlerta", () => {
  it("escapa as linhas no HTML", () => {
    const c = montarEmailAlerta({ chave: "x", assunto: "a<b", linhas: ["<script>"] });
    expect(c.html).not.toContain("<script>");
    expect(c.texto).toContain("<script>");
  });
});

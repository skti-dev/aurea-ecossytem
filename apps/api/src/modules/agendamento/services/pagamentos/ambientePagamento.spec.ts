import { describe, it, expect } from "vitest";
import {
  ambientePermitePagamento,
  avisoAmbientePagamento,
  chaveDeProducao,
  urlPublicaHttps
} from "./ambientePagamento";

describe("ambiente do pagamento online (0029, T4.3)", () => {
  it.each([
    ["sk_test_x", false],
    ["rk_test_x", false],
    ["sk_live_x", true],
    ["rk_live_x", true],
    ["qualquer", true]
  ])("chave %s é de produção? %s", (chave, esperado) => {
    expect(chaveDeProducao(chave)).toBe(esperado);
  });

  it.each([
    ["https://agendar.seabra.dev", true],
    ["https://agendar.seabra.dev/", true],
    ["https://agendar.seabra.dev:8443/x", true],
    ["http://agendar.seabra.dev", false],
    ["https://localhost", false],
    ["https://localhost:5174", false],
    ["https://127.0.0.1", false],
    ["https://[::1]:5174", false],
    ["nada", false]
  ])("URL %s é https pública? %s", (url, esperado) => {
    expect(urlPublicaHttps(url)).toBe(esperado);
  });

  it("teste libera localhost; produção exige https público; sem chave nunca", () => {
    expect(ambientePermitePagamento("sk_test_1", "http://localhost:5174")).toBe(true);
    expect(ambientePermitePagamento("sk_live_1", "http://localhost:5174")).toBe(false);
    expect(ambientePermitePagamento("rk_live_1", "https://localhost")).toBe(false);
    expect(ambientePermitePagamento("sk_live_1", "https://agendar.seabra.dev")).toBe(true);
    expect(ambientePermitePagamento(undefined, "https://agendar.seabra.dev")).toBe(false);
  });

  it("o aviso de boot só aparece em produção mal configurada", () => {
    expect(avisoAmbientePagamento("sk_test_1", "http://localhost:5174")).toBeNull();
    expect(avisoAmbientePagamento(undefined, "http://localhost:5174")).toBeNull();
    expect(avisoAmbientePagamento("rk_live_1", "http://localhost:5174")).toContain("DESLIGADO");
  });
});

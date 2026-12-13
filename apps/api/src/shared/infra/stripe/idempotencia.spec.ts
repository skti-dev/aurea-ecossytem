import { describe, it, expect, vi } from "vitest";
import { comChaveDeIdempotencia, erroRepetidoDoCache } from "./idempotencia";

function erroDoCache() {
  return Object.assign(new Error("antigo"), { headers: { "idempotent-replayed": "true" } });
}

describe("idempotência no Stripe (0020 → 0029)", () => {
  it("reconhece o erro repetido do cache pelo header", () => {
    expect(erroRepetidoDoCache(erroDoCache())).toBe(true);
    expect(erroRepetidoDoCache(new Error("novo"))).toBe(false);
    expect(erroRepetidoDoCache(null)).toBe(false);
  });

  it("caminho normal: uma chamada, com a chave dada", async () => {
    const criar = vi.fn().mockResolvedValue("ok");
    await expect(comChaveDeIdempotencia("k", criar, "teste")).resolves.toBe("ok");
    expect(criar).toHaveBeenCalledTimes(1);
    expect(criar).toHaveBeenCalledWith("k");
  });

  it("erro repetido do cache ⇒ UMA nova tentativa com chave nova", async () => {
    const criar = vi.fn().mockRejectedValueOnce(erroDoCache()).mockResolvedValueOnce("ok");
    await expect(comChaveDeIdempotencia("k", criar, "teste", () => 42)).resolves.toBe("ok");
    expect(criar.mock.calls.map((c) => c[0])).toEqual(["k", "k:r42"]);
  });

  it("erro novo propaga sem segunda chamada", async () => {
    const criar = vi.fn().mockRejectedValue(new Error("novo"));
    await expect(comChaveDeIdempotencia("k", criar, "teste")).rejects.toThrow("novo");
    expect(criar).toHaveBeenCalledTimes(1);
  });

  it("só uma nova tentativa: se a segunda também falhar, propaga", async () => {
    const criar = vi.fn().mockRejectedValue(erroDoCache());
    await expect(comChaveDeIdempotencia("k", criar, "teste")).rejects.toThrow("antigo");
    expect(criar).toHaveBeenCalledTimes(2);
  });
});

import { describe, expect, it } from "vitest";
import type { AxiosAdapter, AxiosResponse, InternalAxiosRequestConfig } from "axios";
import { HEADER_REQUISICAO_PROPRIA } from "@aurea/contracts";
import { api } from "./api";

/**
 * O header próprio em TODA requisição (core/0034, #158).
 *
 * A api recusa com `403` toda mutação com cookie que não traga o `x-aurea-cliente` — é ele que força o
 * preflight que o CORS decide. Passa pelo `api` REAL (com os interceptores de verdade); só o adapter é
 * falso, e devolve o `config` que recebeu para o teste ler os headers que sairiam.
 */
async function headersQueSairiam(
  disparar: (adapter: AxiosAdapter) => Promise<AxiosResponse>
): Promise<InternalAxiosRequestConfig["headers"]> {
  const adapter: AxiosAdapter = async (config) => ({ data: null, status: 200, statusText: "", headers: {}, config });
  const res = await disparar(adapter);
  return res.config.headers;
}

describe("x-aurea-cliente", () => {
  it("é default da instância", () => {
    expect(HEADER_REQUISICAO_PROPRIA).toBe("x-aurea-cliente");
    expect(api.defaults.headers[HEADER_REQUISICAO_PROPRIA]).toBe("1");
  });

  it("sai num POST sem corpo (cancelar, sair, logout)", async () => {
    const h = await headersQueSairiam((adapter) => api.post("/qualquer", undefined, { adapter }));
    expect(h.get(HEADER_REQUISICAO_PROPRIA)).toBe("1");
  });

  it("sai num DELETE", async () => {
    const h = await headersQueSairiam((adapter) => api.delete("/qualquer", { adapter }));
    expect(h.get(HEADER_REQUISICAO_PROPRIA)).toBe("1");
  });

  it("sai num POST com FormData (upload multipart)", async () => {
    const corpo = new FormData();
    corpo.append("tipo", "logo");
    const h = await headersQueSairiam((adapter) => api.post("/qualquer", corpo, { adapter }));
    expect(h.get(HEADER_REQUISICAO_PROPRIA)).toBe("1");
  });

  it("sai num GET também (o navegador manda o cookie em todo pedido)", async () => {
    const h = await headersQueSairiam((adapter) => api.get("/qualquer", { adapter }));
    expect(h.get(HEADER_REQUISICAO_PROPRIA)).toBe("1");
  });
});

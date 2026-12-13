import "reflect-metadata";
import { describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "./app";

/**
 * core/0024 (CR-A3) — a partir do pedido de desligamento, toda resposta sai com `Connection: close`. O
 * `server.close()` não fecha conexão keep-alive EM USO (o túnel reusa as dele): sem o header, a etapa HTTP do
 * desligamento só acabaria no corte da metade do prazo.
 */
describe("[core/0024] createApp({ desligando })", () => {
  it("H1 desligando ⇒ Connection: close", async () => {
    const res = await request(createApp({ desligando: () => true })).get("/health");
    expect(res.status).toBe(200);
    expect(res.headers.connection).toBe("close");
  });

  it("H1b não desligando, ou sem a opção (os testes), o header não é imposto", async () => {
    let desligando = false;
    const app = createApp({ desligando: () => desligando });
    const antes = await request(app).get("/health").set("Connection", "keep-alive");
    expect(antes.headers.connection).not.toBe("close");

    const semOpcao = await request(createApp()).get("/health").set("Connection", "keep-alive");
    expect(semOpcao.headers.connection).not.toBe("close");

    desligando = true;
    const depois = await request(app).get("/health").set("Connection", "keep-alive");
    expect(depois.headers.connection).toBe("close");
  });
});

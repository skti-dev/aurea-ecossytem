import type Redis from "ioredis";
import type { Queue, Worker } from "bullmq";
import { describe, expect, it } from "vitest";
import { criarRegistro } from "./registro";

/** core/0024 — o registro do que o desligamento fecha. */

const worker = (n: number) => ({ n }) as unknown as Worker;
const fila = (n: number) => ({ n }) as unknown as Queue;
const conexao = (n: number) => ({ n }) as unknown as Redis;

describe("[core/0024] registro", () => {
  it("R1 registra e lista por tipo, com o rótulo", () => {
    const r = criarRegistro();
    const w = worker(1);
    const f = fila(1);
    const c = conexao(1);
    r.registrarWorker("notificacoes", w);
    r.registrarFila("pagamentos", f);
    r.registrarConexao("hold", c);

    expect(r.workers()).toEqual([{ rotulo: "notificacoes", worker: w }]);
    expect(r.filas()).toEqual([{ rotulo: "pagamentos", fila: f }]);
    expect(r.conexoes()).toEqual([{ rotulo: "hold", conexao: c }]);
  });

  it("R2 o mesmo objeto registrado duas vezes aparece uma vez", () => {
    const r = criarRegistro();
    const w = worker(1);
    r.registrarWorker("a", w);
    r.registrarWorker("a", w);
    r.registrarWorker("a", worker(2));
    expect(r.workers()).toHaveLength(2);
  });

  it("R3 as listas devolvidas são cópias", () => {
    const r = criarRegistro();
    r.registrarFila("a", fila(1));
    const antes = r.filas();
    r.registrarFila("b", fila(2));
    expect(antes).toHaveLength(1);
    (antes as unknown[]).length = 0;
    expect(r.filas()).toHaveLength(2);
  });

  it("R4 esvaziar limpa tudo", () => {
    const r = criarRegistro();
    r.registrarWorker("a", worker(1));
    r.registrarFila("a", fila(1));
    r.registrarConexao("a", conexao(1));
    r.esvaziar();
    expect([r.workers(), r.filas(), r.conexoes()]).toEqual([[], [], []]);
  });
});

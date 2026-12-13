import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { afterEach, describe, expect, it } from "vitest";
import bcrypt from "bcryptjs";
import { INTERATIVAS_POR_FUNDO, PoolBcrypt, TAMANHO_POOL_SENHA, type Prioridade } from "./poolBcrypt";

/** Custo baixo onde só a ORDEM importa; o custo real (10) nos testes de compatibilidade e de laço. */
const CUSTO_RAPIDO = 4;

const abertos: PoolBcrypt[] = [];
function novoPool(o: ConstructorParameters<typeof PoolBcrypt>[0]): PoolBcrypt {
  const pool = new PoolBcrypt(o);
  abertos.push(pool);
  return pool;
}

afterEach(async () => {
  await Promise.all(abertos.splice(0).map((p) => p.encerrarParaTestes()));
});

/** Worker de teste que cai (sai do processo do worker) quando a senha é "cair". */
const WORKER_QUE_CAI_COM_CAIR = `
const { parentPort, workerData } = require("node:worker_threads");
const bcrypt = require(workerData.caminho);
parentPort.on("message", (m) => {
  if (m.senha === "cair") process.exit(1);
  parentPort.postMessage({ id: m.id, ok: true, valor: bcrypt.hashSync(m.senha, workerData.custo) });
});
`;

/** Worker de teste que morre ao nascer (o `require` do `dist` falhando, por exemplo). */
const WORKER_QUE_MORRE_AO_NASCER = `throw new Error("não nasci");`;

describe("PoolBcrypt (core/0033)", () => {
  it("tamanho: entre 1 e 4, deixando um núcleo à thread principal", () => {
    expect(TAMANHO_POOL_SENHA).toBeGreaterThanOrEqual(1);
    expect(TAMANHO_POOL_SENHA).toBeLessThanOrEqual(4);
  });

  it("E3: o hash do pool confere na thread principal, e o da thread principal confere no pool (sem rehash)", async () => {
    const pool = novoPool({ tamanho: 1, custo: 10 });

    const doPool = await pool.executar("hash", ["senha-do-pool"], "interativa");
    expect(bcrypt.compareSync("senha-do-pool", doPool)).toBe(true);
    expect(bcrypt.getRounds(doPool)).toBe(10);

    const daPrincipal = bcrypt.hashSync("senha-da-principal", 10);
    expect(await pool.executar("conferir", ["senha-da-principal", daPrincipal], "interativa")).toBe(true);
    expect(await pool.executar("conferir", ["outra", daPrincipal], "interativa")).toBe(false);
  });

  it("o custo vem do pool, nunca do pedido: todo hash sai com o custo configurado", async () => {
    const pool = novoPool({ tamanho: 2, custo: CUSTO_RAPIDO });
    const hashes = await Promise.all(["a", "b", "c"].map((s) => pool.executar("hash", [s], "fundo")));
    for (const h of hashes) expect(bcrypt.getRounds(h)).toBe(CUSTO_RAPIDO);
  });

  it("tipo errado ⇒ rejeita na hora, sem fila e sem worker (o mesmo 'Illegal arguments' do bcryptjs)", async () => {
    const pool = novoPool({ tamanho: 1, custo: CUSTO_RAPIDO });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await expect(pool.executar("hash", [123 as any], "interativa")).rejects.toThrow("Illegal arguments");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await expect(pool.executar("conferir", ["x", undefined as any], "interativa")).rejects.toThrow("Illegal arguments");
    expect(pool.estado()).toEqual({ workers: 0, ocupados: 0, interativa: 0, fundo: 0 });
  });

  it("partida preguiçosa: nenhum worker até o primeiro pedido", async () => {
    const pool = novoPool({ tamanho: 2, custo: CUSTO_RAPIDO });
    expect(pool.estado().workers).toBe(0);
    await pool.executar("hash", ["x"], "interativa");
    expect(pool.estado().workers).toBe(1);
  });

  it("E6: prioridade — com o worker ocupado, uma interativa que chega depois de três de fundo sai antes delas", async () => {
    const pool = novoPool({ tamanho: 1, custo: CUSTO_RAPIDO });
    const ordem: string[] = [];
    const pedir = (rotulo: string, prioridade: Prioridade) =>
      pool.executar("hash", [rotulo], prioridade).then(() => ordem.push(rotulo));

    const todos = [pedir("f1", "fundo"), pedir("f2", "fundo"), pedir("f3", "fundo"), pedir("i1", "interativa")];
    expect(pool.estado()).toMatchObject({ ocupados: 1, fundo: 2, interativa: 1 });
    await Promise.all(todos);

    expect(ordem).toEqual(["f1", "i1", "f2", "f3"]);
  });

  it("E6/G2: o fundo tem vez garantida — com 20 interativas na fila, a 1ª de fundo sai até a 4ª escolha", async () => {
    const pool = novoPool({ tamanho: 1, custo: CUSTO_RAPIDO });
    const ordem: string[] = [];
    const pedir = (rotulo: string, prioridade: Prioridade) =>
      pool.executar("hash", [rotulo], prioridade).then(() => ordem.push(rotulo));

    const todos: Promise<unknown>[] = [];
    for (let i = 1; i <= 20; i++) todos.push(pedir(`i${i}`, "interativa"));
    todos.push(pedir("f1", "fundo"), pedir("f2", "fundo"));
    await Promise.all(todos);

    expect(ordem.indexOf("f1")).toBeLessThanOrEqual(INTERATIVAS_POR_FUNDO);
    expect(ordem.indexOf("f2")).toBeLessThanOrEqual(2 * (INTERATIVAS_POR_FUNDO + 1));
    // E a interativa continua com a maior parte: as três primeiras escolhas são dela.
    expect(ordem.slice(0, INTERATIVAS_POR_FUNDO)).toEqual(["i1", "i2", "i3"]);
  });

  it("nada descarta pela ocupação: 200 pedidos de uma vez, todos resolvem", async () => {
    const pool = novoPool({ tamanho: 2, custo: CUSTO_RAPIDO });
    const prios: Prioridade[] = ["interativa", "fundo"];
    const out = await Promise.allSettled(
      Array.from({ length: 200 }, (_, i) => pool.executar("hash", [`s${i}`], prios[i % 2]!))
    );
    expect(out.every((r) => r.status === "fulfilled")).toBe(true);
  });

  it("E7: worker que cai rejeita só o pedido que estava com ele; o seguinte roda num worker novo", async () => {
    const pool = novoPool({ tamanho: 1, custo: CUSTO_RAPIDO, codigoDoWorker: WORKER_QUE_CAI_COM_CAIR });

    const caido = pool.executar("hash", ["cair"], "interativa");
    const seguinte = pool.executar("hash", ["ok"], "interativa");

    await expect(caido).rejects.toThrow("pool de senha: worker caiu");
    await expect(caido).rejects.not.toThrow(/cair/); // a senha nunca vai na mensagem
    const hash = await seguinte;
    expect(bcrypt.compareSync("ok", hash)).toBe(true);
  });

  it("G4: worker que morre ao nascer — cada pedido rejeita, as recriações esperam em dobro e só com pedido na fila", async () => {
    const pool = novoPool({ tamanho: 1, custo: CUSTO_RAPIDO, codigoDoWorker: WORKER_QUE_MORRE_AO_NASCER });

    await expect(pool.executar("hash", ["a"], "interativa")).rejects.toThrow("worker caiu");

    // Sem pedido, ninguém recria.
    await new Promise((r) => setTimeout(r, 250));
    expect(pool.estado().workers).toBe(0);

    // 2ª queda seguida: a recriação esperou o resto dos 100 ms (já passaram) — e agora a próxima espera 200 ms.
    await expect(pool.executar("hash", ["b"], "interativa")).rejects.toThrow("worker caiu");
    const t0 = Date.now();
    await expect(pool.executar("hash", ["c"], "interativa")).rejects.toThrow("worker caiu");
    expect(Date.now() - t0).toBeGreaterThanOrEqual(180);
  });

  it("E5: a thread principal fica livre durante uma rajada (pool aquecido)", async () => {
    const pool = novoPool({ tamanho: 1, custo: 10 });
    await pool.executar("hash", ["aquecer"], "interativa");

    let maiorIntervalo = 0;
    let ultimo = Date.now();
    let medindo = true;
    const tique = () => {
      const agora = Date.now();
      maiorIntervalo = Math.max(maiorIntervalo, agora - ultimo);
      ultimo = agora;
      if (medindo) setTimeout(tique, 0);
    };
    setTimeout(tique, 0);

    // Na thread principal, 6 hashes de custo 10 seriam um bloco de ≥ 6 × 74 ms sem nenhum timer.
    await Promise.all(Array.from({ length: 6 }, (_, i) => pool.executar("hash", [`s${i}`], "interativa")));
    medindo = false;

    expect(maiorIntervalo).toBeLessThan(150);
  });

  it("E8: num processo filho, o pedido em voo segura o processo até responder, e o pool ocioso não o segura", () => {
    const requerer = createRequire(__filename);
    const registro = requerer.resolve("ts-node/register/transpile-only");
    const codigo = `
      const { PoolBcrypt } = require(${JSON.stringify(requerer.resolve("./poolBcrypt.ts"))});
      const pool = new PoolBcrypt({ tamanho: 1, custo: 4 });
      pool.executar("hash", ["x"], "interativa").then((h) => console.log("pronto " + h.length));
    `;
    const r = spawnSync(process.execPath, ["-r", registro, "-e", codigo], { encoding: "utf8", timeout: 30_000 });

    expect(r.error).toBeUndefined(); // sem timeout: saiu sozinho depois de responder
    expect(r.status).toBe(0);
    expect(r.stdout.trim()).toBe("pronto 60");
  }, 40_000);
});

import { createServer } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { Queue } from "bullmq";
import Redis from "ioredis";

/**
 * agendamento/0040 (critique CR3) — o porquê do `lazyConnect.gate.spec.ts`, com o BullMQ e o ioredis REAIS e sem
 * Redis: uma porta fechada faz o papel do Redis fora. Se uma atualização das bibliotecas mudar o comportamento, é aqui
 * que aparece.
 *
 * - com `lazyConnect`, a inicialização da `Queue` chama `client.connect()`, que rejeita no primeiro `close` ⇒ o `add`
 *   rejeita com "Connection is closed." (e, como a inicialização ficou rejeitada, continuaria rejeitando depois de o
 *   Redis voltar — medido na spec da 0040);
 * - sem ele, o `add` fica pendente: espera o Redis voltar, e quem não pode esperar põe prazo (`comPrazo`).
 */

/** Uma porta livre e fechada: escuta numa porta efêmera e fecha. */
async function portaFechada(): Promise<number> {
  const servidor = createServer();
  await new Promise<void>((ok) => servidor.listen(0, "127.0.0.1", ok));
  const { port } = servidor.address() as { port: number };
  await new Promise<void>((ok) => servidor.close(() => ok()));
  return port;
}

const abertos: Array<{ fila: Queue; conexao: Redis }> = [];

async function filaSobrePortaFechada(lazyConnect: boolean) {
  const conexao = new Redis({
    host: "127.0.0.1",
    port: await portaFechada(),
    maxRetriesPerRequest: null,
    // Reconecta sempre (como a `retryStrategy` da fábrica, que nunca devolve `null`), mas depressa.
    retryStrategy: () => 50,
    ...(lazyConnect ? { lazyConnect: true } : {})
  });
  conexao.on("error", () => undefined);
  const fila = new Queue("agendamento-0040-lazy", { connection: conexao });
  fila.on("error", () => undefined);
  abertos.push({ fila, conexao });
  return fila;
}

afterEach(async () => {
  for (const { fila, conexao } of abertos.splice(0)) {
    conexao.disconnect();
    await fila.close().catch(() => undefined);
  }
});

const PENDENTE = Symbol("pendente");

describe("[agendamento/0040] fila BullMQ nascida com o Redis fora", () => {
  it("com `lazyConnect`: o `add` rejeita com 'Connection is closed.' (a fila nasce morta)", async () => {
    const fila = await filaSobrePortaFechada(true);
    await expect(fila.add("x", {})).rejects.toThrow("Connection is closed.");
  });

  it("sem `lazyConnect`: o `add` fica pendente, esperando o Redis voltar", async () => {
    const fila = await filaSobrePortaFechada(false);
    const add = fila.add("x", {});
    add.catch(() => undefined); // rejeita no `disconnect()` da limpeza
    const espera = new Promise((ok) => setTimeout(() => ok(PENDENTE), 400));
    await expect(Promise.race([add.then(() => "resolveu", (e: Error) => `rejeitou: ${e.message}`), espera])).resolves.toBe(
      PENDENTE
    );
  });
});

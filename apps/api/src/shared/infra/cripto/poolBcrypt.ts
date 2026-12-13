import { createRequire } from "node:module";
import { availableParallelism } from "node:os";
import { Worker } from "node:worker_threads";

/**
 * Pool fixo de `worker_threads` para o bcrypt (core/0033, #206). O ÚNICO arquivo de `src/` que conhece o `bcryptjs`.
 *
 * O `bcryptjs` é JavaScript puro: o assíncrono dele só cede o laço a cada 100 ms, e um hash de custo 10 (~74 ms) cabe
 * num pedaço — cada hash é um bloco contínuo na thread principal, e N hashes simultâneos viram um bloco de N × 74 ms sem
 * timer, I/O ou resposta. Aqui o hash roda síncrono num worker, e a thread principal só troca mensagens.
 *
 * Por que o próprio `bcryptjs` e não o `bcrypt` nativo: a mesma biblioteca confere os hashes já gravados (sem rehash,
 * por construção), não há passo de build, e o pool é DEDICADO — o nativo usaria o pool do libuv, dividido com o DNS do
 * envio de e-mail, sem prioridade (ver a spec da 0033).
 *
 * ## Prioridade sem descarte
 *
 * Duas filas FIFO sem teto: **interativa** (alguém espera a resposta: login, troca, redefinição, confirmação) e
 * **fundo** (o hash do cadastro, depois da resposta). Um worker livre pega a interativa primeiro, mas o fundo tem vez
 * garantida: com as duas ocupadas, 1 de cada {@link INTERATIVAS_POR_FUNDO} + 1 escolhas vai ao fundo — sem isso, uma
 * rajada de logins sufocaria o cadastro (G2 do guard). A escolha olha só o tamanho das filas, e nenhum tamanho carrega
 * segredo (o login custa o mesmo em todo ramo; o cadastro faz o hash em todo ramo).
 *
 * ⚠️ NADA descarta pela ocupação: rejeitar quando a fila passa de N reabriria o canal de ocupação que a core/0029
 * fechou (o tempo/sucesso de um pedido-canário contaria o que os outros pedidos fizeram). Rejeição só em quatro pontos:
 * a validação síncrona do tipo, a resposta `{ erro }` do worker, a queda do worker e o `encerrarParaTestes`. O gate
 * `core/senhaPontoUnico.gate.spec.ts` trava a forma deste arquivo.
 */

export type Prioridade = "interativa" | "fundo";
export type OperacaoSenha = "hash" | "conferir";

/** Com as duas filas ocupadas, quantas interativas antes de uma de fundo. */
export const INTERATIVAS_POR_FUNDO = 3;

/** Deixa um núcleo à thread principal; numa máquina de 1–2 vCPU, 1 worker (a vazão de hoje, sem travar o laço). */
export const TAMANHO_POOL_SENHA = Math.max(1, Math.min(4, availableParallelism() - 1));

/** Espera entre recriações depois de quedas seguidas sem nenhum pedido concluído (G4 do guard). */
const ESPERA_MIN_RECRIACAO_MS = 100;
const ESPERA_MAX_RECRIACAO_MS = 5_000;

/**
 * O worker, como texto (`eval`): um `.ts` como worker pediria loader no `ts-node` do dev, e o `tsc` não copia `.js` para
 * o `dist`. O custo vem do `workerData` — nunca da mensagem — e a biblioteca, do caminho resolvido aqui.
 */
const CODIGO_DO_WORKER = `
const { parentPort, workerData } = require("node:worker_threads");
const bcrypt = require(workerData.caminho);
parentPort.on("message", (m) => {
  try {
    const valor = m.op === "hash" ? bcrypt.hashSync(m.senha, workerData.custo) : bcrypt.compareSync(m.senha, m.hash);
    parentPort.postMessage({ id: m.id, ok: true, valor });
  } catch (e) {
    parentPort.postMessage({ id: m.id, ok: false, erro: e instanceof Error ? e.message : String(e) });
  }
});
`;

interface Opcoes {
  tamanho: number;
  custo: number;
  /** Só para testes (queda de worker). O gate prende que não aparece fora deste arquivo e dos specs. */
  codigoDoWorker?: string;
}

interface Pedido {
  id: number;
  op: OperacaoSenha;
  senha: string;
  hash?: string;
  resolver: (valor: string | boolean) => void;
  rejeitar: (erro: Error) => void;
}

interface Vaga {
  worker: Worker;
  pedido: Pedido | undefined;
  caiu: boolean;
}

interface Resposta {
  id: number;
  ok: boolean;
  valor?: string | boolean;
  erro?: string;
}

/** O que `estado()` devolve. */
export interface EstadoPoolSenha {
  workers: number;
  ocupados: number;
  interativa: number;
  fundo: number;
}

export class PoolBcrypt {
  private readonly interativa: Pedido[] = [];
  private readonly fundo: Pedido[] = [];
  private readonly vagas: Vaga[] = [];
  private readonly caminho = createRequire(__filename).resolve("bcryptjs");
  private seguidas = 0;
  private proximoId = 1;
  private quedasSeguidas = 0;
  private recriarDepoisDe = 0;
  private temporizador: NodeJS.Timeout | undefined;

  constructor(private readonly o: Opcoes) {}

  executar(op: "hash", args: [string], prioridade: Prioridade): Promise<string>;
  executar(op: "conferir", args: [string, string], prioridade: Prioridade): Promise<boolean>;
  executar(op: OperacaoSenha, args: string[], prioridade: Prioridade): Promise<string | boolean> {
    const [senha, hash] = args;
    // Validação síncrona, antes da fila: o `bcryptjs` lançaria "Illegal arguments" do outro lado; aqui, sem cruzar.
    if (typeof senha !== "string" || (op === "conferir" && typeof hash !== "string")) {
      return Promise.reject(new Error(`Illegal arguments: ${typeof senha}, ${typeof hash}`));
    }
    return new Promise<string | boolean>((resolver, rejeitar) => {
      const pedido: Pedido = { id: this.proximoId++, op, senha, hash, resolver, rejeitar };
      if (prioridade === "fundo") this.fundo.push(pedido);
      else this.interativa.push(pedido);
      this.despachar();
    });
  }

  /** Para os testes e para a operação. */
  estado(): EstadoPoolSenha {
    return {
      workers: this.vagas.length,
      ocupados: this.vagas.filter((v) => v.pedido).length,
      interativa: this.interativa.length,
      fundo: this.fundo.length
    };
  }

  /** Só para testes: derruba os workers e rejeita o que estava pendente. */
  async encerrarParaTestes(): Promise<void> {
    clearTimeout(this.temporizador);
    this.temporizador = undefined;
    const vagas = this.vagas.splice(0);
    const pendentes = [
      ...vagas.flatMap((v) => (v.pedido ? [v.pedido] : [])),
      ...this.interativa.splice(0),
      ...this.fundo.splice(0)
    ];
    for (const v of vagas) v.caiu = true;
    for (const p of pendentes) p.rejeitar(new Error("pool de senha: encerrado"));
    await Promise.all(vagas.map((v) => v.worker.terminate()));
    this.seguidas = 0;
    this.quedasSeguidas = 0;
    this.recriarDepoisDe = 0;
  }

  /** A escolha do worker livre: a interativa primeiro, com vez garantida ao fundo (D3). */
  private proximo(): Pedido | undefined {
    if (this.fundo.length > 0 && (this.interativa.length === 0 || this.seguidas >= INTERATIVAS_POR_FUNDO)) {
      this.seguidas = 0;
      return this.fundo.shift();
    }
    this.seguidas += 1;
    return this.interativa.shift();
  }

  private pendentes(): number {
    return this.interativa.length + this.fundo.length;
  }

  /** Entrega pedidos aos workers livres; cria workers (partida preguiçosa) até o tamanho, se há pedido esperando. */
  private despachar(): void {
    for (const vaga of this.vagas) {
      if (this.pendentes() === 0) return;
      if (!vaga.pedido) this.entregar(vaga);
    }
    while (this.pendentes() > 0 && this.vagas.length < this.o.tamanho) {
      const espera = this.recriarDepoisDe - Date.now();
      if (espera > 0) {
        this.temporizador ??= setTimeout(() => {
          this.temporizador = undefined;
          this.despachar();
        }, espera);
        return;
      }
      this.entregar(this.criar());
    }
  }

  private entregar(vaga: Vaga): void {
    const pedido = this.proximo();
    if (!pedido) return;
    vaga.pedido = pedido;
    // Com pedido em voo, o worker segura o processo; ocioso, não (E8).
    vaga.worker.ref();
    vaga.worker.postMessage({ id: pedido.id, op: pedido.op, senha: pedido.senha, hash: pedido.hash });
  }

  private criar(): Vaga {
    const worker = new Worker(this.o.codigoDoWorker ?? CODIGO_DO_WORKER, {
      eval: true,
      workerData: { caminho: this.caminho, custo: this.o.custo }
    });
    const vaga: Vaga = { worker, pedido: undefined, caiu: false };
    worker.on("message", (r: Resposta) => this.responder(vaga, r));
    worker.on("error", () => this.cair(vaga));
    worker.on("exit", () => this.cair(vaga));
    // Depois dos ouvintes: antes deles, o `unref` não solta o processo (protótipo da 0033).
    worker.unref();
    this.vagas.push(vaga);
    return vaga;
  }

  private responder(vaga: Vaga, r: Resposta): void {
    const pedido = vaga.pedido;
    if (!pedido || pedido.id !== r.id) return;
    vaga.pedido = undefined;
    this.quedasSeguidas = 0;
    this.recriarDepoisDe = 0;
    if (r.ok) pedido.resolver(r.valor as string | boolean);
    else pedido.rejeitar(new Error(r.erro ?? "pool de senha: erro no worker"));
    vaga.worker.unref();
    this.despachar();
  }

  /**
   * Queda (`error` ou `exit`): rejeita só o pedido que estava com aquele worker (sem a senha na mensagem) e tira a
   * vaga. O substituto nasce no próximo `despachar`, e só se há pedido esperando; quedas seguidas sem nenhum pedido
   * concluído esperam em dobro (100 ms … 5 s), para um worker que morre ao nascer não virar laço de recriação.
   */
  private cair(vaga: Vaga): void {
    if (vaga.caiu) return;
    vaga.caiu = true;
    const i = this.vagas.indexOf(vaga);
    if (i >= 0) this.vagas.splice(i, 1);
    const pedido = vaga.pedido;
    vaga.pedido = undefined;
    this.quedasSeguidas += 1;
    const espera = Math.min(ESPERA_MAX_RECRIACAO_MS, ESPERA_MIN_RECRIACAO_MS * 2 ** (this.quedasSeguidas - 1));
    this.recriarDepoisDe = Date.now() + espera;
    if (pedido) pedido.rejeitar(new Error("pool de senha: worker caiu"));
    this.despachar();
  }
}

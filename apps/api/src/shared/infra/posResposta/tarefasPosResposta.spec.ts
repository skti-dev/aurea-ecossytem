import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { TarefasPosResposta } from "./tarefasPosResposta";

/**
 * O mecanismo das tarefas de depois da resposta (core/0029, D4). O que importa provar:
 * - o trabalho só começa num `setImmediate` (depois da escrita da resposta);
 * - o descarte depende SÓ das chegadas da janela — nunca de quantas tarefas estão presas ou na fila (o V1 do guard);
 * - admitido, o pedido sempre roda, em ordem;
 * - nenhuma falha escapa.
 */

const ticks = async (n = 5) => {
  for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r));
};

/** Uma tarefa que só termina quando o teste manda. */
function pendurada() {
  let soltar!: () => void;
  const promessa = new Promise<void>((r) => (soltar = r));
  return { trabalho: () => promessa, soltar };
}

let agora = 1_000_000;
let warn: ReturnType<typeof vi.spyOn>;

function criar(admissoesPorSegundo = 3, concorrencia = 2) {
  return new TarefasPosResposta({ admissoesPorSegundo, concorrencia, rotulo: "teste", agora: () => agora });
}

const semDescricao = () => "falha";

beforeEach(() => {
  agora = 1_000_000;
  warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("TarefasPosResposta — depois da resposta", () => {
  it("o trabalho não roda no mesmo tique, nem numa microtarefa: só depois de um setImmediate", async () => {
    const t = criar();
    const ordem: string[] = [];
    t.disparar(async () => {
      ordem.push("trabalho");
    }, semDescricao);
    await Promise.resolve();
    await Promise.resolve();
    ordem.push("resposta");
    await t.aguardarParaTestes();

    expect(ordem).toEqual(["resposta", "trabalho"]);
  });
});

describe("TarefasPosResposta — o descarte depende só das chegadas (V1 do invariantes-guard)", () => {
  it("acima do teto da janela, descarta sem rodar; na janela seguinte, admite", async () => {
    const t = criar(3, 10);
    const rodou: number[] = [];
    for (let i = 1; i <= 5; i++) t.disparar(async () => void rodou.push(i), semDescricao);
    await t.aguardarParaTestes();

    expect(rodou).toEqual([1, 2, 3]);
    expect(t.estado().descartados).toBe(2);
    // Um log só na janela, por mais que descarte.
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith("[teste] freio cheio (3/s) — descartando nesta janela");

    agora += 1000;
    t.disparar(async () => void rodou.push(6), semDescricao);
    await t.aguardarParaTestes();
    expect(rodou).toEqual([1, 2, 3, 6]);
  });

  /**
   * ⚠️ O teste que pega o V1. A mesma sequência de chegadas tem o mesmo desfecho, estejam as tarefas da frente
   * penduradas (a "vítima existe": trabalho longo) ou já resolvidas (trabalho curto), e com a fila cheia ou vazia.
   */
  it("a decisão é a mesma com as tarefas da frente penduradas ou resolvidas, e com 0 ou 500 na fila", async () => {
    async function rodada(prenderFrente: boolean, naFila: number) {
      agora += 10_000;
      const t = criar(600, 2);
      const presas = [pendurada(), pendurada()];
      for (const p of presas) t.disparar(prenderFrente ? p.trabalho : async () => undefined, semDescricao);
      if (!prenderFrente) await ticks();
      for (let i = 0; i < naFila; i++) t.disparar(pendurada().trabalho, semDescricao);
      let canario = false;
      t.disparar(async () => {
        canario = true;
      }, semDescricao);
      const descartado = t.estado().descartados > 0;
      presas.forEach((p) => p.soltar());
      return { descartado, admitido: !descartado, canario: () => canario, t };
    }

    const casos = [
      await rodada(true, 0),
      await rodada(false, 0),
      await rodada(true, 500),
      await rodada(false, 500)
    ];
    for (const c of casos) {
      expect(c.descartado).toBe(false);
      expect(c.admitido).toBe(true);
    }
    // Sem a fila de 500 penduradas na frente, o canário roda logo.
    await casos[0]!.t.aguardarParaTestes();
    await casos[1]!.t.aguardarParaTestes();
    expect(casos[0]!.canario()).toBe(true);
    expect(casos[1]!.canario()).toBe(true);
  });

  it("admitidos além da concorrência esperam na fila e TODOS rodam, em ordem", async () => {
    const t = criar(100, 2);
    const ordem: number[] = [];
    const a = pendurada();
    const b = pendurada();
    t.disparar(a.trabalho, semDescricao);
    t.disparar(b.trabalho, semDescricao);
    for (let i = 1; i <= 5; i++) t.disparar(async () => void ordem.push(i), semDescricao);

    await ticks();
    expect(t.estado()).toEqual({ emAndamento: 2, naFila: 5, descartados: 0 });
    expect(ordem).toEqual([]);

    a.soltar();
    b.soltar();
    await t.aguardarParaTestes();
    expect(ordem).toEqual([1, 2, 3, 4, 5]);
    expect(t.estado()).toEqual({ emAndamento: 0, naFila: 0, descartados: 0 });
  });

  it("duas instâncias não dividem admissões nem vagas", async () => {
    const uma = criar(1, 1);
    const outra = criar(1, 1);
    const presa = pendurada();
    uma.disparar(presa.trabalho, semDescricao);
    uma.disparar(async () => undefined, semDescricao); // descartado em `uma`

    let rodou = false;
    outra.disparar(async () => {
      rodou = true;
    }, semDescricao);
    await outra.aguardarParaTestes();

    expect(uma.estado().descartados).toBe(1);
    expect(outra.estado().descartados).toBe(0);
    expect(rodou).toBe(true);
    presa.soltar();
  });
});

describe("TarefasPosResposta — falhas", () => {
  it("erro, rejeição e throw síncrono liberam a vaga e são logados com a linha de descreverFalha", async () => {
    const t = criar(10, 1);
    const ordem: string[] = [];
    t.disparar(() => Promise.reject(new Error("rejeitou")), (e) => `d1:${(e as Error).message}`);
    t.disparar(() => {
      throw new Error("lançou");
    }, (e) => `d2:${(e as Error).message}`);
    t.disparar(async () => void ordem.push("depois"), semDescricao);
    await t.aguardarParaTestes();

    expect(warn).toHaveBeenCalledWith("[teste] falha", "d1:rejeitou");
    expect(warn).toHaveBeenCalledWith("[teste] falha", "d2:lançou");
    expect(ordem).toEqual(["depois"]);
  });

  it("um descreverFalha que lança não vira unhandledRejection (C12)", async () => {
    const rejeicoes: unknown[] = [];
    const onRejeicao = (e: unknown) => rejeicoes.push(e);
    process.on("unhandledRejection", onRejeicao);
    const t = criar();
    t.disparar(
      () => Promise.reject(new Error("x")),
      () => {
        throw new Error("descrever quebrou");
      }
    );
    t.disparar(async () => undefined, semDescricao);
    await t.aguardarParaTestes();
    await new Promise((r) => setTimeout(r, 20));
    process.off("unhandledRejection", onRejeicao);

    expect(rejeicoes).toEqual([]);
    expect(t.estado().emAndamento).toBe(0);
  });
});

describe("TarefasPosResposta — acompanhar", () => {
  it("a cadeia acompanhada não ocupa vaga e é esperada por aguardarParaTestes", async () => {
    const t = criar(10, 1);
    let soltarEnvio!: () => void;
    const envio = new Promise<void>((r) => (soltarEnvio = r));
    t.disparar(async () => {
      t.acompanhar(envio);
    }, semDescricao);
    await ticks();

    // O envio está pendurado, mas a vaga já voltou: o próximo começa.
    let proximo = false;
    t.disparar(async () => {
      proximo = true;
    }, semDescricao);
    await ticks();
    expect(proximo).toBe(true);
    expect(t.estado().emAndamento).toBe(0);

    let terminou = false;
    const espera = t.aguardarParaTestes().then(() => (terminou = true));
    await ticks();
    expect(terminou).toBe(false);
    soltarEnvio();
    await espera;
    expect(terminou).toBe(true);
  });

  it("uma cadeia acompanhada que rejeita não vira unhandledRejection", async () => {
    const rejeicoes: unknown[] = [];
    const onRejeicao = (e: unknown) => rejeicoes.push(e);
    process.on("unhandledRejection", onRejeicao);
    const t = criar();
    const p = Promise.reject(new Error("x"));
    p.catch(() => undefined);
    t.acompanhar(p);
    await t.aguardarParaTestes();
    await new Promise((r) => setTimeout(r, 20));
    process.off("unhandledRejection", onRejeicao);

    expect(rejeicoes).toEqual([]);
  });
});

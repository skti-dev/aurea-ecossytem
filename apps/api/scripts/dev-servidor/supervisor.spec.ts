import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// @ts-expect-error — módulo .mjs de script, sem tipos (o typecheck não cobre `scripts/`).
import { CALMARIA_MS, FOLGA_MS, MENSAGEM_DESLIGAR, criarSupervisor } from "./supervisor.mjs";
// @ts-expect-error — idem.
import { PRAZO_PADRAO_MS, lerPrazo } from "./prazo.mjs";

/**
 * core/0024 — o supervisor do runner de dev, sem processo de verdade: o filho é um fake que anota o que recebeu, e o
 * relógio é o falso do vitest.
 */

interface FilhoFalso {
  id: number;
  conectado: boolean;
  enviados: unknown[];
  mortos: number;
  sair: (codigo: number | null) => void;
  erro: (e: Error) => void;
}

const PRAZO = 8_000;

let filhos: FilhoFalso[];
let linhas: string[];
let sairDoRunner: ReturnType<typeof vi.fn>;
let enviarLanca: boolean;

function montar() {
  const sup = criarSupervisor({
    iniciarFilho: () => {
      let aoSair: (c: number | null) => void = () => undefined;
      let aoErro: (e: Error) => void = () => undefined;
      const f: FilhoFalso = {
        id: filhos.length + 1,
        conectado: true,
        enviados: [],
        mortos: 0,
        sair: (c) => {
          f.conectado = false;
          aoSair(c);
        },
        erro: (e) => aoErro(e)
      };
      filhos.push(f);
      return {
        conectado: () => f.conectado,
        enviar: (m: unknown) => {
          if (enviarLanca) throw new Error("channel closed");
          f.enviados.push(m);
        },
        matar: () => {
          f.mortos += 1;
          // Matar à força: o processo sai (sinal, sem código).
          queueMicrotask(() => f.sair(null));
        },
        aoSair: (cb: (c: number | null) => void) => (aoSair = cb),
        aoErro: (cb: (e: Error) => void) => (aoErro = cb)
      };
    },
    prazoMs: PRAZO,
    log: (l: string) => linhas.push(l),
    agendar: (fn: () => void, ms: number) => setTimeout(fn, ms),
    cancelar: (t: ReturnType<typeof setTimeout>) => clearTimeout(t),
    sairDoRunner
  });
  sup.iniciar();
  return sup;
}

beforeEach(() => {
  vi.useFakeTimers();
  filhos = [];
  linhas = [];
  enviarLanca = false;
  sairDoRunner = vi.fn();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("[core/0024] supervisor do runner de dev — restart", () => {
  it("S1 mudança ⇒ calmaria ⇒ pede por IPC; a api sai ⇒ sobe a nova; ninguém é morto", async () => {
    const sup = montar();
    sup.mudou("src/server.ts");

    await vi.advanceTimersByTimeAsync(CALMARIA_MS - 1);
    expect(filhos[0]!.enviados).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(filhos[0]!.enviados).toEqual([MENSAGEM_DESLIGAR]);
    expect(linhas).toContain("[dev] src/server.ts mudou — reiniciando.");

    filhos[0]!.sair(0);
    expect(filhos).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(filhos[0]!.mortos).toBe(0);
    expect(filhos).toHaveLength(2);
  });

  it("S2 api que não sai ⇒ morta exatamente em prazo + folga, com a linha; depois sobe a nova", async () => {
    const sup = montar();
    sup.mudou("src/a.ts");
    await vi.advanceTimersByTimeAsync(CALMARIA_MS);

    await vi.advanceTimersByTimeAsync(PRAZO + FOLGA_MS - 1);
    expect(filhos[0]!.mortos).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(filhos[0]!.mortos).toBe(1);
    expect(linhas).toContain("[dev] api não saiu em 10 s — encerrando à força.");
    expect(filhos).toHaveLength(2);
  });

  it("S3 rajada de mudanças, inclusive durante o desligamento ⇒ um restart só", async () => {
    const sup = montar();
    for (let i = 0; i < 5; i++) {
      sup.mudou(`src/${i}.ts`);
      await vi.advanceTimersByTimeAsync(100);
    }
    await vi.advanceTimersByTimeAsync(CALMARIA_MS);
    expect(filhos[0]!.enviados).toHaveLength(1);

    // Mais mudanças enquanto a api desliga: entram no restart em curso.
    sup.mudou("src/x.ts");
    await vi.advanceTimersByTimeAsync(CALMARIA_MS);
    expect(filhos[0]!.enviados).toHaveLength(1);

    filhos[0]!.sair(0);
    expect(filhos).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(CALMARIA_MS * 3);
    expect(filhos).toHaveLength(2);
    expect(filhos[1]!.enviados).toEqual([]);
  });

  it("S4 api sai sozinha (crash) ⇒ espera mudança; a mudança sobe a api", async () => {
    const sup = montar();
    filhos[0]!.sair(1);
    expect(linhas).toContain("[dev] api saiu (código 1) — esperando mudança para subir de novo.");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(filhos).toHaveLength(1);

    sup.mudou("src/server.ts");
    await vi.advanceTimersByTimeAsync(CALMARIA_MS);
    expect(filhos).toHaveLength(2);
    expect(linhas).toContain("[dev] src/server.ts mudou — subindo a api.");
  });

  it("S7 canal fechado: não envia; erro do canal (assíncrono) e envio que lança só logam", async () => {
    const sup = montar();
    filhos[0]!.conectado = false;
    sup.mudou("src/a.ts");
    await vi.advanceTimersByTimeAsync(CALMARIA_MS);
    expect(filhos[0]!.enviados).toEqual([]);

    queueMicrotask(() => filhos[0]!.erro(new Error("ERR_IPC_CHANNEL_CLOSED")));
    await vi.advanceTimersByTimeAsync(0);
    expect(linhas).toContain("[dev] canal com a api: ERR_IPC_CHANNEL_CLOSED");

    filhos[0]!.sair(0);
    enviarLanca = true;
    sup.mudou("src/b.ts");
    await vi.advanceTimersByTimeAsync(CALMARIA_MS);
    expect(linhas).toContain("[dev] canal com a api: channel closed");
    expect(sairDoRunner).not.toHaveBeenCalled();
  });

  it("saída atrasada de um filho antigo não mexe no novo", async () => {
    const sup = montar();
    sup.mudou("src/a.ts");
    await vi.advanceTimersByTimeAsync(CALMARIA_MS);
    const antigo = filhos[0]!;
    antigo.sair(0);
    expect(filhos).toHaveLength(2);
    antigo.sair(0); // de novo, atrasado
    expect(filhos).toHaveLength(2);
    expect(linhas.some((l) => l.includes("esperando mudança"))).toBe(false);
  });
});

describe("[core/0024] supervisor do runner de dev — Ctrl+C", () => {
  it("S5 1º sinal ⇒ NENHUM IPC; espera a api sair; só então sai o runner", async () => {
    const sup = montar();
    sup.sinal("SIGINT");
    expect(filhos[0]!.enviados).toEqual([]);
    expect(linhas).toContain("[dev] SIGINT — esperando a api encerrar (até 10 s).");

    await vi.advanceTimersByTimeAsync(5_000);
    expect(sairDoRunner).not.toHaveBeenCalled();

    filhos[0]!.sair(0);
    expect(sairDoRunner).toHaveBeenCalledWith(0);
    expect(filhos).toHaveLength(1); // não sobe outra
  });

  it("S5b api que não sai depois do Ctrl+C ⇒ morta no prazo; o runner sai depois dela", async () => {
    const sup = montar();
    sup.sinal("SIGINT");
    await vi.advanceTimersByTimeAsync(PRAZO + FOLGA_MS);
    expect(filhos[0]!.mortos).toBe(1);
    expect(sairDoRunner).toHaveBeenCalledWith(0);
  });

  it("S5c mudança durante o encerramento é ignorada", async () => {
    const sup = montar();
    sup.sinal("SIGINT");
    sup.mudou("src/a.ts");
    await vi.advanceTimersByTimeAsync(CALMARIA_MS);
    expect(filhos[0]!.enviados).toEqual([]);
    filhos[0]!.sair(0);
    expect(filhos).toHaveLength(1);
  });

  it("S6 2º sinal ⇒ mata a api e sai na hora", () => {
    const sup = montar();
    sup.sinal("SIGINT");
    sup.sinal("SIGINT");
    expect(filhos[0]!.mortos).toBe(1);
    expect(sairDoRunner).toHaveBeenCalledWith(1);
  });

  it("S8 sinal com a api parada ⇒ o runner sai na hora", () => {
    const sup = montar();
    filhos[0]!.sair(1);
    sup.sinal("SIGINT");
    expect(sairDoRunner).toHaveBeenCalledWith(0);
  });

  it("Ctrl+C no meio de um restart: espera a api atual e sai, sem subir outra", async () => {
    const sup = montar();
    sup.mudou("src/a.ts");
    await vi.advanceTimersByTimeAsync(CALMARIA_MS);
    sup.sinal("SIGINT");
    filhos[0]!.sair(0);
    expect(filhos).toHaveLength(1);
    expect(sairDoRunner).toHaveBeenCalledWith(0);
  });
});

describe("[core/0024] lerPrazo — o mesmo prazo que a api usa", () => {
  let pasta: string;
  beforeEach(() => {
    vi.useRealTimers();
    pasta = mkdtempSync(join(tmpdir(), "aurea-prazo-"));
  });
  afterEach(() => rmSync(pasta, { recursive: true, force: true }));

  it("S9 ambiente > .env > padrão", () => {
    const env = join(pasta, ".env");
    expect(lerPrazo({ ambiente: {}, caminhoDoEnv: env })).toBe(PRAZO_PADRAO_MS);

    writeFileSync(env, "OUTRA=1\nDESLIGAMENTO_PRAZO_MS=30000\n");
    expect(lerPrazo({ ambiente: {}, caminhoDoEnv: env })).toBe(30_000);
    expect(lerPrazo({ ambiente: { DESLIGAMENTO_PRAZO_MS: "5000" }, caminhoDoEnv: env })).toBe(5_000);

    writeFileSync(env, "DESLIGAMENTO_PRAZO_MS=lixo\n");
    expect(lerPrazo({ ambiente: {}, caminhoDoEnv: env })).toBe(PRAZO_PADRAO_MS);
  });
});

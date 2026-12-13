/**
 * Supervisor do runner de dev da api (core/0024, D7). Lógica pura: o processo filho, o relógio e a saída são
 * injetados — a cola (`../dev-servidor.mjs`) passa os de verdade, os testes passam fakes.
 *
 * ## Por que existe
 *
 * O `ts-node-dev` reinicia com `child.kill("SIGTERM")`, sem espera. No Windows isso é `TerminateProcess`: a api
 * morre sem rodar ouvinte nenhum, e todo job ativo vira stall (até 150 s com a trava da core/0023). Aqui o restart
 * PEDE o desligamento por IPC (`{ tipo: "aurea:desligar" }`), espera a api sair sozinha por `prazo + 2 s` e só
 * então mata.
 *
 * ## Estados
 *
 * - `rodando`: api no ar.
 * - `desligando`: restart pedido; ao sair, sobe a nova.
 * - `encerrando`: o runner recebeu Ctrl+C; ao sair a api, sai o runner.
 * - `parado`: a api saiu sozinha (crash); sobe de novo na próxima mudança (o `--respawn` de antes).
 *
 * ⚠️ No Ctrl+C o runner NÃO manda IPC: o filho divide o console e já recebeu o SIGINT. E o runner nunca sai antes
 * do filho — no Windows, a morte do runner leva o filho junto (job object), no meio do desligamento.
 */

/** Espera de calmaria entre mudanças: um salvamento gera vários eventos em poucos ms. */
export const CALMARIA_MS = 300;

/** Folga do runner sobre o prazo da api, para ela conseguir logar o estouro e sair sozinha. */
export const FOLGA_MS = 2_000;

export const MENSAGEM_DESLIGAR = { tipo: "aurea:desligar" };

/**
 * @param {{
 *   iniciarFilho: () => {
 *     conectado: () => boolean,
 *     enviar: (mensagem: unknown) => void,
 *     matar: () => void,
 *     aoSair: (cb: (codigo: number | null) => void) => void,
 *     aoErro: (cb: (erro: Error) => void) => void
 *   },
 *   prazoMs: number,
 *   log: (linha: string) => void,
 *   agendar: (fn: () => void, ms: number) => unknown,
 *   cancelar: (timer: unknown) => void,
 *   sairDoRunner: (codigo: number) => void
 * }} d
 */
export function criarSupervisor(d) {
  const esperaMs = d.prazoMs + FOLGA_MS;

  /** @type {"rodando" | "desligando" | "encerrando" | "parado"} */
  let estado = "parado";
  /** @type {ReturnType<typeof d.iniciarFilho> | null} */
  let filho = null;
  let timerCalmaria = null;
  let timerMatar = null;
  let ultimaMudanca = "";
  let sinais = 0;

  const segundos = (ms) => String(ms / 1000).replace(".", ",");

  function cancelarMatar() {
    if (timerMatar !== null) d.cancelar(timerMatar);
    timerMatar = null;
  }

  function agendarMatar() {
    cancelarMatar();
    const alvo = filho;
    timerMatar = d.agendar(() => {
      timerMatar = null;
      d.log(`[dev] api não saiu em ${segundos(esperaMs)} s — encerrando à força.`);
      alvo?.matar();
    }, esperaMs);
  }

  function subir() {
    const atual = d.iniciarFilho();
    filho = atual;
    estado = "rodando";
    // Sem ouvinte de `error`, um `send` num canal já fechado (ERR_IPC_CHANNEL_CLOSED) derrubaria o runner — e, com
    // o `concurrently -k`, o túnel junto.
    atual.aoErro((erro) => d.log(`[dev] canal com a api: ${erro?.message ?? erro}`));
    atual.aoSair((codigo) => saiu(atual, codigo));
  }

  function saiu(quem, codigo) {
    if (quem !== filho) return; // saída atrasada de um filho antigo
    cancelarMatar();
    if (estado === "desligando") {
      subir();
      return;
    }
    if (estado === "encerrando") {
      filho = null;
      d.sairDoRunner(0);
      return;
    }
    estado = "parado";
    filho = null;
    d.log(`[dev] api saiu (código ${codigo ?? "?"}) — esperando mudança para subir de novo.`);
  }

  function pedirAoFilho() {
    if (!filho || !filho.conectado()) return;
    try {
      filho.enviar(MENSAGEM_DESLIGAR);
    } catch (erro) {
      d.log(`[dev] canal com a api: ${erro?.message ?? erro}`);
    }
  }

  function reiniciar() {
    timerCalmaria = null;
    if (estado === "rodando") {
      d.log(`[dev] ${ultimaMudanca} mudou — reiniciando.`);
      estado = "desligando";
      pedirAoFilho();
      agendarMatar();
    } else if (estado === "parado") {
      d.log(`[dev] ${ultimaMudanca} mudou — subindo a api.`);
      subir();
    }
    // `desligando`: a mudança entra no restart em curso. `encerrando`: o runner está saindo.
  }

  return {
    iniciar() {
      subir();
    },

    /** Um arquivo vigiado mudou. */
    mudou(caminho) {
      if (estado === "encerrando") return;
      ultimaMudanca = caminho;
      if (timerCalmaria !== null) d.cancelar(timerCalmaria);
      timerCalmaria = d.agendar(reiniciar, CALMARIA_MS);
    },

    /** O runner recebeu SIGINT/SIGHUP/SIGTERM. */
    sinal(nome) {
      sinais += 1;
      if (sinais > 1) {
        d.log(`[dev] segundo ${nome} — encerrando a api à força.`);
        filho?.matar();
        d.sairDoRunner(1);
        return;
      }
      if (timerCalmaria !== null) d.cancelar(timerCalmaria);
      timerCalmaria = null;
      if (estado === "parado" || !filho) {
        d.sairDoRunner(0);
        return;
      }
      // Sem IPC: o filho já recebeu o sinal do console. Só esperar (e matar se passar do prazo).
      estado = "encerrando";
      d.log(`[dev] ${nome} — esperando a api encerrar (até ${segundos(esperaMs)} s).`);
      agendarMatar();
    }
  };
}

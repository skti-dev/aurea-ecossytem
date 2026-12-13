import { randomUUID } from "crypto";
import type { HoldStore } from "./HoldStore";

/**
 * Trava de negócio da api (agendamento/0033). Um lugar SÓ: quem precisa serializar um trecho sobre uma chave Redis
 * chama o `comTrava`, nunca o `tentarSegurar` direto (o `travas.gate.spec.ts` trava isso).
 *
 * ## Por que renovada
 *
 * A trava é uma chave com `PX`, contada pelo relógio DO REDIS. No dev, o relógio da VM do Docker salta ~31 s, e toda
 * trava com ≤ 31 s restantes expira na hora — a de 30 s, sempre. Um relógio de servidor corrigido para a frente faz o
 * mesmo em prod. Só aumentar o prazo não se prova: o corpo da trava do pagamento chega a ~60 s no job, e o `timeout`
 * do Stripe limita a INATIVIDADE do socket, não a duração da chamada.
 *
 * - `duracaoMs` 120 s, renovada a cada `renovarACadaMs` 30 s: a menor sobra antes de uma renovação é ~90 s — **3×** o
 *   salto observado (o mesmo número da trava dos workers, `core/0023`).
 * - `renovacoesMaximas` 10: um corpo pendurado não segura a trava para sempre. Os ticks 1–10 renovam (o último aos
 *   ~300 s); o 11º avisa e para, e a chave some ≤ 120 s depois. Conta TICKS, não relógio: o `Date.now` é justamente o
 *   que salta.
 *
 * ⚠️ O custo: um processo que morre segurando a trava a prende por até 120 s (antes 30–60 s). Todo chamador falha
 * fechado (409/503/pula) — ver a seção D3 da spec `agendamento/0033`.
 */
export const TRAVA_DE_NEGOCIO = {
  duracaoMs: 120_000,
  renovarACadaMs: 30_000,
  renovacoesMaximas: 10
} as const;

export type ResultadoTrava<T> = { ok: true; valor: T } | { ok: false };

export interface Trava {
  /** Vai para o aviso: `[trava:<rotulo>]`. */
  rotulo: string;
  /** Só ids nas chaves — elas aparecem no aviso. */
  chaves: readonly string[];
}

/**
 * Roda `corpo` com as `chaves` seguras por este processo, renovando-as enquanto ele roda.
 *
 * - Chaves deduplicadas e tomadas EM ORDEM, sem espera (sem deadlock). Uma ocupada ⇒ solta as já tomadas e devolve
 *   `{ ok: false }` sem rodar o corpo. Redis fora ao segurar ⇒ rejeita (fail-closed).
 * - Trava perdida no meio (salto > 90 s, event loop parado, corpo > ~5 min) vira AVISO; o corpo não é interrompido —
 *   as escritas do banco são condicionais, e abortar no meio de uma chamada ao Stripe seria pior.
 * - Erro ao soltar vira aviso e NÃO troca o desfecho: o trabalho já foi feito, e o prazo limpa a chave.
 *
 * ⚠️ O corpo só DECIDE (spec D2b): ação demorada que não precisa da trava (reembolso, notificação, releitura que toma
 * a mesma trava) roda depois, fora dele.
 */
export async function comTrava<T>(
  holds: HoldStore,
  trava: Trava,
  corpo: () => Promise<T>
): Promise<ResultadoTrava<T>> {
  const prefixo = `[trava:${trava.rotulo}]`;
  const chaves = [...new Set(trava.chaves)].sort();
  const segredo = randomUUID();
  const avisadas = new Set<string>();

  const tomadas: string[] = [];
  try {
    for (const chave of chaves) {
      if (!(await holds.tentarSegurar(chave, segredo, TRAVA_DE_NEGOCIO.duracaoMs))) {
        await soltar(holds, prefixo, tomadas, segredo, avisadas);
        return { ok: false };
      }
      tomadas.push(chave);
    }
  } catch (erro) {
    await soltar(holds, prefixo, tomadas, segredo, avisadas);
    throw erro;
  }

  let encerrado = false;
  let renovando = false;
  let renovacoes = 0;

  const renovar = async (): Promise<void> => {
    for (const chave of chaves) {
      // Um tick no meio do laço quando o `finally` já começou a soltar não renova (nem avisa "perdida") depois do `del`.
      if (encerrado) return;
      if (avisadas.has(chave)) continue;
      try {
        if (!(await holds.prolongar(chave, segredo, TRAVA_DE_NEGOCIO.duracaoMs)) && !encerrado) {
          avisadas.add(chave);
          console.warn(`${prefixo} ⚠️ trava perdida durante a execução (${chave}) — outro processo pode ter entrado.`);
        }
      } catch (erro) {
        console.warn(`${prefixo} ⚠️ falha ao renovar (${chave}): ${(erro as Error).message}`);
      }
    }
  };

  const timer = setInterval(() => {
    if (encerrado || renovando) return;
    if (renovacoes >= TRAVA_DE_NEGOCIO.renovacoesMaximas) {
      clearInterval(timer);
      const minutos = (TRAVA_DE_NEGOCIO.renovacoesMaximas * TRAVA_DE_NEGOCIO.renovarACadaMs) / 60_000;
      console.warn(`${prefixo} ⚠️ corpo passou de ~${minutos} min; a trava deixa de ser renovada (${chaves.join(", ")}).`);
      return;
    }
    renovacoes += 1;
    renovando = true;
    void renovar().finally(() => {
      renovando = false;
    });
  }, TRAVA_DE_NEGOCIO.renovarACadaMs);
  // Não segura o desligamento do processo (core/0024).
  timer.unref?.();

  try {
    return { ok: true, valor: await corpo() };
  } finally {
    // Sem esperar um tick em voo: os comandos seguem em ordem pela mesma conexão, e um `prolongar` pendurado
    // prenderia a resposta.
    encerrado = true;
    clearInterval(timer);
    await soltar(holds, prefixo, chaves, segredo, avisadas);
  }
}

/** Solta cada chave; nunca lança. `liberar` falso só avisa se a perda não foi vista na renovação. */
async function soltar(
  holds: HoldStore,
  prefixo: string,
  chaves: readonly string[],
  segredo: string,
  avisadas: Set<string>
): Promise<void> {
  // core/0025 (D12): todas de uma vez — cada `liberar` tem prazo, e esperar uma por uma custaria N × prazo.
  await Promise.all(
    chaves.map(async (chave) => {
      try {
        if (!(await holds.liberar(chave, segredo)) && !avisadas.has(chave)) {
          console.warn(`${prefixo} ⚠️ trava já não era deste processo ao soltar (${chave}).`);
        }
      } catch (erro) {
        console.warn(`${prefixo} ⚠️ falha ao soltar (${chave}): ${(erro as Error).message}`);
      }
    })
  );
}

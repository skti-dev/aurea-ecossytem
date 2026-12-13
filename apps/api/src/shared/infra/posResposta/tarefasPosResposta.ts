/**
 * Trabalho de DEPOIS da resposta, para rotas anônimas que respondem igual em todo desfecho (core/0029, D4).
 *
 * A rota responde `202` sem esperar nada: o serviço só chama `disparar`, e o trabalho (leituras, limites, escrita) roda
 * num `setImmediate` — depois da escrita da resposta, e não só numa microtarefa, que rodaria antes da continuação do
 * `await` no controller — dentro de um `Promise.resolve().then(...)`, para que nem um `throw` síncrono escape.
 *
 * ## O descarte depende SÓ das chegadas — nunca da ocupação
 *
 * Um freio que descarta pela ocupação (vagas presas, fila cheia) vira oráculo: a ocupação é função da duração das
 * tarefas, e a duração é função do segredo (a conta/o pendente existe). Quem ataca prende as vagas, manda o pedido da
 * vítima e depois o de um endereço seu — e o e-mail do canário chegar ou não conta o segredo. O `invariantes-guard` da
 * 0029 derrubou três versões assim (descarte com 32 vagas; fila de 1024; teto físico da fila sob o bcrypt engasgando o
 * processo). Aqui a decisão é tomada antes de qualquer trabalho, só pelo número de pedidos que chegaram nesta janela de
 * 1 s; admitido, o pedido **sempre** roda — no máximo espera na fila, que não tem teto. A memória da fila fica limitada
 * pelas admissões × a duração de um engasgo (50/s × 10 min ≈ 30 000 closures pequenas).
 *
 * ⚠️ Quem acrescentar um `if (fila.length > N)` ou `if (emAndamento.size >= N)` que descarte reabre o canal. O gate
 * `core/posResposta.gate.spec.ts` trava a forma deste arquivo.
 *
 * O envio de e-mail NÃO roda dentro da tarefa contada: o serviço o dispara ao fim dela e o registra em `acompanhar`,
 * que só serve para os testes esperarem — não ocupa vaga.
 *
 * Por processo: com mais de uma instância da api, os números multiplicam (#113).
 */

/** Pedidos admitidos por segundo, por rota, por processo. Acima disso, descartados — o `202` é o mesmo. */
export const ADMISSOES_POR_SEGUNDO = 50;

/** Tarefas rodando ao mesmo tempo, por rota. Só decide começar agora × esperar na fila; nunca descarta. */
export const CONCORRENCIA_POS_RESPOSTA = 8;

interface Opcoes {
  admissoesPorSegundo: number;
  concorrencia: number;
  rotulo: string;
  /** Só para testes. */
  agora?: () => number;
}

/** O que `estado()` devolve. Nomeado: o gate lê os corpos casando chaves, e um tipo literal no retorno o confundiria. */
export interface EstadoTarefas {
  emAndamento: number;
  naFila: number;
  descartados: number;
}

interface Trabalho {
  trabalho: () => Promise<void>;
  descreverFalha: (e: unknown) => string;
}

export class TarefasPosResposta {
  private janela = -1;
  private chegadas = 0;
  private avisouNaJanela = false;
  private descartados = 0;
  private readonly emAndamento = new Set<Promise<void>>();
  private readonly fila: Trabalho[] = [];
  private readonly acompanhadas = new Set<Promise<unknown>>();

  constructor(private readonly o: Opcoes) {}

  /**
   * Síncrono e nunca lança. `descreverFalha` devolve a linha do log já sem o destino (o chamador passa
   * `(e) => semDestino(e, email)`): este mecanismo nunca vê o e-mail, então não pode logá-lo por descuido.
   */
  disparar(trabalho: () => Promise<void>, descreverFalha: (e: unknown) => string): void {
    const segundo = Math.floor((this.o.agora ?? Date.now)() / 1000);
    if (segundo !== this.janela) {
      this.janela = segundo;
      this.chegadas = 0;
      this.avisouNaJanela = false;
    }
    this.chegadas += 1;
    if (this.chegadas > this.o.admissoesPorSegundo) return this.descartar();
    this.entrar({ trabalho, descreverFalha });
  }

  /** A cadeia do envio, fora das vagas. Só para os testes esperarem: não conta em nada. */
  acompanhar(promessa: Promise<unknown>): void {
    this.acompanhadas.add(promessa);
    void promessa.finally(() => this.acompanhadas.delete(promessa)).catch(() => undefined);
  }

  private descartar(): void {
    this.descartados += 1;
    // Um log por janela: acima do teto, um por pedido faria da rota um amplificador de log.
    if (this.avisouNaJanela) return;
    this.avisouNaJanela = true;
    console.warn(`[${this.o.rotulo}] freio cheio (${this.o.admissoesPorSegundo}/s) — descartando nesta janela`);
  }

  private entrar(t: Trabalho): void {
    if (this.emAndamento.size < this.o.concorrencia) this.comecar(t);
    else this.fila.push(t);
  }

  private comecar(t: Trabalho): void {
    const tarefa: Promise<void> = new Promise((pronto) => {
      setImmediate(() => {
        void Promise.resolve()
          .then(t.trabalho)
          .catch((e) => {
            try {
              console.warn(`[${this.o.rotulo}] falha`, t.descreverFalha(e));
            } catch {
              // Um `descreverFalha` que lança não pode virar `unhandledRejection` (C12 da crítica).
            }
          })
          .finally(() => {
            this.emAndamento.delete(tarefa);
            pronto();
            const proxima = this.fila.shift();
            if (proxima) this.comecar(proxima);
          });
      });
    });
    // A vaga é tomada já, de forma síncrona: o pedido seguinte do mesmo tique a vê ocupada.
    this.emAndamento.add(tarefa);
  }

  /** Para os testes e para a operação. */
  estado(): EstadoTarefas {
    return { emAndamento: this.emAndamento.size, naFila: this.fila.length, descartados: this.descartados };
  }

  /** Só para testes: espera as tarefas, a fila e as cadeias acompanhadas terminarem. */
  async aguardarParaTestes(): Promise<void> {
    while (this.emAndamento.size + this.fila.length + this.acompanhadas.size > 0) {
      await Promise.allSettled([...this.emAndamento, ...this.acompanhadas]);
    }
  }

  /** Só para testes: o registro é de módulo, e um caso que deixa tarefas penduradas não pode contaminar o próximo. */
  reiniciarParaTestes(): void {
    this.emAndamento.clear();
    this.fila.length = 0;
    this.acompanhadas.clear();
    this.janela = -1;
    this.chegadas = 0;
    this.avisouNaJanela = false;
    this.descartados = 0;
  }
}

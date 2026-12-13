/**
 * Limite de trabalho EM VOO (agendamento/0023, N3 da 2ª passada do invariantes-guard).
 *
 * A rota de pedir código responde `202` antes de o serviço rodar (é isso que tira tempo, Redis e
 * erro de dentro da resposta). O preço: cada requisição custa quase nada a quem ataca e deixa aqui
 * uma promessa e uma fila no pool do Prisma. Este semáforo põe um teto nisso. Cheio, o pedido é
 * DESCARTADO em silêncio — a resposta é o mesmo `202` — e nenhuma consulta acontece.
 *
 * ⚠️ É por PROCESSO: com mais de uma instância da api, o limite multiplica (#113 do roadmap).
 */
export class LimiteEmVoo {
  private emVoo = 0;
  private descartados = 0;

  constructor(
    readonly maximo: number,
    private readonly rotulo: string
  ) {}

  /**
   * Roda `trabalho` se houver vaga; senão descarta, registra e devolve `false`. A vaga volta no
   * `finally`, com sucesso ou erro. O `trabalho` é disparado, não aguardado por quem chama.
   */
  disparar(trabalho: () => Promise<void>, aoFalhar: (e: unknown) => void): boolean {
    if (this.emVoo >= this.maximo) {
      this.descartados += 1;
      // Sem destino nem tenant: é para a operação ver que o semáforo encheu, não quem pediu.
      console.warn(`[${this.rotulo}:descartado] emVoo=${this.emVoo} total=${this.descartados}`);
      return false;
    }
    this.emVoo += 1;
    void (async () => {
      try {
        await trabalho();
      } catch (e) {
        aoFalhar(e);
      } finally {
        this.emVoo -= 1;
      }
    })();
    return true;
  }

  /** Para os testes e para a operação. */
  estado(): { emVoo: number; descartados: number } {
    return { emVoo: this.emVoo, descartados: this.descartados };
  }
}

/** Máximo de pedidos de código sendo processados ao mesmo tempo, por processo. */
export const MAX_CODIGOS_EM_VOO = 20;

/** O semáforo da rota `POST /consumidor/codigo`. */
export const pedidosDeCodigoEmVoo = new LimiteEmVoo(MAX_CODIGOS_EM_VOO, "consumidor:codigo");

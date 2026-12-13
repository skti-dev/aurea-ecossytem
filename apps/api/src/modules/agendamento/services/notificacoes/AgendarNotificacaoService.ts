import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import { MAX_LEMBRETES } from "@aurea/contracts";
import { ObterConfigService } from "../config/ObterConfigService";
import type { Relogio } from "../../motor/Relogio";
import {
  ATRASO_AVISO_NOVA_RESERVA_MS,
  jobIdAvisoNovaReserva,
  jobIdLembrete,
  type FilaNotificacoes,
  type NotificacaoJob
} from "./FilaNotificacoes";

/**
 * Fachada de enfileiramento das notificações (0006) — o ÚNICO ponto que os serviços de reserva
 * conhecem. Cada método enfileira o evento imediato e cuida do lembrete (agenda/cancela/recalcula
 * por `jobId` determinístico). Não envia nada: só põe jobs na `FilaNotificacoes`. Os serviços de
 * reserva chamam ISTO envolto em try/catch — Redis fora nunca derruba a mutação de negócio.
 *
 * ISOLAMENTO (invariante 1): recebe o `tenantId` já resolvido na rota e lê a reserva/config
 * sempre por ele; o job carrega o `tenantId` adiante.
 */
@injectable()
export class AgendarNotificacaoService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject("FilaNotificacoes") private readonly fila: FilaNotificacoes,
    @inject(ObterConfigService) private readonly obterConfig: ObterConfigService,
    @inject("Relogio") private readonly relogio: Relogio
  ) {}

  /**
   * Confirmação: aviso imediato + agenda os lembretes (os que estiverem ligados e no futuro) + o aviso de nova
   * reserva ao DONO (0032), agendado com atraso (`ATRASO_AVISO_NOVA_RESERVA_MS`).
   *
   * O aviso ao dono roda num bloco INDEPENDENTE (`finally`): um erro nos lembretes não o impede, e um erro nele
   * só é logado — nunca derruba o que o cliente recebe. Se ele está ligado, quem decide é o worker (D5).
   */
  async aoConfirmar(tenantId: string, reservaId: string): Promise<void> {
    try {
      await this.fila.enfileirar(this.job(tenantId, reservaId, "confirmacao"));
      await this.reprogramarLembretes(tenantId, reservaId);
    } finally {
      await this.semDerrubar("aviso de nova reserva", () =>
        this.fila.agendar(
          this.job(tenantId, reservaId, "aviso_nova_reserva"),
          ATRASO_AVISO_NOVA_RESERVA_MS,
          jobIdAvisoNovaReserva(reservaId)
        )
      );
    }
  }

  /** Cancelamento (painel ou token): aviso imediato + cancela TODOS os lembretes pendentes. */
  async aoCancelar(tenantId: string, reservaId: string): Promise<void> {
    await this.fila.enfileirar(this.job(tenantId, reservaId, "cancelamento"));
    await this.removerLembretes(reservaId);
  }

  /**
   * Cancelamento feito pelo CLIENTE (token / "Minhas reservas" — 0032, #152): o mesmo do `aoCancelar` + o aviso ao
   * DONO. Só o `CancelarReservaPorTokenService` chama — o cancelamento do painel segue no `aoCancelar`, sem aviso.
   *
   * Se o aviso de nova reserva ainda ESPERA o atraso, ele é removido e nenhum aviso sai (D6: o dono não ouve falar
   * de uma reserva que existiu por menos de 2 min — fecha o ciclo anônimo hold → confirmar → cancelar). Bloco
   * independente, como no `aoConfirmar`.
   */
  async aoCancelarPeloCliente(tenantId: string, reservaId: string): Promise<void> {
    try {
      await this.aoCancelar(tenantId, reservaId);
    } finally {
      await this.semDerrubar("aviso de cancelamento", async () => {
        if (await this.fila.removerSePendente(jobIdAvisoNovaReserva(reservaId))) return;
        await this.fila.enfileirar(this.job(tenantId, reservaId, "aviso_cancelamento_cliente"));
      });
    }
  }

  /** Roda um enfileiramento do aviso ao dono sem deixar o erro subir (fail-open, só loga). */
  private async semDerrubar(oque: string, fn: () => Promise<void>): Promise<void> {
    try {
      await fn();
    } catch (e) {
      console.error(`[notificacao] falha ao enfileirar ${oque}: ${(e as Error).message}`);
    }
  }

  /** Reagendamento (painel): aviso imediato + recalcula os lembretes para o novo horário. */
  async aoReagendar(tenantId: string, reservaId: string): Promise<void> {
    await this.fila.enfileirar(this.job(tenantId, reservaId, "reagendamento"));
    await this.reprogramarLembretes(tenantId, reservaId);
  }

  private job(tenantId: string, reservaId: string, tipo: NotificacaoJob["tipo"]): NotificacaoJob {
    return { tenantId, reservaId, tipo };
  }

  /**
   * Remove TODOS os slots de lembrete da reserva (`0..MAX_LEMBRETES-1`), independente de quantos
   * havia. Remover slot inexistente é no-op (`FilaNotificacoes.remover`), então é seguro e
   * idempotente — inclusive quando a lista encolheu entre um agendamento e o seguinte.
   */
  private async removerLembretes(reservaId: string): Promise<void> {
    for (let i = 0; i < MAX_LEMBRETES; i++) {
      await this.fila.remover(jobIdLembrete(reservaId, i));
    }
  }

  /**
   * (Re)agenda os lembretes ancorados no item MAIS CEDO da reserva. Remove SEMPRE todos os slots
   * antes (idempotência + recálculo no reagendamento + limpeza de órfão quando a lista encolhe).
   * Agenda um job por lembrete configurado (em MINUTOS antes), no slot do seu índice, só se o
   * instante do lembrete ainda for futuro. Lista vazia (`[]`) = lembretes desligados → nada é agendado.
   */
  private async reprogramarLembretes(tenantId: string, reservaId: string): Promise<void> {
    await this.removerLembretes(reservaId);

    const minutosLista = (await this.obterConfig.execute({ tenantId })).lembretesMinutosAntes;
    if (minutosLista.length === 0) return;

    const primeiro = await this.prisma.reservaServico.findFirst({
      where: { tenantId, reservaId },
      orderBy: { inicio: "asc" },
      select: { inicio: true }
    });
    if (!primeiro) return;

    const agoraMs = this.relogio.agora().getTime();
    for (let i = 0; i < minutosLista.length; i++) {
      const minutos = minutosLista[i]!;
      const quandoLembrarMs = primeiro.inicio.getTime() - minutos * 60_000;
      const delayMs = quandoLembrarMs - agoraMs;
      if (delayMs <= 0) continue; // este lembrete já passou → pula (os demais seguem)

      await this.fila.agendar(
        this.job(tenantId, reservaId, "lembrete"),
        delayMs,
        jobIdLembrete(reservaId, i)
      );
    }
  }
}

import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import { DateTime } from "luxon";
import { atendimentosConflitam, type AgendamentoConfig, type ReservaPainel } from "@aurea/contracts";
import { AppError } from "../../../../shared/errors/AppError";
import { ObterConfigService } from "../config/ObterConfigService";
import { CalcularSlotsService } from "../slots/CalcularSlotsService";
import { hojeNoFuso } from "../../motor/tempo";
import type { HoldStore } from "../../../../shared/infra/contadores/HoldStore";
import { comTrava } from "../../../../shared/infra/contadores/comTrava";
import type { Relogio } from "../../motor/Relogio";
import { montarReservaPainel } from "./montarReservaPainel";
import {
  OcupacaoEmDisputa,
  OcupacaoIndisponivel,
  comTransacaoDeOcupacao,
  garantirOcupacaoLivre
} from "./ocupacao";
import { AgendarNotificacaoService } from "../notificacoes/AgendarNotificacaoService";
import { comPrazo } from "../../../../shared/infra/comPrazo";
import { PRAZO_ENFILEIRAR_POS_COMMIT_MS } from "../notificacoes/FilaNotificacoes";

interface Entrada {
  tenantId: string;
  reservaId: string;
  itemId: string;
  /** Novo instante do atendimento (ISO com offset). Canonizado por ms no servidor. */
  novoInicio: string;
}

/**
 * Reagenda/adianta UM item de uma reserva confirmada, pelo painel do assinante (0004). Mantém
 * profissional e serviço (duração snapshot preservada). Reusa o MOTOR (0002) para revalidar que o
 * novo instante é um slot livre agora — EXCLUINDO o próprio item da ocupação — e grava sob a TRAVA
 * DA OCUPAÇÃO (0034, `ocupacao.ts`): por profissional, no banco, com releitura por intervalo. (Até a
 * 0033 era a chave Redis do instante, que não barrava um hold de outra duração sobreposto.)
 *
 * 0027 — e uma trava da RESERVA por fora de tudo. A do slot é por profissional e instante: dois
 * operadores movendo, ao mesmo tempo, dois itens da mesma reserva para o mesmo horário com
 * profissionais DIFERENTES pegavam chaves diferentes, e os dois liam a reserva antes de qualquer
 * gravação — nenhum via o conflito da 0022, e o cliente ficava em dois lugares. Com a trava tomada
 * ANTES da leitura, "ler → checar → gravar" de uma reserva nunca roda duas vezes ao mesmo tempo, e
 * quem entra depois já lê a gravação de quem saiu. Ordem fixa reserva → slot, nenhuma espera:
 * sem deadlock.
 *
 * INVARIANTE 1: reserva por `{ id, tenantId }`, item dentro dela; nunca `token`. A chave da trava
 * da reserva carrega o `tenantId` da sessão: um id de outra empresa só tranca uma chave do próprio
 * tenant, que ninguém de lá usa.
 * SUPERFÍCIE: fail-closed — trava da reserva tomada → 409; ocupação sobreposta → 409 SLOT_INDISPONIVEL; trava da
 * ocupação em disputa → 409 SLOT_EM_HOLD; nada gravado. 0033: a trava da reserva pelo `comTrava` (renovada).
 */
@injectable()
export class ReagendarItemService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject(ObterConfigService) private readonly obterConfig: ObterConfigService,
    @inject(CalcularSlotsService) private readonly calcular: CalcularSlotsService,
    @inject("HoldStore") private readonly holds: HoldStore,
    @inject("Relogio") private readonly relogio: Relogio,
    @inject(AgendarNotificacaoService)
    private readonly notificacoes: AgendarNotificacaoService
  ) {}

  async execute(entrada: Entrada): Promise<ReservaPainel> {
    const { tenantId, reservaId } = entrada;

    // 0027 — a trava da reserva vem ANTES da leitura (ver o docstring da classe). Soltá-la nunca troca o desfecho
    // (o `comTrava` só avisa): se o store cair DEPOIS da gravação, lançar transformaria um reagendamento feito em 500,
    // e a nova tentativa do operador passaria de novo — com o aviso de remarcação em dobro.
    const r = await comTrava(
      this.holds,
      { rotulo: "reagendar-reserva", chaves: [`reagendar:${tenantId}:${reservaId}`] },
      () => this.moverItem(entrada)
    );
    if (!r.ok) {
      throw new AppError(
        "Esta reserva está sendo alterada agora. Tente de novo em instantes.",
        409,
        "RESERVA_EM_ALTERACAO"
      );
    }
    const tz = r.valor;

    // Daqui para baixo, FORA da trava: a gravação já garantiu que não há sobreposição, e uma fila
    // de notificação lenta não pode trancar a reserva para os outros operadores.
    // Aviso de remarcação + recálculo do lembrete para o novo horário (0006). Fail-open.
    // core/0025 (D6): com prazo, como o `aoConfirmar`.
    try {
      await comPrazo(this.notificacoes.aoReagendar(tenantId, reservaId), PRAZO_ENFILEIRAR_POS_COMMIT_MS, () =>
        console.warn(`[notificacao] reagendamento ainda enfileirando após o prazo (reserva ${reservaId}, tenant ${tenantId}).`)
      );
    } catch (e) {
      console.error(`[notificacao] falha ao enfileirar reagendamento: ${(e as Error).message}`);
    }

    const atual = await this.prisma.reserva.findFirst({
      where: { id: reservaId, tenantId },
      include: { itens: true }
    });
    return montarReservaPainel(this.prisma, tenantId, tz, atual!, this.relogio.agora());
  }

  /**
   * "Ler → checar → gravar", sob a trava da reserva. Devolve o fuso do tenant (a resposta usa).
   */
  private async moverItem({ tenantId, reservaId, itemId, novoInicio }: Entrada): Promise<string> {
    const reserva = await this.prisma.reserva.findFirst({
      where: { id: reservaId, tenantId },
      include: { itens: true }
    });
    if (!reserva) {
      throw new AppError("Reserva não encontrada.", 404, "RESERVA_NOT_FOUND");
    }
    if (reserva.status !== "confirmada") {
      throw new AppError(
        "Só reservas confirmadas podem ser reagendadas.",
        409,
        "RESERVA_NAO_EDITAVEL"
      );
    }

    const item = reserva.itens.find((i) => i.id === itemId);
    if (!item) {
      throw new AppError("Item da reserva não encontrado.", 404, "RESERVA_ITEM_NOT_FOUND");
    }

    // Canoniza o novo instante por ms (nunca por string ISO crua).
    const inicioDt = DateTime.fromISO(novoInicio);
    if (!inicioDt.isValid) {
      throw new AppError("Instante inválido.", 400, "INICIO_INVALIDO");
    }
    const novoInicioMs = inicioDt.toMillis();
    const fimMs = novoInicioMs + item.duracaoMin * 60 * 1000;

    // 0022 + 0049 — o item não pode cair em cima de OUTRO item da mesma reserva. Por padrão (0022) o cliente é uma
    // pessoa só, e conta qualquer profissional; com a opção do estabelecimento (0049, #94), sobrepor com OUTRO
    // profissional passa, e com o MESMO, nunca. O motor não enxerga outro profissional. `reserva.itens` já veio preso a
    // `{ id, tenantId }`, e a reserva é confirmada, então todos os itens são ocupação real. O próprio item fica de fora:
    // movê-lo dentro do horário atual vale. (A trava da reserva, 0027, já está tomada — é ela que garante que estes
    // itens são os atuais.)
    // Ordem (AJ-2 da 0049): o MESMO profissional é recusado antes de ler a config — a opção nunca o libera, então não
    // gasta consulta. Só uma sobreposição com OUTRO profissional lê a config para decidir.
    const movido = { inicioMs: novoInicioMs, fimMs, profissionalId: item.profissionalId };
    const sobrepostos = reserva.itens
      .filter((outro) => outro.id !== item.id)
      .map((outro) => ({
        inicioMs: outro.inicio.getTime(),
        fimMs: outro.fim.getTime(),
        profissionalId: outro.profissionalId
      }))
      .filter((outro) => atendimentosConflitam(movido, outro, false));
    const conflitoNaReserva = () =>
      new AppError(
        "Este cliente já tem outro serviço desta reserva nesse horário.",
        409,
        "ITEM_CONFLITA_NA_RESERVA"
      );
    if (sobrepostos.some((outro) => atendimentosConflitam(movido, outro, true))) {
      throw conflitoNaReserva();
    }
    let config: AgendamentoConfig | undefined;
    if (sobrepostos.length > 0) {
      config = await this.obterConfig.execute({ tenantId });
      if (!config.permiteAtendimentoSimultaneo) throw conflitoNaReserva();
    }

    const tz = (config ?? (await this.obterConfig.execute({ tenantId }))).timezone;
    // O motor recebe DATA CIVIL (YYYY-MM-DD). O dia é o do INÍCIO no fuso do tenant (se o fim
    // cruzar a meia-noite, o slot vive no dia do início).
    const diaCivil = hojeNoFuso(new Date(novoInicioMs), tz);

    const resp = await this.calcular.execute({
      tenantId,
      profissionalId: item.profissionalId,
      servicoId: item.servicoId,
      de: diaCivil,
      ate: diaCivil,
      excluirReservaServicoId: item.id,
      // 0025 (R4): a duração CONGELADA do item, a mesma do `fimMs` acima — com os acréscimos das
      // opções, e sem depender de o lojista ter mudado a duração do serviço depois. As escolhas
      // não são tocadas: o `update` abaixo grava só `inicio` e `fim`.
      duracaoMin: item.duracaoMin
    });
    const slots = resp.dias.find((d) => d.dia === diaCivil)?.slots ?? [];
    const livre = slots.some(
      (s) => DateTime.fromISO(s.inicio).toMillis() === novoInicioMs
    );
    if (!livre) {
      throw new AppError("Horário indisponível.", 409, "SLOT_INDISPONIVEL");
    }

    // 0034 — grava sob a trava da ocupação do profissional, relendo por INTERVALO (o próprio item fora). O motor acima
    // leu sem trava: um hold de outra duração, ou o reagendar de outra reserva, pode ter gravado por cima no meio.
    // `updateMany` com `tenantId` e `reservaId` (guard A6): o item é da reserva que a trava 0027 segura.
    let gravou: number;
    try {
      gravou = await comTransacaoDeOcupacao(
        this.prisma,
        { tenantId, profissionalIds: [item.profissionalId] },
        async (tx) => {
          await garantirOcupacaoLivre(tx, {
            tenantId,
            agora: this.relogio.agora(),
            itens: [{ profissionalId: item.profissionalId, inicio: new Date(novoInicioMs), fim: new Date(fimMs) }],
            ignorar: { itemId: item.id }
          });
          const r = await tx.reservaServico.updateMany({
            where: { id: item.id, tenantId, reservaId },
            data: { inicio: new Date(novoInicioMs), fim: new Date(fimMs) }
          });
          // 0043 (D3): "faltou e remarquei" — mover o atendimento tira a falta, na mesma transação.
          if (r.count === 1) {
            await tx.reserva.updateMany({
              where: { id: reservaId, tenantId, faltaEm: { not: null } },
              data: { faltaEm: null }
            });
          }
          return r.count;
        }
      );
    } catch (erro) {
      if (erro instanceof OcupacaoIndisponivel) {
        throw new AppError("Horário indisponível.", 409, "SLOT_INDISPONIVEL");
      }
      if (erro instanceof OcupacaoEmDisputa) {
        throw new AppError("Horário sendo reservado por outra pessoa.", 409, "SLOT_EM_HOLD");
      }
      throw erro;
    }
    if (gravou !== 1) {
      // Não deveria acontecer sob a trava da reserva (0027): defesa.
      throw new AppError(
        "Só reservas confirmadas podem ser reagendadas.",
        409,
        "RESERVA_NAO_EDITAVEL"
      );
    }

    return tz;
  }
}

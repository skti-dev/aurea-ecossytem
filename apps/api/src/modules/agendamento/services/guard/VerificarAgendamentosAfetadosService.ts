import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import type { DiaSemana } from "@aurea/contracts";
import { AppError } from "../../../../shared/errors/AppError";
import { ObterConfigService } from "../config/ObterConfigService";
import type { Relogio } from "../../motor/Relogio";
import {
  diaSemanaNoFuso,
  hojeNoFuso,
  intervalosSobrepoem,
  projetarLocalNoFuso
} from "../../motor/tempo";
import { ocupacaoAtivaWhere } from "../reservas/ocupacao";

/** Uma faixa proposta de expediente (mesma forma do contrato de disponibilidade). */
export interface FaixaProposta {
  diaSemana: DiaSemana;
  horaInicio: string;
  horaFim: string;
}

/**
 * A mudança que está prestes a ser gravada, para o guard comparar contra as reservas
 * marcadas ANTES de escrever:
 * - `faixas` com `profissionalId` = expediente específico daquele profissional;
 * - `faixas` com `profissionalId: null` = expediente GERAL (afeta os seguidores);
 * - `bloqueio` = novo bloqueio (profissional específico ou estabelecimento inteiro).
 */
export type MudancaExpediente =
  | { tipo: "faixas"; profissionalId: string | null; faixas: FaixaProposta[] }
  | { tipo: "bloqueio"; profissionalId: string | null; inicio: Date; fim: Date };

export interface ContextoExpediente {
  tenantId: string;
  mudanca: MudancaExpediente;
}

/** Referência a um item de reserva que a mudança proposta invalidaria. (0017) */
export interface ItemAfetadoRef {
  reservaId: string;
  itemId: string;
}

/**
 * Guard das mutações de expediente/bloqueio (0007 projetou; a 0003 liga à entidade real):
 * bloqueia alteração que INVALIDE uma reserva já marcada (`confirmada` ou hold ativo, futura)
 * com `AppError(409, "AGENDAMENTO_AFETADO")`.
 *
 * Reaproveita a projeção de `motor/tempo.ts` (`projetarLocalNoFuso` + `intervalosSobrepoem`)
 * para materializar a reserva no fuso do tenant e compará-la com o estado PROPOSTO — sem
 * duplicar a lógica de instante. INVARIANTE 1: a enumeração de seguidores E a de reservas
 * filtram SEMPRE por `tenantId`.
 */
@injectable()
export class VerificarAgendamentosAfetadosService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject(ObterConfigService) private readonly obterConfig: ObterConfigService,
    @inject("Relogio") private readonly relogio: Relogio
  ) {}

  /**
   * Barra a mudança se ela invalidar QUALQUER reserva marcada. (0003)
   * Mesmo contrato de sempre para os chamadores que gravam expediente/bloqueio.
   */
  async execute(ctx: ContextoExpediente): Promise<void> {
    const afetados = await this.listar(ctx);
    if (afetados.length > 0) throw this.conflito();
  }

  /**
   * A mesma verificação do `execute`, mas ENUMERANDO os itens afetados em vez de lançar no
   * primeiro. (0017) É o que permite ao painel mostrar ao lojista o que exatamente ficaria de
   * fora — e conduzir a resolução — antes de tentar gravar. Não grava nada.
   *
   * INVARIANTE 1: as duas consultas (seguidores e itens) filtram SEMPRE por `tenantId`.
   */
  async listar({ tenantId, mudanca }: ContextoExpediente): Promise<ItemAfetadoRef[]> {
    const agora = this.relogio.agora();

    // Profissionais no escopo da mudança (sempre com tenantId — IG1).
    const profIds = await this.profissionaisAfetados(tenantId, mudanca);
    // profIds === null → escopo "todos" (bloqueio do estabelecimento inteiro).
    if (profIds !== null && profIds.length === 0) return [];

    // Materializa os ITENS de reserva (0009) do escopo afetado — cada item tem seu próprio
    // profissional e instante. Filtra SEMPRE por `tenantId` no item; o status pela relação pai.
    const itens = await this.prisma.reservaServico.findMany({
      where: {
        tenantId,
        ...(profIds ? { profissionalId: { in: profIds } } : {}),
        inicio: { gte: agora },
        // 0034: o MESMO predicado do motor e da trava da ocupação.
        reserva: ocupacaoAtivaWhere(agora)
      },
      select: { id: true, reservaId: true, inicio: true, fim: true },
      // Cronológica: o `listar` (0017) devolve os conflitos na ordem em que acontecem.
      orderBy: { inicio: "asc" }
    });
    if (itens.length === 0) return [];

    const tz = (await this.obterConfig.execute({ tenantId })).timezone;
    const afetados: ItemAfetadoRef[] = [];
    const afetado = (r: { id: string; reservaId: string }) =>
      afetados.push({ reservaId: r.reservaId, itemId: r.id });

    for (const r of itens) {
      const iniMs = r.inicio.getTime();
      const fimMs = r.fim.getTime();

      if (mudanca.tipo === "bloqueio") {
        // Um novo bloqueio que se sobrepõe a uma reserva marcada a invalida.
        if (intervalosSobrepoem(iniMs, fimMs, mudanca.inicio.getTime(), mudanca.fim.getTime())) {
          afetado(r);
        }
      } else {
        // Expediente proposto: a reserva tem de continuar COBERTA por alguma faixa do dia.
        const dataISO = hojeNoFuso(r.inicio, tz);
        const dia = diaSemanaNoFuso(dataISO, tz);
        const coberta = mudanca.faixas
          .filter((f) => f.diaSemana === dia)
          .some((f) => {
            const iniFaixa = projetarLocalNoFuso(dataISO, f.horaInicio, tz);
            const fimFaixa = projetarLocalNoFuso(dataISO, f.horaFim, tz);
            return iniFaixa <= iniMs && fimMs <= fimFaixa;
          });
        if (!coberta) afetado(r);
      }
    }

    // Ordem cronológica: o painel resolve os conflitos na ordem em que eles acontecem.
    return afetados;
  }

  /** `null` = todos os profissionais do tenant (bloqueio do estabelecimento inteiro). */
  private async profissionaisAfetados(
    tenantId: string,
    mudanca: MudancaExpediente
  ): Promise<string[] | null> {
    if (mudanca.profissionalId) return [mudanca.profissionalId];

    // profissionalId null: geral (afeta seguidores) OU bloqueio do estabelecimento (todos).
    if (mudanca.tipo === "bloqueio") return null;

    const seguidores = await this.prisma.profissional.findMany({
      where: { tenantId, segueExpedienteGeral: true },
      select: { id: true }
    });
    return seguidores.map((p) => p.id);
  }

  private conflito(): AppError {
    return new AppError(
      "A alteração invalida um horário já agendado.",
      409,
      "AGENDAMENTO_AFETADO"
    );
  }
}

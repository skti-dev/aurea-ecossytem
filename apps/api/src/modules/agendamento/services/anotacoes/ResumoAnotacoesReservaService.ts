import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import { ResumoAnotacoesReserva } from "@aurea/contracts";
import { AppError } from "../../../../shared/errors/AppError";
import { ObterConfigService } from "../config/ObterConfigService";
import { chaveDaReserva, chaveParaColunas } from "../clientes/consultaClientes";
import { chavesDoGrupo } from "../juncao/grupoDoCliente";
import { anotacaoSelect, montarAnotacoes, ordemAnotacoes } from "./montarAnotacoes";

/**
 * `GET /modules/agendamento/reservas/:reservaId/anotacoes` (agendamento/0045) — o quadro do detalhe da reserva na
 * agenda: quantas notas o cliente da reserva tem e a mais recente. Consulta à parte (D5): a agenda e o
 * `ReservaPainel` não mudam.
 *
 * INVARIANTE 1: a reserva é lida por `{ id, tenantId }` (outro tenant ⇒ `404`, sem tocar as notas); a chave sai da
 * própria reserva (`chaveDaReserva`, a regra do agrupamento) e as notas são lidas por ela NO MESMO tenant.
 */
@injectable()
export class ResumoAnotacoesReservaService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject(ObterConfigService) private readonly obterConfig: ObterConfigService
  ) {}

  async execute({ tenantId, reservaId }: { tenantId: string; reservaId: string }): Promise<ResumoAnotacoesReserva> {
    const reserva = await this.prisma.reserva.findFirst({
      where: { id: reservaId, tenantId },
      select: { consumidorEmail: true, consumidorTelefone: true }
    });
    if (!reserva) throw new AppError("Reserva não encontrada.", 404, "RESERVA_NOT_FOUND");

    const chave = chaveDaReserva(reserva);
    if (!chave) return ResumoAnotacoesReserva.parse({ total: 0, ultima: null });

    // 0048: as notas do GRUPO do cliente da reserva (todas as chaves dele), no mesmo tenant.
    const { chaves } = await chavesDoGrupo(this.prisma, tenantId, chave);
    const where = { tenantId, OR: chaves.map(chaveParaColunas) };
    const [total, ultima] = await Promise.all([
      this.prisma.anotacaoCliente.count({ where }),
      this.prisma.anotacaoCliente.findFirst({ where, select: anotacaoSelect, orderBy: ordemAnotacoes })
    ]);
    if (!ultima) return ResumoAnotacoesReserva.parse({ total: 0, ultima: null });

    const tz = (await this.obterConfig.execute({ tenantId })).timezone;
    const [montada] = await montarAnotacoes(this.prisma, tenantId, tz, [ultima]);
    return ResumoAnotacoesReserva.parse({ total, ultima: montada });
  }
}

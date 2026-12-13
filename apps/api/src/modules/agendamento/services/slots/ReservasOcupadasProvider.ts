import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import type { IntervaloOcupado } from "../../motor/gerarSlots";
import type { Relogio } from "../../motor/Relogio";
import { ocupacaoAtivaWhere } from "../reservas/ocupacao";

export interface ContextoOcupados {
  tenantId: string;
  profissionalId: string;
  de: Date;
  ate: Date;
  /**
   * (0004) Item a IGNORAR na ocupação — usado ao reagendar, para o próprio horário atual do
   * item não bloquear a si mesmo. Ausente = nada excluído.
   */
  excluirReservaServicoId?: string;
}

/**
 * Fonte dos intervalos JÁ OCUPADOS por reservas, que o motor desconta.
 * Token DI: "ReservasOcupadasProvider".
 */
export interface ReservasOcupadasProvider {
  ocupados(ctx: ContextoOcupados): Promise<IntervaloOcupado[]>;
}

/**
 * NO-OP: mantido como referência do ponto de extensão (a 0002 nasceu com ele). A impl
 * ativa é `ReservasOcupadasPrisma` — registrada no container a partir da 0003.
 */
@injectable()
export class ReservasOcupadasNoOp implements ReservasOcupadasProvider {
  async ocupados(_ctx: ContextoOcupados): Promise<IntervaloOcupado[]> {
    return [];
  }
}

/**
 * Impl REAL (0003 → 0009): desconta ITENS de reserva (`ReservaServico`) cujo carrinho pai está
 * `confirmada` ou é um hold ATIVO (`expiraEm > agora`) e que se sobrepõem à janela, para o motor
 * não oferecer horário já tomado. Um item do profissional A não ocupa a agenda do B.
 *
 * INVARIANTE 1: o `where` SEMPRE inclui `tenantId` no PRÓPRIO item (+ `profissionalId`); o status
 * é filtrado pela relação `reserva`. Um hold expirado (TTL vencido) NÃO conta — expiração natural,
 * sem job. A fronteira é semiaberta: `inicio < ate` e `fim > de` recorta à janela; o overlap fino
 * fica no motor (`gerarSlots`).
 */
@injectable()
export class ReservasOcupadasPrisma implements ReservasOcupadasProvider {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject("Relogio") private readonly relogio: Relogio
  ) {}

  async ocupados({
    tenantId,
    profissionalId,
    de,
    ate,
    excluirReservaServicoId
  }: ContextoOcupados): Promise<IntervaloOcupado[]> {
    const agora = this.relogio.agora();
    const itens = await this.prisma.reservaServico.findMany({
      where: {
        tenantId,
        profissionalId,
        inicio: { lt: ate },
        fim: { gt: de },
        // (0004) exclui o próprio item ao reagendar. Escopo já preso a { tenantId, profissionalId }.
        ...(excluirReservaServicoId ? { id: { not: excluirReservaServicoId } } : {}),
        // 0034: o MESMO predicado da releitura sob a trava da ocupação.
        reserva: ocupacaoAtivaWhere(agora)
      },
      select: { inicio: true, fim: true }
    });
    return itens.map((i) => ({ inicio: i.inicio, fim: i.fim }));
  }
}

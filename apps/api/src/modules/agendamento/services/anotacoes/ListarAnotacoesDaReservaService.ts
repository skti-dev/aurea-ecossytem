import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import { ListaAnotacoesCliente } from "@aurea/contracts";
import { AppError } from "../../../../shared/errors/AppError";
import { chaveDaReserva } from "../clientes/consultaClientes";
import { ListarAnotacoesClienteService } from "./ListarAnotacoesClienteService";

/**
 * `GET /modules/agendamento/reservas/:reservaId/anotacoes/todas` (agendamento/0045, ajuste do teste do Augusto) — o
 * "Ver todas" do quadro da agenda: TODAS as notas do cliente da reserva, só leitura. Pedida só no toque (o quadro
 * continua lendo só o resumo).
 *
 * INVARIANTE 1: a reserva é lida por `{ id, tenantId }` (outro tenant ⇒ `404`, sem tocar as notas); a chave sai da
 * própria reserva no servidor (o painel nunca a manda) e a lista é a do `ListarAnotacoesClienteService`, no mesmo
 * tenant.
 */
@injectable()
export class ListarAnotacoesDaReservaService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject(ListarAnotacoesClienteService) private readonly listar: ListarAnotacoesClienteService
  ) {}

  async execute({ tenantId, reservaId }: { tenantId: string; reservaId: string }): Promise<ListaAnotacoesCliente> {
    const reserva = await this.prisma.reserva.findFirst({
      where: { id: reservaId, tenantId },
      select: { consumidorEmail: true, consumidorTelefone: true }
    });
    if (!reserva) throw new AppError("Reserva não encontrada.", 404, "RESERVA_NOT_FOUND");

    const chave = chaveDaReserva(reserva);
    if (!chave) return ListaAnotacoesCliente.parse({ itens: [] });
    return this.listar.execute({ tenantId, chave });
  }
}

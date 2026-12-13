import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import { ClienteResumo } from "@aurea/contracts";
import { AppError } from "../../../../shared/errors/AppError";
import type { Relogio } from "../../motor/Relogio";
import { ObterConfigService } from "../config/ObterConfigService";
import { contarAnotacoes, somarAnotacoes } from "../anotacoes/anotacoesDosClientes";
import { chavesDoGrupo } from "../juncao/grupoDoCliente";
import { chaveDaReserva, consultaClientes, mapearCliente, type LinhaCliente } from "./consultaClientes";

/**
 * `GET /modules/agendamento/reservas/:reservaId/cliente` (agendamento/0047, P3/D2) — o "Ver cliente" do detalhe da
 * reserva na agenda: o cabeçalho (`ClienteResumo`) do cliente daquela reserva, para o painel abrir o detalhe dele.
 *
 * A chave sai da PRÓPRIA reserva, no servidor (`chaveDaReserva`, a regra do agrupamento — como a D5 da 0045): o painel
 * nunca deriva nem manda uma chave a partir da reserva. O resumo é o do SQL da lista, restrito a essa chave.
 *
 * 0048: a chave da reserva é resolvida para o GRUPO (a principal) — "Ver cliente" abre o cliente juntado inteiro.
 *
 * INVARIANTE 1: a reserva é lida por `{ id, tenantId }` e só confirmada/cancelada (G4 da crítica: um hold não é cliente
 * da área); o SQL prende o tenant na reserva e no item antes do agrupamento. Inexistente, de outro tenant, hold,
 * anonimizada (0046: os campos ficam nulos) ou fora da área ⇒ o MESMO `404 CLIENTE_NAO_ENCONTRADO` (sem oráculo).
 */
@injectable()
export class ClienteDaReservaService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject("Relogio") private readonly relogio: Relogio,
    @inject(ObterConfigService) private readonly obterConfig: ObterConfigService
  ) {}

  async execute({ tenantId, reservaId }: { tenantId: string; reservaId: string }): Promise<ClienteResumo> {
    const naoEncontrado = () => new AppError("Cliente não encontrado.", 404, "CLIENTE_NAO_ENCONTRADO");

    const reserva = await this.prisma.reserva.findFirst({
      where: { id: reservaId, tenantId, status: { in: ["confirmada", "cancelada"] } },
      select: { consumidorEmail: true, consumidorTelefone: true }
    });
    const chave = reserva ? chaveDaReserva(reserva) : null;
    if (!chave) throw naoEncontrado();
    const { principal, chaves } = await chavesDoGrupo(this.prisma, tenantId, chave);

    const agora = this.relogio.agora();
    const [linha] = await this.prisma.$queryRaw<LinhaCliente[]>(
      consultaClientes({ tenantId, agora, grupo: { principal, chaves }, limite: 1, deslocamento: 0 })
    );
    if (!linha) throw naoEncontrado();

    const tz = (await this.obterConfig.execute({ tenantId })).timezone;
    const notas = await contarAnotacoes(this.prisma, tenantId, chaves);
    return ClienteResumo.parse(mapearCliente(linha, tz, somarAnotacoes(notas, chaves)));
  }
}

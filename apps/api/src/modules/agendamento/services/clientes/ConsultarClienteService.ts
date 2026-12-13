import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import {
  ClienteDetalhe,
  ITENS_POR_PAGINA_CLIENTES,
  MAX_RESERVAS_LIDAS_CLIENTE,
  type ChaveCliente
} from "@aurea/contracts";
import { AppError } from "../../../../shared/errors/AppError";
import type { Relogio } from "../../motor/Relogio";
import { ObterConfigService } from "../config/ObterConfigService";
import { montarReservaPainel } from "../reservas/montarReservaPainel";
import { primeiroInicio } from "../reservas/inicioDaReserva";
import { contarAnotacoes, somarAnotacoes } from "../anotacoes/anotacoesDosClientes";
import { chavesDoGrupo, whereDoGrupo } from "../juncao/grupoDoCliente";
import { consultaClientes, mapearCliente, type LinhaCliente } from "./consultaClientes";

/**
 * `POST /modules/agendamento/clientes/consultar` (agendamento/0042) — o detalhe de UM cliente: o resumo (do mesmo
 * SQL da lista) e as reservas dele, da mais tarde para a mais cedo, `ITENS_POR_PAGINA_CLIENTES` por vez.
 *
 * INVARIANTE 1: o tenant é o do usuário; a `chave` só restringe dentro dele. Chave sem reserva NESTE tenant (mesmo
 * com reservas em outro) ⇒ `404 CLIENTE_NAO_ENCONTRADO` (C7). As reservas são lidas por `tenantId` e a chave, com os
 * itens também filtrados pelo tenant (G1 do guard — o mesmo fecho do `JOIN` do SQL; as FKs não amarram o tenant);
 * `montarReservaPainel` lê serviço, profissional e pagamento por `tenantId`.
 *
 * 0048: o cliente é o GRUPO — a chave do corpo é resolvida para a principal (uma chave juntada vinda de uma tela antiga
 * abre o grupo inteiro), e o resumo, as reservas e a contagem de notas são as de TODAS as chaves do grupo.
 *
 * Custo limitado (R4): lê no máximo `MAX_RESERVAS_LIDAS_CLIENTE` reservas e ordena em memória pelo primeiro início
 * (o Prisma não ordena pelo item mais cedo sem SQL cru), como "Minhas reservas" (0024).
 */
@injectable()
export class ConsultarClienteService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject("Relogio") private readonly relogio: Relogio,
    @inject(ObterConfigService) private readonly obterConfig: ObterConfigService
  ) {}

  async execute({
    tenantId,
    chave,
    pagina
  }: {
    tenantId: string;
    chave: ChaveCliente;
    pagina: number;
  }): Promise<ClienteDetalhe> {
    const agora = this.relogio.agora();
    const { principal, contatos, chaves } = await chavesDoGrupo(this.prisma, tenantId, chave);
    const [linha] = await this.prisma.$queryRaw<LinhaCliente[]>(
      consultaClientes({ tenantId, agora, grupo: { principal, chaves }, limite: 1, deslocamento: 0 })
    );
    if (!linha) throw new AppError("Cliente não encontrado.", 404, "CLIENTE_NAO_ENCONTRADO");

    const reservas = await this.prisma.reserva.findMany({
      where: {
        tenantId,
        status: { in: ["confirmada", "cancelada"] },
        consumidorNome: { not: null },
        consumidorTelefone: { not: null },
        itens: { some: { tenantId } },
        ...whereDoGrupo(chaves)
      },
      include: { itens: { where: { tenantId } } },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: MAX_RESERVAS_LIDAS_CLIENTE
    });

    const ordenadas = reservas
      .filter((r) => r.itens.length > 0)
      .map((r) => ({ reserva: r, inicio: primeiroInicio(r.itens)!.getTime() }))
      .sort((a, b) => b.inicio - a.inicio || (a.reserva.id < b.reserva.id ? -1 : a.reserva.id > b.reserva.id ? 1 : 0));

    const porPagina = ITENS_POR_PAGINA_CLIENTES;
    const inicioPagina = (pagina - 1) * porPagina;
    const daPagina = ordenadas.slice(inicioPagina, inicioPagina + porPagina);

    const tz = (await this.obterConfig.execute({ tenantId })).timezone;
    // 0047 (D8): quantas notas o cliente tem (o cabeçalho é o mesmo `ClienteResumo` da lista).
    const notas = await contarAnotacoes(this.prisma, tenantId, chaves);
    const montadas = await Promise.all(
      daPagina.map(({ reserva }) => montarReservaPainel(this.prisma, tenantId, tz, reserva, agora))
    );

    return ClienteDetalhe.parse({
      cliente: mapearCliente(linha, tz, somarAnotacoes(notas, chaves)),
      reservas: montadas,
      temMais: ordenadas.length > inicioPagina + porPagina,
      contatosJuntados: contatos
    });
  }
}

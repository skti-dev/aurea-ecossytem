import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import {
  ListaAnotacoesCliente,
  MAX_ANOTACOES_POR_CLIENTE,
  MAX_CONTATOS_POR_CLIENTE,
  type ChaveCliente
} from "@aurea/contracts";
import { ObterConfigService } from "../config/ObterConfigService";
import { chaveParaColunas } from "../clientes/consultaClientes";
import { chavesDoGrupo } from "../juncao/grupoDoCliente";
import { anotacaoSelect, montarAnotacoes, ordemAnotacoes } from "./montarAnotacoes";

/**
 * `POST /modules/agendamento/clientes/anotacoes/listar` (agendamento/0045) — as notas do cliente, da mais nova para a
 * mais antiga. Toda a equipe (P2).
 *
 * 0048: as notas do GRUPO — de todas as chaves dele (a principal e os contatos juntados), lidas juntas. Até
 * `MAX_ANOTACOES_POR_CLIENTE × MAX_CONTATOS_POR_CLIENTE` (R4: o teto de criação é do grupo; juntar pode passar dele).
 *
 * INVARIANTE 1: `{ tenantId, OR: [{ chaveTipo, chaveValor }…] }` (as chaves do grupo) com o tenant do usuário; a chave
 * só restringe dentro dele. Sem
 * 404: uma chave sem nota (ou sem reserva) devolve a lista vazia — nada a revelar, a leitura é do próprio tenant.
 */
@injectable()
export class ListarAnotacoesClienteService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject(ObterConfigService) private readonly obterConfig: ObterConfigService
  ) {}

  async execute({ tenantId, chave }: { tenantId: string; chave: ChaveCliente }): Promise<ListaAnotacoesCliente> {
    const { chaves } = await chavesDoGrupo(this.prisma, tenantId, chave);
    const linhas = await this.prisma.anotacaoCliente.findMany({
      where: { tenantId, OR: chaves.map(chaveParaColunas) },
      select: anotacaoSelect,
      orderBy: ordemAnotacoes,
      take: MAX_ANOTACOES_POR_CLIENTE * MAX_CONTATOS_POR_CLIENTE
    });
    const tz = (await this.obterConfig.execute({ tenantId })).timezone;
    return ListaAnotacoesCliente.parse({ itens: await montarAnotacoes(this.prisma, tenantId, tz, linhas) });
  }
}

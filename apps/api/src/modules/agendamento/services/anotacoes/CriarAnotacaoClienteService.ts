import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import { AnotacaoCliente, MAX_ANOTACOES_POR_CLIENTE, type ChaveCliente } from "@aurea/contracts";
import { AppError } from "../../../../shared/errors/AppError";
import type { HoldStore } from "../../../../shared/infra/contadores/HoldStore";
import { ObterConfigService } from "../config/ObterConfigService";
import { chaveParaColunas } from "../clientes/consultaClientes";
import { chavesDoGrupo, clienteExiste, mesmaChave, resolverPrincipal } from "../juncao/grupoDoCliente";
import { anotacaoSelect, montarAnotacoes } from "./montarAnotacoes";
import { clienteEmAlteracao, comTravaDoCliente } from "../clientes/travaCliente";

/**
 * `POST /modules/agendamento/clientes/anotacoes` (agendamento/0045) — uma nota nova sobre o cliente. Toda a equipe
 * (P2); o autor é o usuário da sessão.
 *
 * INVARIANTE 1: só se anota cliente que existe NESTE tenant (D2): ao menos uma reserva com o predicado do detalhe da
 * 0042 (`tenantId` na reserva E no item, mais a chave). Chave com reservas só em outro tenant ⇒ `404
 * CLIENTE_NAO_ENCONTRADO`, sem transação nem escrita. O teto (50 por cliente) é contado por tenant e chave, na
 * transação da escrita. Duas criações simultâneas na 50ª podem chegar a 51 (R6, aceito).
 *
 * 0046 (M2 da crítica): a conferência e a criação rodam sob a trava POR CLIENTE (`comTravaDoCliente`), a mesma da
 * eliminação dos dados — uma nota não nasce no meio de uma eliminação e sobrevive a ela.
 *
 * 0048: a nota é do GRUPO. A chave é resolvida para a principal ANTES da trava, a trava é a da principal, e dentro dela
 * a principal é reconferida (mudou ⇒ `409 CLIENTE_EM_ALTERACAO`). A nota nasce com a chave PRINCIPAL; o teto (50) é do
 * grupo inteiro (A2 da crítica), contado nas notas de todas as chaves.
 */
@injectable()
export class CriarAnotacaoClienteService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject("HoldStore") private readonly holds: HoldStore,
    @inject(ObterConfigService) private readonly obterConfig: ObterConfigService
  ) {}

  async execute({
    tenantId,
    autorId,
    chave,
    texto
  }: {
    tenantId: string;
    autorId: string;
    chave: ChaveCliente;
    texto: string;
  }): Promise<AnotacaoCliente> {
    const principal = await resolverPrincipal(this.prisma, tenantId, chave);
    const linha = await comTravaDoCliente(this.holds, tenantId, principal, () =>
      this.criar(tenantId, autorId, chave, principal, texto)
    );

    const tz = (await this.obterConfig.execute({ tenantId })).timezone;
    const [montada] = await montarAnotacoes(this.prisma, tenantId, tz, [linha]);
    return AnotacaoCliente.parse(montada);
  }

  private async criar(tenantId: string, autorId: string, chave: ChaveCliente, principal: ChaveCliente, texto: string) {
    const grupo = await chavesDoGrupo(this.prisma, tenantId, chave);
    if (!mesmaChave(grupo.principal, principal)) throw clienteEmAlteracao();
    if (!(await clienteExiste(this.prisma, tenantId, grupo.chaves))) {
      throw new AppError("Cliente não encontrado.", 404, "CLIENTE_NAO_ENCONTRADO");
    }

    const colunas = chaveParaColunas(principal);
    return this.prisma.$transaction(async (tx) => {
      const total = await tx.anotacaoCliente.count({ where: { tenantId, OR: grupo.chaves.map(chaveParaColunas) } });
      if (total >= MAX_ANOTACOES_POR_CLIENTE) {
        throw new AppError(
          `Este cliente já tem ${MAX_ANOTACOES_POR_CLIENTE} anotações. Exclua uma para adicionar outra.`,
          409,
          "LIMITE_ANOTACOES"
        );
      }
      return tx.anotacaoCliente.create({
        data: { tenantId, ...colunas, texto, autorId },
        select: anotacaoSelect
      });
    });
  }
}

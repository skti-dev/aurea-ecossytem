import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";

/** O que uma rodada apagou. */
export interface ResumoLimpeza {
  cadastrosPendentes: number;
  tokensRedefinicao: number;
  /** core/0041: pedidos de vínculo de conta Stripe (`state` do OAuth) vencidos. */
  estadosOAuth: number;
}

/**
 * Apaga as linhas VENCIDAS que nenhum fluxo aceita mais (core/0037, D3, #38 e #44): cadastros pendentes (e-mail, nome e
 * o hash da senha de quem não confirmou — dado pessoal sem prazo de descarte), tokens de redefinição de senha e, desde a
 * core/0041, os pedidos de vínculo de conta Stripe (`state` do OAuth, 10 min).
 *
 * ## Varredura de sistema (invariante 1)
 *
 * Cruza tenants por natureza: apaga por `expiraEm`, e SÓ por ele. Não lê linha, não devolve nada a ninguém, não escreve
 * outra coisa — nem conhece `senhaHash` (o `cadastroPendente.gate.spec.ts` trava). `cadastros_pendentes` nem tem
 * `tenantId`: o tenant ainda não existe. Listada em `invariantes.md` §1.
 *
 * ## Convive com a limpeza oportunista
 *
 * `IniciarCadastroService` e `SolicitarRedefinicaoSenhaService` continuam apagando as vencidas a cada pedido (código
 * travado por gates, barato pelo índice de `expiraEm`, e no cadastro ela precede a escrita). Esta é a rede para quando
 * ninguém pede nada. Não disputa com a confirmação nem com a redefinição: as duas já recusam a linha vencida.
 */
@injectable()
export class LimparExpiradosService {
  constructor(@inject("PrismaClient") private readonly prisma: PrismaClient) {}

  async execute(agora: Date = new Date()): Promise<ResumoLimpeza> {
    const pendentes = await this.prisma.cadastroPendente.deleteMany({ where: { expiraEm: { lt: agora } } });
    const tokens = await this.prisma.tokenRedefinicaoSenha.deleteMany({ where: { expiraEm: { lt: agora } } });
    const estados = await this.prisma.estadoOAuthRecebimento.deleteMany({ where: { expiraEm: { lt: agora } } });
    return {
      cadastrosPendentes: pendentes.count,
      tokensRedefinicao: tokens.count,
      estadosOAuth: estados.count
    };
  }
}

/** A linha de log de uma rodada. Só contagens. */
export function linhaDeLogLimpeza(r: ResumoLimpeza): string {
  return `[limpeza] vencidos apagados: ${r.cadastrosPendentes} cadastro(s) pendente(s), ${r.tokensRedefinicao} token(s) de redefinição, ${r.estadosOAuth} pedido(s) de vínculo de conta Stripe`;
}

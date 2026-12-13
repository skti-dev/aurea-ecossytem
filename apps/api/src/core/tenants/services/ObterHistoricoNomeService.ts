import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import {
  ALTERACOES_NOME_NO_HISTORICO,
  type HistoricoNomeEstabelecimento
} from "@aurea/contracts";

/**
 * Histórico do nome do PRÓPRIO estabelecimento (core/0040, #77a). Só o dono chega aqui (`ensurePapel("owner")`).
 *
 * É o ÚNICO leitor de `historicoNomeEstabelecimento` — travado por `estabelecimento.gate.spec.ts`. A tabela é
 * append-only (código + trigger da core/0034); isto só lê.
 *
 * INVARIANTE 1:
 * - `tenantId` vem SEMPRE de `req.tenant.id` (`withTenant` ← `req.user`). Vazio ⇒ `Error` genérico ANTES do Prisma:
 *   um `undefined` no `where` alcançaria todos os tenants. `Error`, não `AppError`: o `errorHandler` devolveria a
 *   mensagem de um `AppError` ao cliente.
 * - Os autores são lidos por `{ id in, tenantId }` (padrão da agendamento/0045): um `alteradoPor` de outro tenant (que
 *   a escrita não produz, mas a coluna é solta, sem FK) sai `null`, nunca com o nome de outra pessoa.
 *
 * Exposição mínima: projeção EXPLÍCITA — sem id da linha, `alteradoPor` nem `tenantId`; o autor pelo nome, nunca o
 * e-mail. Diverge de propósito da 0045 ("Alguém da equipe"): `null` diz a verdade e o painel escolhe o rótulo.
 */
@injectable()
export class ObterHistoricoNomeService {
  constructor(@inject("PrismaClient") private readonly prisma: PrismaClient) {}

  async execute(tenantId: string): Promise<HistoricoNomeEstabelecimento> {
    if (!tenantId) throw new Error("tenantId obrigatório para ler o histórico do nome.");

    const linhas = await this.prisma.historicoNomeEstabelecimento.findMany({
      where: { tenantId },
      // O índice `(tenantId, criadoEm)` serve esta leitura; o `id` só desempata (não sai na resposta).
      orderBy: [{ criadoEm: "desc" }, { id: "desc" }],
      // Um a mais para saber se ficou alguma de fora.
      take: ALTERACOES_NOME_NO_HISTORICO + 1,
      select: { nomeAnterior: true, nomeNovo: true, alteradoPor: true, criadoEm: true }
    });

    const temMais = linhas.length > ALTERACOES_NOME_NO_HISTORICO;
    const visiveis = linhas.slice(0, ALTERACOES_NOME_NO_HISTORICO);
    if (visiveis.length === 0) return { itens: [], temMais: false };

    const ids = [...new Set(visiveis.map((l) => l.alteradoPor))];
    const autores = await this.prisma.user.findMany({
      where: { id: { in: ids }, tenantId },
      select: { id: true, nome: true }
    });
    const nomes = new Map(autores.map((a) => [a.id, a.nome]));

    return {
      itens: visiveis.map((l) => ({
        nomeAnterior: l.nomeAnterior,
        nomeNovo: l.nomeNovo,
        alteradoPorNome: nomes.get(l.alteradoPor) ?? null,
        criadoEm: l.criadoEm.toISOString()
      })),
      temMais
    };
  }
}

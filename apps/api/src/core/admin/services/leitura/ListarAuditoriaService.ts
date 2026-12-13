import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import {
  AcaoAuditoria,
  CategoriaSuspensao,
  ResultadoAuditoria,
  type AuditoriaItem,
  type ListarAuditoriaQuery,
  type Pagina
} from "@aurea/contracts";

/**
 * **L4** — a trilha de auditoria (0008).
 *
 * ⚠️ **O `tenantId` aqui é FILTRO DE ALVO, não escopo de isolamento.** É a distinção que o
 * modelo `AuditoriaAdmin` carrega no schema: a coluna responde "qual estabelecimento esta ação
 * afetou", e nenhuma leitura de dado de tenant passa por esta tabela. Filtrar por ela é
 * perguntar "o que já foi feito com este estabelecimento" — não é alcançar dado dele.
 *
 * Mesma exceção do `StripeWebhookEvent` (0005), e pelo mesmo motivo.
 *
 * ## Esta leitura NÃO se registra a si mesma
 *
 * Consultar a trilha é leitura cross-tenant como as outras três, então vai para o **log
 * estruturado** pelo `registrarLeituraAdmin` — nunca para a própria tabela. Gravar a leitura da
 * trilha dentro da trilha faria cada visita à tela produzir uma linha que a próxima visita
 * também registraria: a tabela cresceria com navegação, e o registro mais recente seria sempre
 * "alguém olhou o registro". Decisão **D4**.
 */
@injectable()
export class ListarAuditoriaService {
  constructor(@inject("PrismaClient") private readonly prisma: PrismaClient) {}

  async execute(query: ListarAuditoriaQuery): Promise<Pagina<AuditoriaItem>> {
    const { pagina, porPagina, tenantId, acao } = query;

    const where = {
      ...(tenantId ? { tenantId } : {}),
      ...(acao ? { acao } : {})
    };

    const [total, linhas] = await Promise.all([
      this.prisma.auditoriaAdmin.count({ where }),
      this.prisma.auditoriaAdmin.findMany({
        where,
        orderBy: { criadoEm: "desc" },
        skip: (pagina - 1) * porPagina,
        take: porPagina
      })
    ]);

    // core/0043 (#56, D1): o NOME dos alvos da página, numa consulta só — sem requisição a mais da tela e
    // sem linha a mais no log de leitura. Só `id`/`nome` (que a L1 já expõe de todos) e só os ids desta
    // página (≤ `porPagina`). Com o filtro de alvo, a tela já está dentro do estabelecimento e não mostra
    // a coluna: a consulta é pulada.
    const ids = tenantId
      ? []
      : [...new Set(linhas.map((l) => l.tenantId).filter((id): id is string => id !== null))];
    const nomes =
      ids.length > 0
        ? new Map(
          (
            await this.prisma.tenant.findMany({
              where: { id: { in: ids } },
              select: { id: true, nome: true }
            })
          ).map((t) => [t.id, t.nome])
        )
        : new Map<string, string>();

    return {
      itens: linhas.map((linha) => ({
        id: linha.id,
        adminId: linha.adminId,
        adminEmail: linha.adminEmail,
        // `acao` e `resultado` são colunas livres no banco (o Prisma não tem enum aqui, mesmo
        // padrão do `planoKey`). Um valor que o contrato não conhece cai no genérico em vez de
        // derrubar a tela inteira — a trilha é o que se consulta quando algo deu errado, então
        // ela não pode ser a primeira coisa a quebrar.
        acao: AcaoAuditoria.safeParse(linha.acao).data ?? "admin.login",
        tenantId: linha.tenantId,
        tenantNome: linha.tenantId ? (nomes.get(linha.tenantId) ?? null) : null,
        // core/0044: a conta de admin que a ação afetou. Coluna da própria trilha — nenhuma leitura a mais.
        alvoAdminEmail: linha.alvoAdminEmail,
        motivo: linha.motivo,
        // Coluna livre como `acao` (core/0035): valor desconhecido vira `null` em vez de derrubar a tela.
        categoria: CategoriaSuspensao.safeParse(linha.categoria).data ?? null,
        resultado: ResultadoAuditoria.safeParse(linha.resultado).data ?? "recusado",
        ip: linha.ip,
        criadoEm: linha.criadoEm
      })),
      total,
      pagina,
      porPagina
    };
  }
}

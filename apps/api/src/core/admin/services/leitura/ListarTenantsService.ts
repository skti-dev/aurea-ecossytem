import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import type { ListarTenantsQuery, Pagina, TenantAdminResumo } from "@aurea/contracts";
import { situacaoDaLinha } from "../../../subscriptions/services/EntitlementsService";

/** Módulo cujo estado de assinatura a lista mostra. Um só, enquanto o catálogo tiver um só. */
const MODULE_KEY = "agendamento";

/**
 * **L1** — a lista de estabelecimentos da plataforma (0008).
 *
 * ⚠️ **Leitura cross-tenant declarada.** É uma das cinco da `spec.md` §Invariantes, e a
 * exceção é a esta consulta especificamente: um `findMany` sem `tenantId` **é** o objetivo aqui,
 * porque a pergunta é sobre a plataforma. O que a torna auditável é ela estar nomeada, ter
 * projeção fechada e estar travada pelo `routes.gate.spec.ts`.
 *
 * ## Sem N+1, e sem uma segunda verdade sobre assinatura
 *
 * O caminho ingênuo seria chamar `EntitlementsService.situacao()` por tenant — N consultas para
 * uma tela. O caminho errado seria reimplementar a regra aqui — e aí o admin veria "ativa" onde
 * o gate diz "vencida", agindo sobre uma verdade que não é a do sistema.
 *
 * A saída é a terceira: **um** `findMany` de assinaturas escopado aos ids da página, e
 * `situacaoDaLinha` (extraída do próprio `EntitlementsService`) chamada por linha em memória.
 * Duas consultas no total, independente do tamanho da página.
 */
@injectable()
export class ListarTenantsService {
  constructor(@inject("PrismaClient") private readonly prisma: PrismaClient) {}

  async execute(query: ListarTenantsQuery): Promise<Pagina<TenantAdminResumo>> {
    const { pagina, porPagina, busca, status } = query;

    const where = {
      ...(status ? { status } : {}),
      ...(busca
        ? {
            OR: [
              { nome: { contains: busca, mode: "insensitive" as const } },
              { slug: { contains: busca, mode: "insensitive" as const } }
            ]
          }
        : {})
    };

    const [total, tenants] = await Promise.all([
      this.prisma.tenant.count({ where }),
      this.prisma.tenant.findMany({
        where,
        // PROJEÇÃO FECHADA. Não é asseio: é o contrato `TenantAdminResumo` materializado na
        // consulta. Alargar este `select` alarga a exceção à invariante 1, e o teste de
        // projeção quebra.
        select: { id: true, nome: true, slug: true, status: true, createdAt: true },
        orderBy: { createdAt: "desc" },
        skip: (pagina - 1) * porPagina,
        take: porPagina
      })
    ]);

    // UMA consulta para as N assinaturas da página — ver o docstring.
    const assinaturas = await this.prisma.subscription.findMany({
      where: { tenantId: { in: tenants.map((t) => t.id) }, moduleKey: MODULE_KEY },
      select: {
        tenantId: true,
        status: true,
        trialEndsAt: true,
        fimDoPeriodo: true,
        cancelaNoFimDoPeriodo: true,
        pagamentoPendente: true,
        planoKey: true
      }
    });

    const agora = new Date();
    const porTenant = new Map(assinaturas.map((s) => [s.tenantId, s]));

    return {
      itens: tenants.map((t) => {
        const sub = porTenant.get(t.id);
        const situacao = sub ? situacaoDaLinha(sub, agora) : null;
        return {
          id: t.id,
          nome: t.nome,
          slug: t.slug,
          status: t.status,
          criadoEm: t.createdAt,
          assinatura: situacao
            ? {
                estado: situacao.estado,
                plano: situacao.planoKey,
                liberado: situacao.liberado
              }
            : null
        };
      }),
      total,
      pagina,
      porPagina
    };
  }
}

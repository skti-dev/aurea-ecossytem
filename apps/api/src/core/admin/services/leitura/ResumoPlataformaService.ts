import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import { DIAS_RESUMO_RESERVAS, type EstadoAssinatura, type ResumoPlataforma } from "@aurea/contracts";
import { situacaoDaLinha } from "../../../subscriptions/services/EntitlementsService";

const MODULE_KEY = "agendamento";

/**
 * **L3** — a plataforma em números (0008).
 *
 * ⚠️ **Só agregados, e isso é a garantia — não o estilo.** Nenhuma linha de tenant nenhum
 * atravessa esta função para a resposta: o que sai são contagens. Um agregado não tem como
 * vazar dado de terceiro, o que faz desta a leitura cross-tenant mais larga em escopo e a mais
 * estreita em exposição.
 *
 * ## O único contato desta superfície com dado de MÓDULO, e por que ele não fere a invariante 2
 *
 * `reserva.count` é a única consulta de `/admin/*` sobre um modelo de módulo, e é a única
 * consulta do sistema sobre `Reserva` **sem `tenantId`**. Contar não renderiza, não notifica,
 * não agenda e não devolve reserva — não é **consumir** o módulo, é medir a plataforma. Se um
 * dia o admin precisar **ver** uma reserva, a pergunta muda e é outra spec.
 *
 * O `routes.gate.spec.ts` trava isto: dentro de `core/admin/`, `reserva.count` é a única
 * chamada Prisma sobre modelo de módulo que passa. `reserva.findMany` quebra a suíte.
 *
 * ## ⚠️ Custo declarado (premissa P3 do `plan.md`)
 *
 * `Reserva` tem `@@index([tenantId])` e `@@index([tenantId, status])`, e **nenhum índice por
 * `createdAt`**. Esta contagem por janela é, portanto, um **seq scan**. Aceito e declarado: a
 * base de dev tem 4 tenants, e criar índice agora seria fundação para um problema que não
 * existe (mesmo raciocínio dos itens #30 e #38 do roadmap). O gatilho para revisitar está
 * escrito: quando a tela do resumo demorar.
 */
@injectable()
export class ResumoPlataformaService {
  constructor(@inject("PrismaClient") private readonly prisma: PrismaClient) {}

  async execute(): Promise<ResumoPlataforma> {
    const agora = new Date();
    const desde = new Date(agora.getTime() - DIAS_RESUMO_RESERVAS * 24 * 60 * 60 * 1000);

    const [porStatus, assinaturas, reservas30d] = await Promise.all([
      this.prisma.tenant.groupBy({ by: ["status"], _count: { _all: true } }),
      // Só os campos que a regra pura consome. O `tenantId` nem entra: nada aqui é por tenant.
      this.prisma.subscription.findMany({
        where: { moduleKey: MODULE_KEY },
        select: {
          status: true,
          trialEndsAt: true,
          fimDoPeriodo: true,
          cancelaNoFimDoPeriodo: true,
          pagamentoPendente: true,
          planoKey: true
        }
      }),
      this.prisma.reserva.count({ where: { createdAt: { gte: desde } } })
    ]);

    // Todos os estados nascem em zero: uma chave ausente faria a tela distinguir "nenhum" de
    // "não sei", e não há diferença aqui.
    const assinaturasPorEstado: Record<EstadoAssinatura, number> = {
      ativa: 0,
      em_teste: 0,
      em_graca: 0,
      vencida: 0,
      encerrada: 0
    };
    for (const sub of assinaturas) {
      assinaturasPorEstado[situacaoDaLinha(sub, agora).estado] += 1;
    }

    const contar = (status: string) =>
      porStatus.find((linha) => linha.status === status)?._count._all ?? 0;

    return {
      tenantsAtivos: contar("ativo"),
      tenantsSuspensos: contar("suspenso"),
      assinaturasPorEstado,
      reservas30d
    };
  }
}

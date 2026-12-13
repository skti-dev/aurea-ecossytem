import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import { LIMITE_PROMOCOES, type RegraPromocao } from "@aurea/contracts";
import { EntitlementsService } from "../../../../core/subscriptions/services/EntitlementsService";
import { promocaoSelect, regraDaLinha } from "./promocaoMapa";

interface Entrada {
  tenantId: string;
  /** Dia civil "YYYY-MM-DD" (fuso do tenant): a promoção precisa tocar `[de, ate]`. */
  de: string;
  ate: string;
  /** Só as que cobrem algum destes serviços (ou todos). Ausente = qualquer serviço. */
  servicoIds?: string[];
}

/**
 * As promoções que podem valer em `[de, ate]` (agendamento/0044) — a ÚNICA leitura das promoções fora do CRUD
 * (`promocoes.gate.spec.ts`, lista fechada). É o USO EFETIVO do recurso de plano (D2 da core/0039): os horários
 * públicos, o selo do serviço e o desconto no hold passam por aqui.
 *
 * - **Sem o Premium ⇒ `[]` sem ler as promoções** (`recursoLiberado` antes de tudo): descer de plano guarda e pausa, em
 *   silêncio — nenhuma rota pública responde `402` nem revela que existe promoção guardada.
 * - INVARIANTE 1: `where: { tenantId }`, e o vínculo também por tenant. Sem cache (G7): cada chamada relê.
 * - Custo: uma consulta, pelo índice `(tenantId, ativa, dataFim)`, com teto de `LIMITE_PROMOCOES` linhas.
 */
@injectable()
export class PromocoesVigentesService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject(EntitlementsService) private readonly entitlements: EntitlementsService
  ) {}

  async execute({ tenantId, de, ate, servicoIds }: Entrada): Promise<RegraPromocao[]> {
    if (!(await this.entitlements.recursoLiberado(tenantId, "promocoes"))) return [];
    if (servicoIds && servicoIds.length === 0) return [];
    const linhas = await this.prisma.promocao.findMany({
      where: {
        tenantId,
        ativa: true,
        dataInicio: { lte: ate },
        dataFim: { gte: de },
        ...(servicoIds
          ? {
              OR: [
                { todosServicos: true },
                { servicos: { some: { tenantId, servicoId: { in: servicoIds } } } }
              ]
            }
          : {})
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: LIMITE_PROMOCOES,
      select: promocaoSelect(tenantId)
    });
    return linhas.map(regraDaLinha);
  }
}

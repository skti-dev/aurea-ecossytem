import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import type { FaixaDisponibilidadeInput, ImpactoExpedienteResponse } from "@aurea/contracts";
import { AppError } from "../../../../shared/errors/AppError";
import { ObterConfigService } from "../config/ObterConfigService";
import { montarReservaPainel } from "../reservas/montarReservaPainel";
import { VerificarAgendamentosAfetadosService } from "../guard/VerificarAgendamentosAfetadosService";

interface Entrada {
  tenantId: string;
  /** `null` = expediente GERAL do estabelecimento (afeta quem segue o geral). */
  profissionalId: string | null;
  faixas: FaixaDisponibilidadeInput[];
}

/**
 * A "prévia do 409" (0017): quais agendamentos o expediente PROPOSTO invalidaria?
 *
 * Somente leitura — não grava nada e não afrouxa nada. Reusa o MESMO guard que barra a
 * gravação (`VerificarAgendamentosAfetadosService.listar`), então a lista mostrada ao lojista
 * é exatamente o que o `PUT` recusaria. Resolvidos todos (cancelar/reagendar), o `PUT` passa.
 *
 * INVARIANTE 1: `tenantId` vem do usuário autenticado (via `req.tenant`); o `profissionalId`
 * que chega no CORPO é conferido como do tenant antes de qualquer leitura, e a busca das
 * reservas usa `{ id: { in: ids }, tenantId }` — nunca o `in` sozinho. A montagem reusa
 * `montarReservaPainel`, que consulta serviço/profissional sempre com `tenantId` e nunca
 * devolve `tenantId`.
 */
@injectable()
export class ListarImpactoExpedienteService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject(ObterConfigService) private readonly obterConfig: ObterConfigService,
    @inject(VerificarAgendamentosAfetadosService)
    private readonly guard: VerificarAgendamentosAfetadosService
  ) {}

  async execute({ tenantId, profissionalId, faixas }: Entrada): Promise<ImpactoExpedienteResponse> {
    if (profissionalId) {
      const prof = await this.prisma.profissional.findFirst({
        where: { id: profissionalId, tenantId },
        select: { id: true }
      });
      if (!prof) {
        throw new AppError("Profissional não encontrado.", 404, "PROFISSIONAL_NOT_FOUND");
      }
    }

    const afetados = await this.guard.listar({
      tenantId,
      mudanca: { tipo: "faixas", profissionalId, faixas }
    });
    if (afetados.length === 0) return { afetados: [] };

    // Uma consulta só para as reservas envolvidas (a mesma reserva pode ter 2 itens afetados).
    const ids = [...new Set(afetados.map((a) => a.reservaId))];
    const reservas = await this.prisma.reserva.findMany({
      where: { id: { in: ids }, tenantId },
      include: { itens: true }
    });

    const tz = (await this.obterConfig.execute({ tenantId })).timezone;
    const porId = new Map(
      await Promise.all(
        reservas.map(
          async (r) => [r.id, await montarReservaPainel(this.prisma, tenantId, tz, r)] as const
        )
      )
    );

    // A ordem cronológica vem do guard; itens cuja reserva sumiu no meio do caminho caem fora.
    return {
      afetados: afetados.flatMap((a) => {
        const reserva = porId.get(a.reservaId);
        return reserva ? [{ reserva, itemId: a.itemId }] : [];
      })
    };
  }
}

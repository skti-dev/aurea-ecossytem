import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import type { PersonalizacaoPublica } from "@aurea/contracts";
import { mapPersonalizacao, personalizacaoSelect } from "../selects";

/**
 * Personalização visível ao consumidor-final (superfície PÚBLICA — tela `agendar`).
 *
 * INVARIANTE 1: filtra por `tenantId` (resolvido do slug por `withTenant`).
 * INVARIANTE 3 (exposição mínima): devolve só o apresentacional — cor, preset, rótulos
 * resolvidos, URLs de imagem e o `nome` do estabelecimento. NUNCA `tenantId`, overrides
 * crus, `logoKey` ou credencial de R2 (o mapper monta só a forma pública).
 *
 * 0049: a ÚNICA regra de funcionamento exposta é `permiteAtendimentoSimultaneo` (a grade do agendar precisa dela). Lida
 * com o `select` de UM campo, por `{ tenantId }` — nunca o `ObterConfigService`, que traria a config inteira
 * (pagamento, prazo de devolução, avisos) para um serviço público. Sem linha de config ⇒ `false` (a regra da 0022).
 */
@injectable()
export class ObterPersonalizacaoPublicaService {
  constructor(@inject("PrismaClient") private readonly prisma: PrismaClient) {}

  async execute({ tenantId }: { tenantId: string }): Promise<PersonalizacaoPublica> {
    const [row, tenant, config] = await Promise.all([
      this.prisma.personalizacaoAgendamento.findUnique({
        where: { tenantId },
        select: personalizacaoSelect
      }),
      this.prisma.tenant.findUnique({
        where: { id: tenantId },
        select: { nome: true }
      }),
      this.prisma.agendamentoConfig.findUnique({
        where: { tenantId },
        select: { permiteAtendimentoSimultaneo: true }
      })
    ]);
    // `mapPersonalizacao` resolve as URLs de imagem a partir de `R2_PUBLIC_URL` (a key crua
    // nunca vaza — só a URL pública). Sem R2 configurado, as URLs ficam null.
    return {
      ...mapPersonalizacao(row),
      nome: tenant?.nome ?? "",
      permiteAtendimentoSimultaneo: config?.permiteAtendimentoSimultaneo ?? false
    };
  }
}

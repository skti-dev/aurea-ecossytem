import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import { AgendamentoConfig, type AgendamentoConfigInput } from "@aurea/contracts";
import { EntitlementsService } from "../../../../core/subscriptions/services/EntitlementsService";
import { configSelect } from "../selects";

interface Entrada {
  tenantId: string;
  input: AgendamentoConfigInput;
}

/** Ordem canônica dos lembretes: decrescente (o mais distante primeiro). */
const ordenar = (lista: readonly number[]) => [...lista].sort((a, b) => b - a);

/** Mesma lista, ignorando a ordem (o contrato já garante que não há repetidos). */
const mesmaLista = (a: readonly number[], b: readonly number[]) =>
  a.length === b.length && ordenar(a).every((v, i) => v === ordenar(b)[i]);

/**
 * Cria/atualiza (upsert) a config do módulo do tenant.
 *
 * agendamento/0054 — os LEMBRETES são recurso do plano Premium (`RECURSOS_DE_PLANO.lembretes`). A rota `PUT /config`
 * serve todas as configurações, quase todas gratuitas, então NÃO leva o `portaoRecurso` (barraria as outras): o portão
 * do recurso fica aqui. Mudar a lista sem o Premium ⇒ `402 PLANO_INSUFICIENTE` (`assertRecurso`), nada gravado —
 * inclusive desligar (`[]`): é o "travado, sem ligar nem apagar" da core/0039 D2. Manter a lista (em qualquer ordem)
 * passa, para quem não tem o plano seguir salvando o resto. A comparação é com a lista GRAVADA do tenant da sessão,
 * ou com o padrão do contrato sem linha. Travado pelo `lembretes.gate.spec.ts`.
 */
@injectable()
export class AtualizarConfigService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject(EntitlementsService) private readonly entitlements: EntitlementsService
  ) {}

  async execute({ tenantId, input }: Entrada): Promise<AgendamentoConfig> {
    const gravada = await this.prisma.agendamentoConfig.findUnique({
      where: { tenantId },
      select: { lembretesMinutosAntes: true }
    });
    const atuais = gravada?.lembretesMinutosAntes ?? AgendamentoConfig.parse({}).lembretesMinutosAntes;
    if (!mesmaLista(atuais, input.lembretesMinutosAntes)) {
      await this.entitlements.assertRecurso(tenantId, "lembretes");
    }

    // Normaliza os lembretes: SÓ ordena decrescente, para o diff/leitura ficarem estáveis. A unicidade já é garantida
    // pelo contrato (0014) no parse da rota, então NÃO deduplicamos aqui (seria código morto).
    const dados = {
      ...input,
      lembretesMinutosAntes: ordenar(input.lembretesMinutosAntes)
    };
    return this.prisma.agendamentoConfig.upsert({
      where: { tenantId },
      create: { tenantId, ...dados },
      update: dados,
      select: configSelect
    });
  }
}

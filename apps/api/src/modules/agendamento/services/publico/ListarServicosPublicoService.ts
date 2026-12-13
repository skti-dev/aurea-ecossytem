import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import { DateTime } from "luxon";
import {
  MAX_ANTECEDENCIA_DIAS,
  aplicarDesconto,
  promocaoValeNoPeriodo,
  type ServicoPublico
} from "@aurea/contracts";
import { tiposDoServicoSelect } from "../tipos/selectTiposDoServico";
import { ObterConfigService } from "../config/ObterConfigService";
import { PromocoesVigentesService } from "../promocoes/PromocoesVigentesService";
import type { Relogio } from "../../motor/Relogio";
import { hojeNoFuso } from "../../motor/tempo";

/**
 * Lista os serviços ATIVOS visíveis ao consumidor-final. (0003)
 *
 * INVARIANTE 1: filtra por `tenantId` — também nos tipos e opções (0025), pelo mesmo fragmento que
 * o hold e o motor usam. INVARIANTE 3 (exposição mínima): devolve só
 * id/nome/descrição/duração/valor e os tipos (id, nome, forma, obrigatório, opções com
 * acréscimos) — NUNCA `bufferMin`/`midiaKey`/`ativo`/`tenantId`/`ordem`. O `tenantId` que o
 * fragmento lê para a conferência é descartado aqui.
 *
 * 0044: `emPromocao` (o selo) — alguma promoção vigente cobre o serviço em algum dia de `[hoje, hoje +
 * antecedenciaMaxDias]`. Aproximação de vitrine: o preço de verdade é o do horário. Um booleano, nada da promoção.
 * Sem o Premium, `PromocoesVigentesService` devolve `[]` e o selo nunca aparece. Junto, `precoPromocionalCentavos`: o
 * menor preço com desconto sobre o valor BASE (sem opções), para a vitrine dizer "a partir de" já na lista — o mesmo
 * `aplicarDesconto` dos horários.
 */
@injectable()
export class ListarServicosPublicoService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject(ObterConfigService) private readonly obterConfig: ObterConfigService,
    @inject(PromocoesVigentesService) private readonly vigentes: PromocoesVigentesService,
    @inject("Relogio") private readonly relogio: Relogio
  ) {}

  async execute({ tenantId }: { tenantId: string }): Promise<ServicoPublico[]> {
    const servicos = await this.prisma.servico.findMany({
      where: { tenantId, ativo: true },
      orderBy: { nome: "asc" },
      select: {
        id: true,
        nome: true,
        descricao: true,
        duracaoMin: true,
        valorCentavos: true,
        ...tiposDoServicoSelect(tenantId)
      }
    });
    const promocional = await this.precosPromocionais(
      tenantId,
      servicos.map((s) => ({ id: s.id, valorCentavos: s.valorCentavos }))
    );
    return servicos.map((s) => ({
      id: s.id,
      nome: s.nome,
      descricao: s.descricao,
      duracaoMin: s.duracaoMin,
      valorCentavos: s.valorCentavos,
      tipos: (s.tipos ?? [])
        .filter((v) => v.tipo.tenantId === tenantId)
        .map((v) => ({
          id: v.tipo.id,
          nome: v.tipo.nome,
          multipla: v.tipo.multipla,
          obrigatorio: v.obrigatorio,
          opcoes: v.tipo.opcoes
            .filter((o) => o.tenantId === tenantId)
            .map((o) => ({
              id: o.id,
              nome: o.nome,
              acrescimoCentavos: o.acrescimoCentavos,
              acrescimoMin: o.acrescimoMin,
              // 0025 (C12): o modo, para a tela saber se abre o campo. Nunca texto de ninguém.
              observacao: o.observacao
            }))
        })),
      emPromocao: promocional.has(s.id),
      precoPromocionalCentavos: promocional.get(s.id) ?? null
    }));
  }

  /** Serviço → o menor preço com desconto na janela. Só entra quem tem desconto de verdade (menor que o cheio). */
  private async precosPromocionais(
    tenantId: string,
    servicos: { id: string; valorCentavos: number }[]
  ): Promise<Map<string, number>> {
    const saida = new Map<string, number>();
    if (servicos.length === 0) return saida;
    const config = await this.obterConfig.execute({ tenantId });
    const agora = this.relogio.agora();
    const fim = DateTime.fromJSDate(agora, { zone: config.timezone }).plus({
      days: Math.min(config.antecedenciaMaxDias, MAX_ANTECEDENCIA_DIAS)
    });
    // Falha fechada, como o motor: sem horizonte, sem selo.
    if (!fim.isValid) return saida;
    const de = hojeNoFuso(agora, config.timezone);
    const ate = fim.toFormat("yyyy-MM-dd");
    const promocoes = await this.vigentes.execute({ tenantId, de, ate, servicoIds: servicos.map((s) => s.id) });
    for (const s of servicos) {
      for (const p of promocoes) {
        if (!promocaoValeNoPeriodo(p, s.id, de, ate)) continue;
        const valor = aplicarDesconto(s.valorCentavos, p.desconto);
        if (valor >= s.valorCentavos) continue;
        const atual = saida.get(s.id);
        if (atual === undefined || valor < atual) saida.set(s.id, valor);
      }
    }
    return saida;
  }
}

import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import { DateTime } from "luxon";
import { melhorPromocao, type ConsultarSlotsResponse } from "@aurea/contracts";
import { tiposDoServicoSelect } from "../tipos/selectTiposDoServico";
import { resolverEscolhas } from "../tipos/resolverEscolhas";
import { PromocoesVigentesService } from "./PromocoesVigentesService";
import { inicioLocalDoInstante } from "./inicioLocal";

interface Entrada {
  tenantId: string;
  servicoId: string;
  /** As opções da consulta, já validadas pelo motor contra os tipos do serviço. */
  opcoes?: string[];
  resposta: ConsultarSlotsResponse;
}

/**
 * Põe o preço promocional nos horários da rota PÚBLICA de slots (agendamento/0044). O `CalcularSlotsService` segue sem
 * preço: o hold e o painel também o usam.
 *
 * Ordem (A3, G5), para não abrir oráculo nem custo à toa:
 * 1. resposta sem nenhum slot ⇒ devolve como veio (o serviço inativo da A-S5 cai aqui: o motor já devolveu vazio);
 * 2. lê as vigentes só do intervalo efetivo (primeiro ao último dia com slot) e do serviço — sem o Premium ou sem
 *    promoção ⇒ devolve como veio, sem ler o serviço;
 * 3. só então relê o serviço por `{ id, tenantId, ativo }` e calcula o preço cheio com `resolverEscolhas` (o mesmo do
 *    hold — "oferta == revalidação");
 * 4. anota `promocao: { valorCentavos, valorCheioCentavos }` só nos slots em que `melhorPromocao` não é nula.
 *
 * INVARIANTE 3 (exposição mínima): só valores; nunca o nome, o id, o desconto nem as regras da promoção.
 */
@injectable()
export class AnotarPrecoNosSlotsService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject(PromocoesVigentesService) private readonly vigentes: PromocoesVigentesService
  ) {}

  async execute({ tenantId, servicoId, opcoes, resposta }: Entrada): Promise<ConsultarSlotsResponse> {
    const diasComSlot = resposta.dias.filter((d) => d.slots.length > 0).map((d) => d.dia).sort();
    if (diasComSlot.length === 0) return resposta;

    const promocoes = await this.vigentes.execute({
      tenantId,
      de: diasComSlot[0]!,
      ate: diasComSlot[diasComSlot.length - 1]!,
      servicoIds: [servicoId]
    });
    if (promocoes.length === 0) return resposta;

    const servico = await this.prisma.servico.findFirst({
      where: { id: servicoId, tenantId, ativo: true },
      select: { duracaoMin: true, valorCentavos: true, ...tiposDoServicoSelect(tenantId) }
    });
    if (!servico) return resposta;
    const { valorCentavos: cheio } = resolverEscolhas(tenantId, servico, opcoes ?? [], { conferir: false });

    const tz = resposta.timezone;
    return {
      ...resposta,
      dias: resposta.dias.map((d) => ({
        ...d,
        slots: d.slots.map((s) => {
          const ms = DateTime.fromISO(s.inicio).toMillis();
          const preco = melhorPromocao(cheio, promocoes, servicoId, inicioLocalDoInstante(ms, tz));
          return preco
            ? { ...s, promocao: { valorCentavos: preco.valorCentavos, valorCheioCentavos: preco.valorCheioCentavos } }
            : s;
        })
      }))
    };
  }
}

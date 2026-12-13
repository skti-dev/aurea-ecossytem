import type { PrismaClient, ReservaServico } from "@prisma/client";
import { lerEscolhas, type ReservaPainel } from "@aurea/contracts";
import { instanteISO } from "../../motor/tempo";
import type { ReservaComItens } from "./montarReservaPublica";
import { lerPagamentoResumo } from "../pagamentos/montarPagamentoResumo";
import { primeiroInicio, reservaJaComecou } from "./inicioDaReserva";

/**
 * Monta a visão do ASSINANTE (painel) de uma reserva/carrinho. (0004)
 *
 * Diferença para `montarReservaPublica`: aqui o `consumidor` aparece SEMPRE (é dado do próprio
 * estabelecimento) — mas ainda assim NUNCA expõe `tenantId` nem o segredo do hold (exposição
 * escopada). Cada item traz `id` (para reagendar/cancelar por item) + `servico.id`/`profissional.id`.
 * Duração/valor vêm do SNAPSHOT (registro histórico); nome do serviço/profissional por consulta ao
 * vivo, sempre filtrando por `tenantId` (a tabela de itens não tem FK).
 *
 * `r` DEVE vir com `itens` carregados (`include: { itens: true }`).
 *
 * `agora` (agendamento/0039): o relógio do serviço, para o `jaComecou`; sem ele, o do processo (é o mesmo
 * `RelogioSistema` em produção).
 */
export async function montarReservaPainel(
  prisma: PrismaClient,
  tenantId: string,
  tz: string,
  r: ReservaComItens,
  agora: Date = new Date()
): Promise<ReservaPainel> {
  const itensOrdenados = [...r.itens].sort((a, b) => a.ordem - b.ordem);

  const itens = await Promise.all(
    itensOrdenados.map(async (item) => {
      const [servico, profissional] = await Promise.all([
        prisma.servico.findFirst({
          where: { id: item.servicoId, tenantId },
          select: { nome: true }
        }),
        prisma.profissional.findFirst({
          where: { id: item.profissionalId, tenantId },
          select: { nome: true }
        })
      ]);

      return {
        id: item.id,
        servico: {
          id: item.servicoId,
          nome: servico?.nome ?? "",
          // Snapshot (registro histórico) — não relê o serviço, que pode ter mudado.
          duracaoMin: item.duracaoMin,
          valorCentavos: item.valorCentavos,
          // 0044: snapshot da promoção (nulo sem promoção; `?? null` tolera linha sem a coluna).
          valorCheioCentavos: item.valorCheioCentavos ?? null
        },
        promocaoNome: item.promocaoNome ?? null,
        profissional: { id: item.profissionalId, nome: profissional?.nome ?? "" },
        inicio: instanteISO(item.inicio.getTime(), tz),
        fim: instanteISO(item.fim.getTime(), tz),
        ordem: item.ordem,
        // 0025: cópia congelada no hold, lida de forma tolerante e dura (`lerEscolhas`).
        escolhas: lerEscolhas(item.escolhas)
      };
    })
  );

  const duracaoTotalMin = itensOrdenados.reduce((s, i) => s + i.duracaoMin, 0);
  const valorTotalCentavos = itensOrdenados.reduce((s, i) => s + i.valorCentavos, 0);
  const descontoCentavos = descontoDosItens(itensOrdenados);

  return {
    id: r.id,
    status: r.status,
    consumidor:
      r.consumidorNome && r.consumidorTelefone
        ? {
            nome: r.consumidorNome,
            telefone: r.consumidorTelefone,
            email: r.consumidorEmail
          }
        : null,
    itens,
    duracaoTotalMin,
    valorTotalCentavos,
    descontoCentavos,
    // 0029: pagamento online, na visão do PAINEL (o reembolso que falhou aparece como falhou).
    pagamento: await lerPagamentoResumo(prisma, tenantId, r.id, "painel", tz),
    // 0039: a tela esconde o "Cancelar" por aqui — relógio do servidor, não o do aparelho.
    jaComecou: reservaJaComecou(r.itens, agora),
    // 0043: falta pela régua única (a mesma do SQL da área de clientes).
    falta: ehFalta(r),
    // 0046: os dados do cliente foram eliminados a pedido dele (o `consumidor` já sai `null`). `!= null`: mocks e fakes
    // anteriores à coluna não a trazem (P-M4 da crítica).
    clienteRemovido: r.anonimizadaEm != null
  };
}

/** Desconto de promoção da reserva (agendamento/0044): soma de `valorCheio − valor` dos itens com promoção. */
export function descontoDosItens(
  itens: readonly Pick<ReservaServico, "valorCentavos" | "valorCheioCentavos">[]
): number {
  return itens.reduce(
    (s, i) => s + (i.valorCheioCentavos == null ? 0 : Math.max(0, i.valorCheioCentavos - i.valorCentavos)),
    0
  );
}

/**
 * Falta (agendamento/0043): `confirmada` e `faltaEm >=` o início ATUAL (o menor dos itens). Só se marca depois do
 * início, então uma marca válida cumpre isso; uma que sobrou de antes de um reagendar (corrida) fica anterior ao novo
 * início e não conta. Cancelada nunca é falta. `instanceof Date`: uma linha sem o campo nunca vira falta.
 */
export function ehFalta(r: Pick<ReservaComItens, "status" | "faltaEm" | "itens">): boolean {
  if (r.status !== "confirmada" || !(r.faltaEm instanceof Date)) return false;
  const inicio = primeiroInicio(r.itens);
  return inicio !== null && r.faltaEm.getTime() >= inicio.getTime();
}

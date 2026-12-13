import type { PrismaClient, Reserva, ReservaServico } from "@prisma/client";
import { lerEscolhas, type ReservaPublica } from "@aurea/contracts";
import { instanteISO } from "../../motor/tempo";
import { lerPagamentoResumo } from "../pagamentos/montarPagamentoResumo";
import { lerContextoCancelamentoPago, previaParaContrato } from "../pagamentos/previaCancelamento";
import { reservaJaComecou } from "./inicioDaReserva";

/** Reserva com os itens do carrinho carregados (0009). */
export type ReservaComItens = Reserva & { itens: ReservaServico[] };

/**
 * Monta a visão PÚBLICA de uma reserva/carrinho (self-service por token). Exposição mínima
 * (invariante 3): NUNCA inclui `tenantId` nem o segredo do hold; `consumidor` só aparece após
 * o confirmar. Cada item traz o snapshot de duração/valor (registro histórico) e o nome do
 * serviço/profissional por consulta ao vivo (a tabela não tem FK), sempre filtrando por
 * `tenantId`. `inicio/fim` saem em ISO com o offset do fuso do tenant; os totais são as somas.
 *
 * `r` DEVE vir com `itens` carregados (`include: { itens: true }`).
 */
export async function montarReservaPublica(
  prisma: PrismaClient,
  tenantId: string,
  tz: string,
  r: ReservaComItens,
  /**
   * 0029: o e-mail de notificação não mostra o pagamento e dispensa a leitura. 0030: `agora` da prévia do
   * cancelamento e, desde a 0039, do `jaComecou` (o relógio do serviço; sem ele, o do processo).
   */
  opcoes: { pagamento: boolean; agora?: Date } = { pagamento: true }
): Promise<ReservaPublica> {
  // Ordena por `ordem` (montagem no carrinho) para exibição estável.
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
        servico: {
          nome: servico?.nome ?? "",
          // Snapshot (registro histórico) — não relê o serviço, que pode ter mudado.
          duracaoMin: item.duracaoMin,
          valorCentavos: item.valorCentavos,
          // 0044: só o preço cheio, para o riscado. O NOME da promoção é interno (exposição mínima).
          valorCheioCentavos: item.valorCheioCentavos ?? null
        },
        profissional: { nome: profissional?.nome ?? "" },
        inicio: instanteISO(item.inicio.getTime(), tz),
        fim: instanteISO(item.fim.getTime(), tz),
        // 0025: cópia congelada no hold, lida de forma tolerante e dura (`lerEscolhas`).
        escolhas: lerEscolhas(item.escolhas)
      };
    })
  );

  const duracaoTotalMin = itensOrdenados.reduce((s, i) => s + i.duracaoMin, 0);
  const valorTotalCentavos = itensOrdenados.reduce((s, i) => s + i.valorCentavos, 0);

  return {
    id: r.id,
    status: r.status,
    itens,
    duracaoTotalMin,
    valorTotalCentavos,
    consumidor:
      r.consumidorNome && r.consumidorTelefone
        ? {
            nome: r.consumidorNome,
            telefone: r.consumidorTelefone,
            email: r.consumidorEmail
          }
        : null,
    token: r.token,
    // 0029: pagamento online, na visão do CLIENTE (sem id do Stripe; "falhou" sai como "em andamento").
    pagamento: opcoes.pagamento ? await lerPagamentoResumo(prisma, tenantId, r.id, "cliente") : null,
    // 0030 (H5): quanto volta se o cliente cancelar agora — só reserva paga e confirmada.
    cancelamento: opcoes.pagamento ? await previaDaReserva(prisma, tenantId, tz, r, opcoes.agora) : null,
    // 0039: a página do token esconde o "Cancelar" por aqui — relógio do servidor, não o do aparelho.
    jaComecou: reservaJaComecou(r.itens, opcoes.agora ?? new Date())
  };
}

async function previaDaReserva(
  prisma: PrismaClient,
  tenantId: string,
  tz: string,
  r: ReservaComItens,
  agora: Date = new Date()
) {
  const contexto = await lerContextoCancelamentoPago(prisma, tenantId, r, agora);
  return contexto ? previaParaContrato(contexto.previa, tz) : null;
}

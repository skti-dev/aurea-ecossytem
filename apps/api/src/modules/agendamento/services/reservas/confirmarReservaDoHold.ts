import type { PrismaClient } from "@prisma/client";
import type { ConfirmarReservaResponse } from "@aurea/contracts";
import { AppError } from "../../../../shared/errors/AppError";
import type { HoldStore } from "../../../../shared/infra/contadores/HoldStore";
import type { ObterConfigService } from "../config/ObterConfigService";
import type { AgendarNotificacaoService } from "../notificacoes/AgendarNotificacaoService";
import { comPrazo } from "../../../../shared/infra/comPrazo";
import { PRAZO_ENFILEIRAR_POS_COMMIT_MS } from "../notificacoes/FilaNotificacoes";
import { liberarTravas } from "./conferirDonoDoHold";
import { montarReservaPublica } from "./montarReservaPublica";

export interface DepsPosConfirmacao {
  prisma: PrismaClient;
  obterConfig: ObterConfigService;
  holds: HoldStore;
  notificacoes: AgendarNotificacaoService;
}

/**
 * O que acontece DEPOIS de uma reserva virar `confirmada`, igual para o `/confirmar` de hoje e para o
 * "pagar no local" depois de tentar pagar (agendamento/0029): libera as travas do segredo, lembra os dados
 * do consumidor com sessão (0023, D12), monta a resposta pública e enfileira a confirmação (0006).
 *
 * Tudo aqui é pós-commit: falhar em lembrar os dados ou em enfileirar não desfaz uma reserva gravada — e não troca a
 * resposta (agendamento/0036, D4): soltar as travas é melhor-esforço (as chaves vencem sozinhas e não decidem ocupação),
 * e o enfileiramento tem prazo (a fila espera o Redis voltar; sem prazo, uma queda penduraria a resposta).
 */
export async function posConfirmacao(
  deps: DepsPosConfirmacao,
  dados: {
    tenantId: string;
    reservaId: string;
    segredoHold: string;
    consumidor?: { id: string; nome: string; telefone: string };
  }
): Promise<ConfirmarReservaResponse> {
  const { prisma, obterConfig, holds, notificacoes } = deps;
  const { tenantId, reservaId } = dados;

  const reserva = await prisma.reserva.findFirst({
    where: { id: reservaId, tenantId },
    include: { itens: true }
  });
  if (!reserva) {
    throw new AppError("Reserva não encontrada.", 404, "RESERVA_NOT_FOUND");
  }

  try {
    await liberarTravas(holds, tenantId, reserva.itens, dados.segredoHold);
  } catch (e) {
    console.warn(
      `[reservas] travas do hold não liberadas após confirmar (reserva ${reservaId}, tenant ${tenantId}): ${(e as Error).message}`
    );
  }

  // 0023 (D12): nome e telefone lembrados para a próxima reserva. Filtrado por `id` E `tenantId`.
  if (dados.consumidor) {
    try {
      await prisma.consumidor.updateMany({
        where: { id: dados.consumidor.id, tenantId },
        data: { nome: dados.consumidor.nome, telefone: dados.consumidor.telefone }
      });
    } catch (e) {
      console.error(`[consumidor] falha ao lembrar os dados: ${(e as Error).message}`);
    }
  }

  const tz = (await obterConfig.execute({ tenantId })).timezone;
  const publica = await montarReservaPublica(prisma, tenantId, tz, reserva);

  // Notificação de confirmação + lembretes (0006). Fail-open.
  try {
    await comPrazo(notificacoes.aoConfirmar(tenantId, reservaId), PRAZO_ENFILEIRAR_POS_COMMIT_MS, () =>
      console.warn(`[notificacao] confirmação ainda enfileirando após o prazo (reserva ${reservaId}, tenant ${tenantId}).`)
    );
  } catch (e) {
    console.error(`[notificacao] falha ao enfileirar confirmacao: ${(e as Error).message}`);
  }

  return { token: publica.token, reserva: publica };
}

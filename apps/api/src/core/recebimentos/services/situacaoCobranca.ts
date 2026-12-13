import type { PrismaClient } from "@prisma/client";
import { podeCobrar } from "@aurea/contracts";
import { estadoDaLinha } from "./projetarContaRecebimento";

/** O que um módulo precisa saber para cobrar em nome do estabelecimento. */
export interface SituacaoCobranca {
  /** A conta está `ativa`. ⚠️ NÃO é entitlement: a rota de cobrança passa pelos DOIS portões. */
  podeCobrar: boolean;
  /** Pix habilitado na conta (em conta com painel completo, quem ativa é o lojista). */
  pixAtivo: boolean;
  /** `acct_…` do NOSSO banco (nunca do cliente), ou `null` sem conta. */
  stripeContaId: string | null;
}

/**
 * Leitura da conta de recebimento para quem vai COBRAR (agendamento/0029, plan T4.2). Só leitura, sem
 * Stripe: usa o estado que a core/0020 mantém verdadeiro (webhook + releitura). Escopada pela PK
 * `tenantId` (invariante 1). Não passa pelo escritor único: não escreve nada.
 */
export async function situacaoCobranca(
  prisma: PrismaClient,
  tenantId: string
): Promise<SituacaoCobranca> {
  const linha = await prisma.contaRecebimento.findUnique({ where: { tenantId } });
  const pode = podeCobrar(estadoDaLinha(linha));
  return {
    podeCobrar: pode,
    pixAtivo: pode && linha !== null && linha.pixAtivo,
    stripeContaId: linha?.stripeContaId ?? null
  };
}

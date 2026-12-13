import type { Prisma } from "@prisma/client";

/**
 * Porta da alavanca do admin para as sessões PÚBLICAS de um tenant (agendamento/0041, #108).
 *
 * Suspender um estabelecimento corta o painel e a superfície pública (`withTenant` → 404), mas as sessões
 * do consumidor-final (agendamento/0023) ficavam no banco, inertes, e voltavam a valer na reativação dentro
 * dos 30 dias. Elas são dado do módulo de agendamento, e o núcleo não importa módulo: o núcleo declara esta
 * interface e o `container.ts` registra a implementação do agendamento no token — o mesmo padrão do
 * `ProcessadorPagamentoConnect` (0029).
 *
 * Contrato para quem implementa: apaga SÓ as sessões do `tenantId` dado, no cliente dado (a transação da
 * alavanca, ou o cliente raiz), sem ler nem devolver linha nenhuma. Recusa `tenantId` vazio — no Prisma, um
 * `where: { tenantId: undefined }` vira "sem filtro" e apagaria de todos os tenants (G4 do guard).
 *
 * Uma implementação só (`container.register`): um segundo módulo com sessão pública pediria uma lista (R5).
 */
export const TOKEN_REVOGAR_SESSOES_PUBLICAS = "RevogarSessoesPublicasDoTenant";

export interface RevogarSessoesPublicasDoTenant {
  revogar(db: Prisma.TransactionClient, tenantId: string): Promise<void>;
}

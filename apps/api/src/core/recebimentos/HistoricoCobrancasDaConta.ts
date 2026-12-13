/**
 * Porta do núcleo para "esta conta de recebimento já cobrou pelo Aurea?" (core/0041, #132, E2 do plano).
 *
 * A troca de uma conta de recebimento por outra (o vínculo de uma conta Stripe que o lojista já tem) só é permitida se a
 * conta atual NUNCA cobrou: os reembolsos, as devoluções e as contestações das reservas antigas dependem da conta em
 * que foram cobradas. O carimbo `ContaRecebimento.cobrancasHabilitadasDesde` é a primeira barreira; esta porta é a
 * segunda (o guard pediu as duas): ela olha as SESSÕES DE PAGAMENTO, que são dado do módulo de agendamento. O núcleo
 * não importa o módulo: declara esta interface, e o `container.ts` registra a implementação do agendamento no token —
 * o mesmo padrão de `ProcessadorPagamentoConnect` e `RevogarSessoesPublicasDoTenant`.
 *
 * Contrato para quem implementa: só LÊ, filtra por `tenantId` E `stripeContaId`, não devolve linha nenhuma (só o
 * booleano) e recusa valor vazio — no Prisma, um `undefined` no `where` vira "sem filtro".
 */
export const TOKEN_HISTORICO_COBRANCAS_DA_CONTA = "HistoricoCobrancasDaConta";

export interface HistoricoCobrancasDaConta {
  houveCobranca(tenantId: string, stripeContaId: string): Promise<boolean>;
}

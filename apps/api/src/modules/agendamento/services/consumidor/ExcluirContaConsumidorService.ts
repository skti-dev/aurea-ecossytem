import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";

/**
 * Excluir a conta do consumidor (agendamento/0041, #109 — LGPD, art. 18, VI).
 *
 * Apaga, **numa transação** e **só neste estabelecimento**: todas as sessões do consumidor (todos os
 * aparelhos), o código de acesso vivo do e-mail dele e o cadastro (e-mail, nome e telefone lembrados).
 *
 * ## O que NÃO apaga (decisão P1)
 *
 * As reservas, os pagamentos, as contestações e as trilhas append-only ficam intactos: são registro do
 * estabelecimento. A `Reserva` não tem FK para `Consumidor` (o vínculo é o e-mail, P3 da 0023), então
 * nada cai em cascata. Os escritores de `Consumidor` fora da 0023 (`FinalizarPagamentoService`,
 * `confirmarReservaDoHold`) são `updateMany` por `{ id, tenantId }`: um pagamento finalizado depois da
 * exclusão atualiza zero linhas e não recria o cadastro (C10).
 *
 * ## Isolamento
 *
 * `consumidorId` e `email` vêm SÓ de `req.consumidor` (a sessão já conferida contra o tenant do slug).
 * Os três `deleteMany` levam `tenantId` + o dono: o mesmo e-mail em outro estabelecimento é outro
 * consumidor (P1 da 0023) e não é tocado. `deleteMany` e não `delete`: uma segunda exclusão simultânea
 * (dois aparelhos) apaga zero linhas em vez de estourar `P2025`. As sessões cairiam pela cascata da
 * relação; o `deleteMany` explícito não depende do schema.
 */
@injectable()
export class ExcluirContaConsumidorService {
  constructor(@inject("PrismaClient") private readonly prisma: PrismaClient) {}

  async execute({
    tenantId,
    consumidorId,
    email
  }: {
    tenantId: string;
    consumidorId: string;
    email: string;
  }): Promise<void> {
    await this.prisma.$transaction([
      this.prisma.sessaoConsumidor.deleteMany({ where: { tenantId, consumidorId } }),
      this.prisma.codigoAcessoConsumidor.deleteMany({ where: { tenantId, email } }),
      this.prisma.consumidor.deleteMany({ where: { id: consumidorId, tenantId } })
    ]);
  }
}

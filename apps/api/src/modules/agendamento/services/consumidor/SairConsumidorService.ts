import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";

/**
 * Sair (agendamento/0023, C15): apaga a sessão no servidor — a revogação é de verdade, não só o
 * cookie. Idempotente: sem sessão, não faz nada, e a rota responde igual (não diz se havia uma).
 *
 * 0024 (C14, S1 do invariantes-guard): apaga **todas** as sessões do consumidor **neste
 * estabelecimento** — todos os aparelhos. Com "Minhas reservas", uma sessão nas mãos de outra pessoa
 * mostra onde e quando a dona vai estar; entrar pelo código e tocar em Sair é como ela corta esse
 * acesso. Filtrado por `consumidorId` **e** `tenantId` (invariante 1): o mesmo e-mail em outro
 * estabelecimento é outro consumidor (P1) e não é tocado.
 */
@injectable()
export class SairConsumidorService {
  constructor(@inject("PrismaClient") private readonly prisma: PrismaClient) {}

  async execute({
    tenantId,
    consumidorId
  }: {
    tenantId: string;
    consumidorId: string;
  }): Promise<void> {
    await this.prisma.sessaoConsumidor.deleteMany({ where: { tenantId, consumidorId } });
  }
}

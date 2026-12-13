import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import type { ChaveCliente } from "@aurea/contracts";
import { AppError } from "../../../../shared/errors/AppError";
import type { HoldStore } from "../../../../shared/infra/contadores/HoldStore";
import { clienteEmAlteracao, comTravaDoCliente } from "../clientes/travaCliente";
import { colunasDaChave, colunasDaPrincipal, exigirTenant, mesmaChave, resolverPrincipal } from "./grupoDoCliente";

/**
 * `POST /modules/agendamento/clientes/separar` (agendamento/0048, P3) — o DONO devolve um contato juntado a cliente
 * próprio: apaga o vínculo `contato → principal`. As reservas e as notas que nasceram com o contato voltam a aparecer
 * nele (nada foi reescrito — P1); as notas escritas depois de juntar ficam com a principal.
 *
 * Sob a trava da principal (D5), com a reconferência dentro dela. Contato que não está juntado a ESTE cliente ⇒
 * `404 VINCULO_NAO_ENCONTRADO`.
 *
 * INVARIANTE 1: `deleteMany` por `{ tenantId, chave, principal }` — as colunas pelos helpers que lançam com valor vazio
 * (G1: sem o valor, o filtro sumiria e o `deleteMany` levaria todos os vínculos daquele tipo).
 */
@injectable()
export class SepararContatoService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject("HoldStore") private readonly holds: HoldStore
  ) {}

  async execute({
    tenantId,
    chave,
    contato
  }: {
    tenantId: string;
    chave: ChaveCliente;
    contato: ChaveCliente;
  }): Promise<void> {
    exigirTenant(tenantId);
    const colunasContato = colunasDaChave(contato);
    const p = await resolverPrincipal(this.prisma, tenantId, chave);

    await comTravaDoCliente(this.holds, tenantId, p, async () => {
      if (!mesmaChave(await resolverPrincipal(this.prisma, tenantId, chave), p)) throw clienteEmAlteracao();
      const r = await this.prisma.vinculoCliente.deleteMany({
        where: { tenantId, ...colunasContato, ...colunasDaPrincipal(p) }
      });
      if (r.count === 0) {
        throw new AppError("Este contato não está junto deste cliente.", 404, "VINCULO_NAO_ENCONTRADO");
      }
    });
    console.info(`[juncao-cliente] tenant=${tenantId} separado=1`);
  }
}

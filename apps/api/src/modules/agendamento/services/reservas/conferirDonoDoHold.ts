import type { HoldStore } from "../../../../shared/infra/contadores/HoldStore";

/** Um item de reserva do ponto de vista da trava: quem e quando. */
export interface ItemTravado {
  profissionalId: string;
  inicio: Date;
}

/** As chaves Redis das travas de um carrinho (0003/0009): uma por `(profissional, instante)`. */
export function chavesDoHold(tenantId: string, itens: ItemTravado[]): string[] {
  return itens.map((item) => `hold:${tenantId}:${item.profissionalId}:${item.inicio.getTime()}`);
}

/**
 * TODAS as travas do carrinho pertencem a este segredo? (Só quem segurou confirma — 0003.) Extraído do
 * `ConfirmarReservaService` na agendamento/0029, que o usa também no pagamento.
 */
export async function conferirDonoDoHold(
  holds: HoldStore,
  tenantId: string,
  itens: ItemTravado[],
  segredo: string
): Promise<boolean> {
  for (const chave of chavesDoHold(tenantId, itens)) {
    if ((await holds.dono(chave)) !== segredo) return false;
  }
  return true;
}

/** Libera as travas do carrinho (compare-and-delete: só se ainda somos o dono). */
export async function liberarTravas(
  holds: HoldStore,
  tenantId: string,
  itens: ItemTravado[],
  segredo: string
): Promise<void> {
  for (const chave of chavesDoHold(tenantId, itens)) await holds.liberar(chave, segredo);
}

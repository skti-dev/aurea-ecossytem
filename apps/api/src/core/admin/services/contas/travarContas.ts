import { Prisma } from "@prisma/client";

/** O que a trava devolve de cada conta: o mínimo para decidir, lido DEPOIS de esperar a trava. */
export interface ContaTravada {
  id: string;
  email: string;
  ativo: boolean;
}

/**
 * Trava as linhas de `platform_admins` das contas envolvidas numa escrita de gestão (core/0044, D5) e devolve o
 * estado delas **depois** de obter a trava.
 *
 * ## Por que existe — o último admin
 *
 * "Ninguém desativa a si mesmo" sozinho não fecha o caso concorrente: A desativa B enquanto B desativa A, cada um
 * lê o outro ativo, e os dois terminam desligados — a plataforma sem admin, e o único caminho de volta é o CLI. Com
 * as duas linhas (ator e alvo) travadas por `FOR UPDATE`, a segunda transação **espera** a primeira e, em READ
 * COMMITTED, relê a versão já confirmada da linha: vê o próprio ator desativado e é recusada. Logo, depois de
 * qualquer desativação pela interface existe ao menos um admin ativo — quem a fez.
 *
 * ## Por que `ORDER BY id`
 *
 * A→B trava {A, B}, B→A trava {B, A}. Travando sempre na mesma ordem, as duas disputam a **mesma** primeira linha e
 * uma espera a outra, em vez de cada uma segurar uma linha e esperar a outra (deadlock).
 *
 * ⚠️ É o único SQL cru de `core/admin/services/contas/`, e só sobre `platform_admins` (`routes.gate.spec.ts`).
 */
export async function travarContas(
  tx: Prisma.TransactionClient,
  ids: string[]
): Promise<Map<string, ContaTravada>> {
  const unicos = [...new Set(ids)];
  const linhas = await tx.$queryRaw<ContaTravada[]>(
    Prisma.sql`SELECT id, email, ativo FROM platform_admins WHERE id IN (${Prisma.join(unicos)}) ORDER BY id FOR UPDATE`
  );
  return new Map(linhas.map((l) => [l.id, l]));
}

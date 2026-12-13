import type { Prisma } from "@prisma/client";
import type { ChaveCliente } from "@aurea/contracts";
import { chaveParaColunas } from "../clientes/consultaClientes";

/**
 * Apaga TODAS as anotações de um cliente (agendamento/0046, C7) — 0048: de TODAS as chaves do grupo dele — dentro da transação da eliminação dos dados dele,
 * que é quem passa a `tx`. Mora na pasta das anotações: só ela toca a tabela (`anotacoes.gate.spec.ts`).
 *
 * INVARIANTE 1: `deleteMany` por `{ tenantId, OR: [{ chaveTipo, chaveValor }…] }`; lista vazia ou chave vazia lança. `tenantId` vazio lança antes de qualquer
 * chamada (um `undefined` no `where` do Prisma apagaria as notas daquela chave em TODOS os tenants — G1 do guard).
 */
export async function apagarAnotacoesDoCliente(
  tx: Prisma.TransactionClient,
  tenantId: string,
  chaves: ChaveCliente[]
): Promise<number> {
  if (!tenantId) throw new Error("tenantId obrigatório para apagar anotações.");
  if (chaves.length === 0) throw new Error("Nenhuma chave do cliente.");
  const colunas = chaves.map(chaveParaColunas);
  if (colunas.some((c) => !c.chaveValor)) throw new Error("Chave do cliente vazia.");
  const r = await tx.anotacaoCliente.deleteMany({ where: { tenantId, OR: colunas } });
  return r.count;
}

import type { PrismaClient } from "@prisma/client";
import { MAX_CLIENTES_BUSCA_ANOTACOES, type ChaveCliente } from "@aurea/contracts";
import { chaveDoMapa, chaveParaColunas } from "../clientes/consultaClientes";

/**
 * As anotações vistas DA LISTA de clientes (agendamento/0047, D6): quantas notas cada cliente tem (P5) e quais clientes
 * têm uma nota com o termo da busca (P6). Mora na pasta das anotações porque só ela toca a tabela
 * (`anotacoes.gate.spec.ts`); só o texto nunca sai daqui — a lista recebe contagens e chaves.
 *
 * Importado SÓ pelos serviços da lista, do detalhe e do cliente da reserva (`services/clientes/`), que por sua vez só o
 * roteador privado importa — o gate trava as duas pontas (G1 da crítica).
 *
 * INVARIANTE 1: todo `where` leva o `tenantId`, e `tenantId` vazio lança antes de consultar (um `undefined` no `where`
 * do Prisma leria as notas de TODOS os tenants). Sem SQL cru (o gate proíbe na pasta).
 */

/** 0048: `chaveDoMapa` mora no `consultaClientes.ts` (a junção também usa, sem importar esta pasta). */
export { chaveDoMapa };

function exigirTenant(tenantId: string): void {
  if (!tenantId) throw new Error("tenantId obrigatório para ler anotações.");
}

/** 0048: as notas de um GRUPO = a soma das notas de cada chave dele. Puro. */
export function somarAnotacoes(contagem: Map<string, number>, chaves: ChaveCliente[]): number {
  return chaves.reduce((soma, c) => soma + (contagem.get(chaveDoMapa(c)) ?? 0), 0);
}

/** Quantas notas cada cliente da lista tem, no tenant. Chave sem nota fica fora do mapa (= 0). */
export async function contarAnotacoes(
  prisma: PrismaClient,
  tenantId: string,
  chaves: ChaveCliente[]
): Promise<Map<string, number>> {
  exigirTenant(tenantId);
  const contagem = new Map<string, number>();
  if (chaves.length === 0) return contagem;
  const grupos = await prisma.anotacaoCliente.groupBy({
    by: ["chaveTipo", "chaveValor"],
    where: { tenantId, OR: chaves.map(chaveParaColunas) },
    _count: { _all: true }
  });
  for (const g of grupos) contagem.set(`${g.chaveTipo}:${g.chaveValor}`, g._count._all);
  return contagem;
}

/**
 * As chaves dos clientes com uma nota que contém o termo (maiúsculas e minúsculas tanto faz; acento conta — R4), no
 * tenant, no máximo `MAX_CLIENTES_BUSCA_ANOTACOES` (R5). Vão para o `HAVING` da busca, que só restringe os grupos que já
 * saíram do CTE preso ao tenant.
 */
export async function chavesComAnotacao(
  prisma: PrismaClient,
  tenantId: string,
  termo: string
): Promise<{ emails: string[]; telefones: string[] }> {
  exigirTenant(tenantId);
  const linhas = await prisma.anotacaoCliente.findMany({
    where: { tenantId, texto: { contains: termo, mode: "insensitive" } },
    distinct: ["chaveTipo", "chaveValor"],
    select: { chaveTipo: true, chaveValor: true },
    orderBy: [{ chaveTipo: "asc" }, { chaveValor: "asc" }],
    take: MAX_CLIENTES_BUSCA_ANOTACOES
  });
  return {
    emails: linhas.filter((l) => l.chaveTipo === "email").map((l) => l.chaveValor),
    telefones: linhas.filter((l) => l.chaveTipo === "telefone").map((l) => l.chaveValor)
  };
}

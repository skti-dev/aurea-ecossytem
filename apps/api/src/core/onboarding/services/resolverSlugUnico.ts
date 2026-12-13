import type { Prisma } from "@prisma/client";
import { ehReservado, gerarSlug } from "@aurea/contracts";

/**
 * Resolve um slug ÚNICO para o tenant a partir do nome do estabelecimento.
 *
 * Base = `gerarSlug` (puro, compartilhado com o painel). Se o candidato for reservado
 * (`onboarding`, `api`, …) ou já existir no banco, tenta o próximo sufixo (`-2`, `-3`, …).
 * A checagem roda DENTRO da transação (recebe o `tx`); o `@unique` do banco é a rede
 * final contra corrida — o retry por P2002 fica no serviço que abre a transação.
 */
export async function resolverSlugUnico(
  tx: Prisma.TransactionClient,
  nome: string
): Promise<string> {
  const base = gerarSlug(nome);

  for (let n = 1; ; n++) {
    const candidato = n === 1 ? base : `${base}-${n}`;

    if (ehReservado(candidato)) {
      continue; // pula reservados; o próximo sufixo já não colide com a lista
    }

    const existe = await tx.tenant.findUnique({
      where: { slug: candidato },
      select: { id: true }
    });
    if (!existe) {
      return candidato;
    }
  }
}

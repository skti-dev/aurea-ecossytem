import type { PrismaClient } from "@prisma/client";
import type { AnotacaoCliente } from "@aurea/contracts";
import { AppError } from "../../../../shared/errors/AppError";
import { instanteISO } from "../../motor/tempo";

/** Uma linha de `AnotacaoCliente` como sai do banco (só os campos que a montagem usa). */
export interface LinhaAnotacao {
  id: string;
  texto: string;
  autorId: string;
  criadaEm: Date;
  editadaEm: Date | null;
}

/** Os campos lidos de `AnotacaoCliente` — nunca o `tenantId` nem a chave, que não saem na resposta. */
export const anotacaoSelect = {
  id: true,
  texto: true,
  autorId: true,
  criadaEm: true,
  editadaEm: true
} as const;

/** Autor que não existe mais (ou não é deste tenant). */
export const AUTOR_DESCONHECIDO = "Alguém da equipe";

export const anotacaoNaoEncontrada = () =>
  new AppError("Anotação não encontrada.", 404, "ANOTACAO_NAO_ENCONTRADA");

/** A ordem de exibição: da mais nova para a mais antiga, com desempate estável pelo id. */
export const ordemAnotacoes = [{ criadaEm: "desc" as const }, { id: "desc" as const }];

/**
 * Linhas → `AnotacaoCliente[]` (agendamento/0045), campo a campo. Os nomes dos autores vêm de UMA leitura
 * `user.findMany({ id in, tenantId })` — INVARIANTE 1: um `autorId` de outro tenant (que não deveria existir) não
 * revela nome nenhum. Nunca devolve `tenantId`, `autorId` nem a chave do cliente. Instantes no fuso do tenant.
 */
export async function montarAnotacoes(
  prisma: Pick<PrismaClient, "user">,
  tenantId: string,
  tz: string,
  linhas: LinhaAnotacao[]
): Promise<AnotacaoCliente[]> {
  if (linhas.length === 0) return [];
  const ids = [...new Set(linhas.map((l) => l.autorId))];
  const autores = await prisma.user.findMany({
    where: { id: { in: ids }, tenantId },
    select: { id: true, nome: true }
  });
  const nomes = new Map(autores.map((a) => [a.id, a.nome]));
  return linhas.map((l) => ({
    id: l.id,
    texto: l.texto,
    autorNome: nomes.get(l.autorId) ?? AUTOR_DESCONHECIDO,
    criadaEm: instanteISO(l.criadaEm.getTime(), tz),
    editadaEm: l.editadaEm ? instanteISO(l.editadaEm.getTime(), tz) : null
  }));
}

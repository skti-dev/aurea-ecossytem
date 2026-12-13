import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import type { AdminConta } from "@aurea/contracts";

/** Teto da lista. A equipe é de poucas pessoas; o teto só impede que a resposta cresça sem limite. */
const MAX_CONTAS = 200;

/** O `select` que alimenta {@link projetarConta}. Exportado para as escritas não alargarem por descuido. */
export const SELECT_CONTA = {
  id: true,
  nome: true,
  email: true,
  ativo: true,
  totpAtivadoEm: true,
  bloqueadoAte: true,
  criadoEm: true
} as const;

/**
 * **G1** — quem tem acesso à área administrativa (core/0044, #59).
 *
 * ⚠️ Não é leitura cross-tenant: `PlatformAdmin` não tem `tenantId`. É a categoria de gestão de contas, separada da
 * lista fechada L1–L4/E1/E2, com pasta própria (`services/contas/`) travada pelo `routes.gate.spec.ts`.
 *
 * **Projeção fechada:** o `select` nomeia cada coluna e a saída é montada campo a campo. Hash, segredo do TOTP e o
 * contador de falhas nunca entram no `select` — o que a tela precisa deles são dois booleanos.
 */
@injectable()
export class ListarAdminsService {
  constructor(@inject("PrismaClient") private readonly prisma: PrismaClient) {}

  async execute(): Promise<AdminConta[]> {
    const agora = new Date();
    const contas = await this.prisma.platformAdmin.findMany({
      select: SELECT_CONTA,
      orderBy: { criadoEm: "asc" },
      take: MAX_CONTAS
    });

    return contas.map((c) => projetarConta(c, agora));
  }
}

/** A projeção de uma conta, num lugar só — a lista e as escritas devolvem a mesma forma. */
export function projetarConta(
  c: {
    id: string;
    nome: string;
    email: string;
    ativo: boolean;
    totpAtivadoEm: Date | null;
    bloqueadoAte: Date | null;
    criadoEm: Date;
  },
  agora: Date
): AdminConta {
  return {
    id: c.id,
    nome: c.nome,
    email: c.email,
    ativo: c.ativo,
    totpAtivado: c.totpAtivadoEm !== null,
    bloqueado: c.bloqueadoAte !== null && c.bloqueadoAte.getTime() > agora.getTime(),
    criadoEm: c.criadoEm
  };
}

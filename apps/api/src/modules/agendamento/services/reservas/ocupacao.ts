import { createHash } from "crypto";
import { Prisma, type PrismaClient } from "@prisma/client";
import { AppError } from "../../../../shared/errors/AppError";

/**
 * Exclusão por INTERVALO na agenda de um profissional (agendamento/0034, roadmap #165).
 *
 * ## Por que existe
 *
 * A trava Redis do hold (`hold:<tenant>:<profissional>:<inícioMs>`) é por INSTANTE. A grade do motor depende da duração,
 * então 10:00 (60 min) e 10:30 (30 min) do mesmo profissional pegam chaves diferentes, os dois passam pelo motor antes de
 * qualquer gravação, e os dois gravam: overbooking. O mesmo valia para o reagendar, para o pagamento tardio (E3) e para
 * as transições de um hold "ativo" feitas com um `agora` lido antes de uma chamada ao Stripe.
 *
 * ## Como
 *
 * Todo escritor que OCUPA a agenda (cria, move, confirma ou estende) grava dentro de `comTransacaoDeOcupacao`, e o 1º
 * passo do corpo é `garantirOcupacaoLivre`: trava consultiva do Postgres por (tenant, profissional) e releitura da
 * ocupação com o MESMO predicado do motor. Duas transações sobre o mesmo profissional nunca fazem "reler → gravar" ao
 * mesmo tempo. O `ocupacao.gate.spec.ts` trava a lista de quem escreve `Reserva`/`ReservaServico`.
 *
 * - **Sem espera:** `pg_try_advisory_xact_lock`. Chave ocupada ⇒ a transação inteira é desfeita e repetida, com uma
 *   pausa FORA dela. Esperar dentro da transação seguraria uma conexão do pool, que é um só para todos os tenants.
 * - **A trava morre com a transação** (commit ou rollback): sem prazo, sem relógio, nada fica preso se o processo cai.
 * - **READ COMMITTED explícito:** a releitura é um statement posterior à trava e tira um snapshot novo, que vê o commit
 *   de quem segurava a chave. Em REPEATABLE READ o snapshot nasceria no 1º `SELECT` e a releitura ficaria cega.
 * - Um `agora` velho na releitura só conta MAIS holds como ativos: é conservador.
 */

/** Sobreposição achada na releitura, sob a trava. Nada foi gravado. */
export class OcupacaoIndisponivel extends Error {
  constructor() {
    super("Ocupação indisponível: o intervalo se sobrepõe a outro atendimento.");
    this.name = "OcupacaoIndisponivel";
  }
}

/** A trava de um profissional estava com outra transação em todas as tentativas. Nada foi gravado. */
export class OcupacaoEmDisputa extends Error {
  constructor() {
    super("Ocupação em disputa: a trava do profissional estava com outra transação.");
    this.name = "OcupacaoEmDisputa";
  }
}

/**
 * Resposta à disputa quando o hold é DO PRÓPRIO cliente (confirmar, pagar no local, prolongar para pagar). Não pode ser
 * `SLOT_EM_HOLD`: o agendar o traduz como "…Escolha outro.", e o cliente largaria um hold válido por uma contenção de
 * milissegundos (guard R2-1). O agendar não mapeia `RESERVA_EM_ALTERACAO` e por isso mostra esta mensagem.
 */
export function erroDisputaNoProprioHold(): AppError {
  return new AppError(
    "Seu horário continua reservado. Tente de novo em instantes.",
    409,
    "RESERVA_EM_ALTERACAO"
  );
}

/** Um atendimento do ponto de vista da agenda: quem e quando (`[inicio, fim)`). */
export interface ItemOcupacao {
  profissionalId: string;
  inicio: Date;
  fim: Date;
}

/** O que a releitura não conta: o próprio item (reagendar) ou a própria reserva (as transições dela). */
export interface IgnorarNaOcupacao {
  reservaId?: string;
  itemId?: string;
}

/** Quantas vezes a transação inteira é tentada antes de desistir. */
export const TENTATIVAS_OCUPACAO = 3;
/** Pausa antes da 2ª e da 3ª tentativa (ms), mais uma variação aleatória de até 50%. Sempre fora da transação. */
export const PAUSAS_OCUPACAO_MS = [20, 60] as const;

/**
 * "Este item ocupa a agenda": reserva `confirmada`, ou `hold` ainda no prazo. O MESMO predicado no motor
 * (`ReservasOcupadasPrisma`), na releitura e no guard de agendamentos afetados — os três nunca divergem.
 */
export function ocupacaoAtivaWhere(agora: Date): Prisma.ReservaWhereInput {
  return { OR: [{ status: "confirmada" }, { status: "hold", expiraEm: { gt: agora } }] };
}

/**
 * Chave da trava consultiva: 64 bits de `sha256("agendamento:ocupacao:<tenant>:<profissional>")`, com sinal (int8).
 * O `tenantId` vai na chave (invariante 1). Duas chaves que colidem só serializam mais: a releitura filtra por tenant e
 * profissional, então a colisão nunca troca o resultado.
 */
export function chaveDaOcupacao(tenantId: string, profissionalId: string): bigint {
  const hash = createHash("sha256").update(`agendamento:ocupacao:${tenantId}:${profissionalId}`).digest();
  return BigInt.asIntN(64, hash.readBigUInt64BE(0));
}

/**
 * Trava os profissionais dos `itens` e relê a ocupação deles. ⚠️ SÓ dentro de `comTransacaoDeOcupacao` (ou de uma
 * `$transaction` em READ COMMITTED que repita em `OcupacaoEmDisputa`), e ANTES de qualquer escrita.
 *
 * - Chaves deduplicadas e tomadas em ordem crescente, sem espera: uma recusada ⇒ `OcupacaoEmDisputa`.
 * - Achou um item que ocupa e se sobrepõe (fronteira semiaberta: encostar não é sobrepor) ⇒ `OcupacaoIndisponivel`.
 */
export async function garantirOcupacaoLivre(
  tx: Prisma.TransactionClient,
  entrada: { tenantId: string; agora: Date; itens: ItemOcupacao[]; ignorar?: IgnorarNaOcupacao }
): Promise<void> {
  // Fora de transação, a trava consultiva cairia no fim do próprio statement, e a exclusão sumiria sem erro. O cliente
  // de transação do Prisma não tem `$transaction`; o tipo `TransactionClient` não impede o cliente raiz (é um `Omit`).
  if ("$transaction" in tx) {
    throw new Error("garantirOcupacaoLivre exige o cliente da transação.");
  }
  const { tenantId, agora, itens, ignorar } = entrada;
  if (itens.length === 0) {
    throw new Error("garantirOcupacaoLivre sem itens.");
  }

  const chaves = [...new Set(itens.map((i) => chaveDaOcupacao(tenantId, i.profissionalId)))].sort((a, b) =>
    a < b ? -1 : a > b ? 1 : 0
  );
  for (const chave of chaves) {
    // `$queryRaw`, não `$executeRaw` com o `pg_advisory_xact_lock`: o `void` dele não desserializa no Prisma 5.
    const [linha] = await tx.$queryRaw<{ ok: boolean }[]>`SELECT pg_try_advisory_xact_lock(${chave}) AS ok`;
    if (!linha?.ok) throw new OcupacaoEmDisputa();
  }

  for (const item of itens) {
    const outro = await tx.reservaServico.findFirst({
      where: {
        tenantId,
        profissionalId: item.profissionalId,
        inicio: { lt: item.fim },
        fim: { gt: item.inicio },
        ...(ignorar?.itemId ? { id: { not: ignorar.itemId } } : {}),
        ...(ignorar?.reservaId ? { reservaId: { not: ignorar.reservaId } } : {}),
        reserva: ocupacaoAtivaWhere(agora)
      },
      select: { id: true }
    });
    if (outro) throw new OcupacaoIndisponivel();
  }
}

const dormirPadrao = (ms: number) => new Promise<void>((resolver) => setTimeout(resolver, ms));

/**
 * Roda `corpo` numa transação READ COMMITTED, repetindo a transação INTEIRA (até `TENTATIVAS_OCUPACAO`) quando a trava
 * de um profissional está com outra. A pausa entre tentativas é fora da transação: nenhuma conexão fica presa.
 * `OcupacaoIndisponivel` e qualquer outro erro não repetem. Esgotou ⇒ aviso só com ids e `OcupacaoEmDisputa`.
 *
 * ⚠️ O corpo é repetido: nada nele pode ter efeito fora do banco (Stripe, Redis, fila) — essas coisas vêm antes ou
 * depois.
 */
export async function comTransacaoDeOcupacao<T>(
  prisma: PrismaClient,
  /** Só ids, para o aviso de disputa esgotada. */
  aviso: { tenantId: string; profissionalIds?: string[]; reservaId?: string },
  corpo: (tx: Prisma.TransactionClient) => Promise<T>,
  dormir: (ms: number) => Promise<void> = dormirPadrao
): Promise<T> {
  for (let tentativa = 1; ; tentativa++) {
    try {
      return await prisma.$transaction(corpo, {
        isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted
      });
    } catch (erro) {
      if (!(erro instanceof OcupacaoEmDisputa)) throw erro;
      if (tentativa >= TENTATIVAS_OCUPACAO) {
        const partes = [`tenant=${aviso.tenantId}`];
        if (aviso.reservaId) partes.push(`reserva=${aviso.reservaId}`);
        if (aviso.profissionalIds?.length) partes.push(`profissionais=${[...new Set(aviso.profissionalIds)].join(",")}`);
        console.warn(`[ocupacao:disputa-esgotada] ${partes.join(" ")}`);
        throw erro;
      }
      const base = PAUSAS_OCUPACAO_MS[Math.min(tentativa, PAUSAS_OCUPACAO_MS.length) - 1]!;
      await dormir(Math.round(base * (1 + Math.random() * 0.5)));
    }
  }
}

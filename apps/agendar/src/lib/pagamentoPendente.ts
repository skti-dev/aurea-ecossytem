import { z } from "zod";
import { TokenOpaco } from "@aurea/contracts";

/**
 * O pagamento em andamento desta aba (agendamento/0029, T15).
 *
 * Ao ir para a página de pagamento, o `agendar` sai do ar: o carrinho e o hold viviam em `useState`
 * (`AgendarPage`). Para a tela de retorno (`/:slug/pagamento/:reservaId`) perguntar a situação, ela
 * precisa do `segredoHold` — a prova de posse que a api confere contra o hash gravado no pagamento.
 *
 * ⚠️ EXPOSIÇÃO MÍNIMA: guarda **só** `{ reservaId, segredoHold, criadoEm }`. Nenhum dado pessoal (nome,
 * telefone, e-mail): a api já os tem, e as tentativas seguintes não os reenviam. `sessionStorage` (e não
 * `localStorage`): morre com a aba, e o link aberto em outro aparelho cai na tela "sem storage".
 *
 * Uma entrada por estabelecimento (slug), que vale 75 min — o prazo absoluto de uma reserva em
 * pagamento (E2). Tudo em `try/catch`: storage bloqueado, cheio ou ausente (aba privada, pré-renderização)
 * vira `null`/no-op, nunca exceção — a tela cai no "sem storage", que é uma saída válida.
 */

/** O prazo absoluto de uma reserva em pagamento (E2): 75 min desde a primeira ida ao pagamento. */
export const VALIDADE_PENDENTE_MS = 75 * 60 * 1000;

const PREFIXO = "aurea.pagamentoPendente.";

const Pendente = z
  .object({
    reservaId: z.string().uuid(),
    segredoHold: TokenOpaco,
    criadoEm: z.number().int().nonnegative()
  })
  .strict();
export type PagamentoPendente = z.infer<typeof Pendente>;

/** O pedaço do `Storage` que usamos — injetável nos testes. */
export type ArmazenamentoPendente = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** O `sessionStorage`, ou `null` quando ele não existe ou o acesso é bloqueado (o getter lança). */
function sessao(): ArmazenamentoPendente | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

const chave = (slug: string) => `${PREFIXO}${slug}`;

/** O pendente VÁLIDO do estabelecimento, ou `null` (ausente, corrompido, vencido ou storage indisponível). */
export function lerPendente(
  slug: string,
  agora: number = Date.now(),
  storage: ArmazenamentoPendente | null = sessao()
): PagamentoPendente | null {
  if (!storage) return null;
  try {
    const bruto = storage.getItem(chave(slug));
    if (!bruto) return null;
    const r = Pendente.safeParse(JSON.parse(bruto));
    if (!r.success || agora - r.data.criadoEm >= VALIDADE_PENDENTE_MS || r.data.criadoEm > agora) {
      storage.removeItem(chave(slug));
      return null;
    }
    return r.data;
  } catch {
    return null;
  }
}

/**
 * Grava o pendente. Se já existe um da MESMA reserva, mantém o `criadoEm` dele: tentar de novo ou trocar
 * de meio não estica o prazo (a api também não estica, E2). Devolve se gravou.
 */
export function gravarPendente(
  slug: string,
  dados: { reservaId: string; segredoHold: string },
  agora: number = Date.now(),
  storage: ArmazenamentoPendente | null = sessao()
): boolean {
  if (!storage) return false;
  try {
    const anterior = lerPendente(slug, agora, storage);
    const criadoEm = anterior && anterior.reservaId === dados.reservaId ? anterior.criadoEm : agora;
    const r = Pendente.safeParse({ reservaId: dados.reservaId, segredoHold: dados.segredoHold, criadoEm });
    if (!r.success) return false;
    storage.setItem(chave(slug), JSON.stringify(r.data));
    return true;
  } catch {
    return false;
  }
}

/** Apaga o pendente do estabelecimento (todo estado final e o sucesso do "pagar no local"). */
export function apagarPendente(slug: string, storage: ArmazenamentoPendente | null = sessao()): void {
  if (!storage) return;
  try {
    storage.removeItem(chave(slug));
  } catch {
    // storage bloqueado: nada a apagar que alguém consiga ler.
  }
}

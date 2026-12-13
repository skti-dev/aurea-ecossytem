import type { ContaRecebimento } from "@prisma/client";
import type { HistoricoCobrancasDaConta } from "../HistoricoCobrancasDaConta";

/** O que a regra precisa saber da linha. */
export type LinhaParaVinculo = Pick<
  ContaRecebimento,
  "stripeContaId" | "desconectadaEm" | "cobrancasHabilitadas" | "cobrancasHabilitadasDesde"
>;

/**
 * Pode trocar a conta desta linha por uma conta Stripe que o lojista já tem? (core/0041, C9 / E1 do plano) — PURA, a
 * parte que o banco sozinho responde. É a MESMA regra do `where` de `EscritorContaRecebimento.trocarPorVinculada`
 * (há teste de equivalência):
 *
 * - sem linha ⇒ pode (o primeiro vínculo);
 * - desconectada pelo evento assinado ⇒ pode (terminal: o Stripe nem entrega mais eventos dela);
 * - **nunca cobrou** — sem o carimbo `cobrancasHabilitadasDesde` e sem cobranças habilitadas agora ⇒ pode.
 *
 * A marca `semAcessoDesde` (inferida e reversível) **não** entra: uma conta que já cobrou nunca é trocada, mesmo que
 * pareça sem acesso. A origem também não entra: uma vinculada que nunca cobrou pode ser trocada (o dono escolheu a
 * conta errada no Stripe).
 */
export function podeVincularLinha(linha: LinhaParaVinculo | null): boolean {
  if (!linha) return true;
  if (linha.desconectadaEm) return true;
  return linha.cobrancasHabilitadasDesde === null && !linha.cobrancasHabilitadas;
}

/**
 * A regra INTEIRA: a pura e, para uma conta viva que parece nunca ter cobrado, a porta `HistoricoCobrancasDaConta` (as
 * sessões de pagamento do agendamento — a segunda barreira que o guard pediu, contra um carimbo que faltasse). A
 * desconectada não precisa da porta: sem conexão, nada mais passa por ela.
 */
export async function podeVincular(
  linha: LinhaParaVinculo | null,
  tenantId: string,
  historico: HistoricoCobrancasDaConta
): Promise<boolean> {
  if (!podeVincularLinha(linha)) return false;
  if (!linha || linha.desconectadaEm) return true;
  return !(await historico.houveCobranca(tenantId, linha.stripeContaId));
}

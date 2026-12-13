import type { AssinaturaPainel } from "@aurea/contracts";

/**
 * Que porta o recurso travado oferece (core/0039, critério 7) — pura, para ser testada.
 *
 * - `ver_planos`: a assinatura ainda não é paga (teste, tolerância) ou não há cobrança no Stripe ⇒
 *   a vitrine de `/assinatura`, onde ele escolhe o plano (e, no teste, não perde os dias — 0036);
 * - `trocar_plano`: já paga e com cobrança no Stripe ⇒ o portal direto na troca de plano (quem
 *   paga troca de plano pelo portal, decisão de 2026-08-18; a vitrine não aparece para ele).
 */
export type AcaoDoConvite = "ver_planos" | "trocar_plano";

export function acaoDoConvite(
  assinatura: Pick<AssinaturaPainel, "status" | "podeGerenciarCobranca">
): AcaoDoConvite {
  return assinatura.status === "ativa" && assinatura.podeGerenciarCobranca
    ? "trocar_plano"
    : "ver_planos";
}

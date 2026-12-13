import { chaveDeProducao, urlPublicaHttps } from "../../../../shared/infra/stripe/ambiente";

/**
 * Fail-closed de AMBIENTE para o pagamento online (agendamento/0029, plan T4.3; guard R2-2).
 *
 * O `APP_AGENDAR_URL` tem default `http://localhost:5174` (`env.ts`). Em produção, sem a env, o cliente
 * pagante voltaria do Stripe para localhost. Então: com chave de PRODUÇÃO, a URL precisa ser `https`
 * pública; senão a oferta de pagamento não existe e a api avisa no boot.
 *
 * `chaveDeProducao` e `urlPublicaHttps` moram em `shared/infra/stripe/ambiente.ts` desde a core/0041 (o vínculo da
 * conta de recebimento, no núcleo, usa as mesmas, e o núcleo não importa o módulo). Reexportadas aqui para quem já
 * importava deste arquivo.
 */
export { chaveDeProducao, urlPublicaHttps };

/** O ambiente permite oferecer pagamento online? */
export function ambientePermitePagamento(chave: string | undefined, agendarUrl: string): boolean {
  if (!chave) return false;
  return !chaveDeProducao(chave) || urlPublicaHttps(agendarUrl);
}

/** Aviso de boot (ou `null`). Separado do `console` para ser testável. */
export function avisoAmbientePagamento(chave: string | undefined, agendarUrl: string): string | null {
  if (!chave || ambientePermitePagamento(chave, agendarUrl)) return null;
  return [
    "⚠️  [pagamentos] chave do Stripe de PRODUÇÃO com APP_AGENDAR_URL sem https público",
    `   (${agendarUrl}). O pagamento online na reserva fica DESLIGADO para todos os estabelecimentos`,
    "   até a env apontar para o endereço público do agendar (ver .env.example)."
  ].join("\n");
}

import type Stripe from "stripe";
import { AppError } from "../../errors/AppError";
import { obterStripe } from "./StripeClient";

/**
 * Verifica a assinatura de um webhook do Stripe e devolve o evento (0005, extraído na core/0020).
 *
 * Usado pelos DOIS webhooks: o do Billing (`/webhooks/stripe`) e o do Connect
 * (`/webhooks/stripe-connect`). Cada um passa o SEU segredo: um endpoint de "eventos de contas
 * conectadas" tem segredo próprio, e o segredo de um não valida evento do outro.
 *
 * ⚠️ `segredo` é OBRIGATÓRIO de propósito. O `503` de "segredo não configurado" fica em CADA rota,
 * com o código de cada uma (`COBRANCA_INDISPONIVEL` no Billing, `RECEBIMENTOS_INDISPONIVEL` no
 * Connect). Se este helper aceitasse `undefined`, ou o 503 viraria o 400 genérico do
 * `constructEvent`, ou um código único passaria a valer para os dois — e o Billing mudaria de
 * comportamento sem teste nenhum acusar (achado 7 do `critique.md` da 0020).
 *
 * Todo defeito colapsa no MESMO 400: header ausente, corpo que não é `Buffer` (Content-Type fora de
 * `application/json` ⇒ o `express.raw` não age) e assinatura inválida. Sem isso, o caso do
 * não-`Buffer` cairia no ramo genérico do `errorHandler`, viraria 500 com stack no log e passaria a
 * distinguir "malformado" de "mal-assinado" para um anônimo.
 */
export function verificarEventoStripe(
  corpo: unknown,
  header: string | undefined,
  segredo: string
): Stripe.Event {
  try {
    if (!Buffer.isBuffer(corpo) || !header) {
      throw new Error("corpo cru ou header ausente");
    }
    return obterStripe().webhooks.constructEvent(corpo, header, segredo);
  } catch {
    throw new AppError("Assinatura inválida.", 400, "ASSINATURA_INVALIDA");
  }
}

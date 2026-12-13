import { AppError } from "../../../../shared/errors/AppError";

/**
 * "A reserva já começou" (agendamento/0039) — a mesma definição da 0038 (`descarteNoEnvio.ts`): `agora >=` o menor
 * `inicio` dos itens. Num carrinho, conta o PRIMEIRO atendimento: começou ele, a reserva inteira não cancela mais.
 *
 * ⚠️ Este arquivo importa SÓ o `AppError`: ele entra no grafo da rota de cancelar pelo token, que fica na carve-out e
 * não pode alcançar o Stripe (`cobranca.gate.spec.ts`).
 */

/** Menor `inicio` dos itens; `null` sem itens (não acontece pelo fluxo — `itens` tem `min(1)` no contrato). */
export function primeiroInicio(itens: ReadonlyArray<{ inicio: Date }>): Date | null {
  let menor: Date | null = null;
  for (const item of itens) if (!menor || item.inicio < menor) menor = item.inicio;
  return menor;
}

/** `agora >= primeiroInicio` — o instante exato do início já conta como começado. Sem itens ⇒ `false`. */
export function reservaJaComecou(itens: ReadonlyArray<{ inicio: Date }>, agora: Date): boolean {
  const inicio = primeiroInicio(itens);
  return inicio !== null && agora.getTime() >= inicio.getTime();
}

/** A recusa única dos dois caminhos de cancelar (painel e token). */
export function erroReservaJaComecou(): AppError {
  return new AppError("Esta reserva já começou e não pode mais ser cancelada.", 409, "RESERVA_JA_COMECOU");
}

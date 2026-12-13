import type { HoldStore } from "../../../../shared/infra/contadores/HoldStore";
import { comTrava, type ResultadoTrava } from "../../../../shared/infra/contadores/comTrava";

/**
 * Trava POR PAGAMENTO (agendamento/0029, plan T5.4): serializa iniciar × webhook × situação × job × painel
 * sobre o mesmo pagamento — impede duas finalizações concorrentes (o "confirmada com o dinheiro devolvido" do achado 6
 * da api também é barrado pelo banco: `confirmarPago` e `devolverSessao` são transições exclusivas da sessão).
 *
 * 0033: renovada enquanto o corpo roda (`comTrava`). O corpo chega a ~60 s no job (releitura + reembolso), e um salto
 * de relógio do Redis derrubava a trava fixa de 60 s no meio.
 *
 * ⚠️ NÃO é reentrante: quem já segura a trava chama o NÚCLEO do Finalizar, nunca o `execute` (rodada 2,
 * N2 da api). Redis fora ⇒ `tentarSegurar` rejeita, e quem chama falha fechado.
 */
export async function comTravaDoPagamento<T>(
  holds: HoldStore,
  pagamentoId: string,
  corpo: () => Promise<T>
): Promise<ResultadoTrava<T>> {
  return comTrava(holds, { rotulo: "pagamento", chaves: [`pagamento:${pagamentoId}`] }, corpo);
}

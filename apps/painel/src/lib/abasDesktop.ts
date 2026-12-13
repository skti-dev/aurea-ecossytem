/**
 * Abas do menu de CIMA (desktop/tablet). A barra de baixo do celular usa `abas` direto (`dividirAbasMobile`).
 *
 * "Pagamentos" (0030) é só do dono e só com o acesso liberado (some com o módulo, como as outras do módulo). Desde a
 * agendamento/0054 ela entra no FIM das abas do módulo — logo antes de Recebimentos e Assinatura, a vizinha natural de
 * Recebimentos —, e não mais como 2ª aba: não é essencial ao dia a dia, só serve a quem liga a cobrança online.
 */
export function montarAbasDesktop<A extends { to: string }>({
  abas,
  pagamentos,
  dono,
  moduloLiberado,
  rotasDeConta
}: {
  /** As abas na ordem do módulo, seguidas das de conta. */
  abas: A[];
  pagamentos: A;
  dono: boolean;
  moduloLiberado: boolean;
  /** Rotas das abas de CONTA (Recebimentos, Assinatura): Pagamentos entra antes da primeira delas. */
  rotasDeConta: readonly string[];
}): A[] {
  if (!dono || !moduloLiberado) return abas;
  const i = abas.findIndex((a) => rotasDeConta.includes(a.to));
  const corte = i === -1 ? abas.length : i;
  return [...abas.slice(0, corte), pagamentos, ...abas.slice(corte)];
}

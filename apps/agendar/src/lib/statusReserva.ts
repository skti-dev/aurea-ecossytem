/**
 * Rótulo e cor da pílula de status de uma reserva — UMA fonte para a tela da reserva (token) e
 * para "Minhas reservas" (0024).
 */
export const ROTULO_STATUS: Record<string, string> = {
  hold: "Aguardando confirmação",
  confirmada: "Confirmada",
  cancelada: "Cancelada"
};

export function rotuloStatus(status: string): string {
  return ROTULO_STATUS[status] ?? status;
}

/** Classes da pílula: verde confirmada, cinza cancelada, âmbar aguardando. */
export function classesPilulaStatus(status: string): string {
  const cor =
    status === "confirmada"
      ? "bg-green-100 text-green-800"
      : status === "cancelada"
        ? "bg-gray-200 text-gray-600"
        : "bg-amber-100 text-amber-800";
  return `inline-block rounded-full px-2 py-0.5 text-xs font-medium ${cor}`;
}

/**
 * Marca, no estado da navegação, que a tela da reserva foi aberta por "Minhas reservas" (0024).
 * Com a marca, a tela mostra "← Minhas reservas" e volta pelo histórico (mesma posição, páginas do
 * "Ver mais" já carregadas). Sem ela — o link do e-mail, a pós-confirmação —, nada muda.
 *
 * É estado do router, não da sessão: a tela da reserva vive na carve-out e não lê a sessão (que
 * responderia 402 com a assinatura vencida). O `history.state` sobrevive ao recarregar a página.
 */
export const ORIGEM_MINHAS_RESERVAS = { origem: "minhasReservas" } as const;

/**
 * Marca, no estado da navegação, que a tela da reserva foi aberta LOGO DEPOIS de confirmar (core/0047): só então o
 * check de sucesso é desenhado. A tela limpa a marca depois de animar — recarregar não anima de novo.
 */
export const RECEM_CONFIRMADA = { recemConfirmada: true } as const;

export function veioDaConfirmacao(estado: unknown): boolean {
  return (estado as { recemConfirmada?: unknown } | null)?.recemConfirmada === true;
}

export function veioDeMinhasReservas(estado: unknown): boolean {
  return (estado as { origem?: unknown } | null)?.origem === ORIGEM_MINHAS_RESERVAS.origem;
}

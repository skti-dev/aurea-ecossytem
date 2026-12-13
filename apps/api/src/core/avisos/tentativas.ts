/**
 * Retentativa dos avisos de conta (core/0037, D1). 6 tentativas com espera exponencial a partir de 30 s: 30 s, 1, 2, 4
 * e 8 min — ~15 min do primeiro ao último envio, o bastante para atravessar um soluço do SES. Constantes, não env: env
 * só se a operação pedir.
 */
export const TENTATIVAS_AVISO = 6;
export const ESPERA_INICIAL_AVISO_MS = 30_000;

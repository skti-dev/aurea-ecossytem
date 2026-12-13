/**
 * Balão de ajuda do "?" (agendamento/0031, #149) — a lógica pura do `InfoTooltip`, testada em node
 * (o painel não tem jsdom, #58).
 */

/**
 * O que pode acontecer com o balão. `entrar`/`sair` são só do MOUSE (o componente filtra por
 * `pointerType`): o toque não gera hover.
 */
export type EventoBalao = "entrar" | "sair" | "foco" | "desfoco" | "clique" | "esc" | "fora";

/**
 * `fixo`: aberto por clique/toque — não fecha quando o mouse sai, só com outro clique, Esc, toque
 * fora ou perda de foco. Aberto por hover ou foco, não é fixo.
 */
export interface EstadoBalao {
  aberto: boolean;
  fixo: boolean;
}

export const BALAO_FECHADO: EstadoBalao = { aberto: false, fixo: false };

/**
 * Transição do balão. O ponto delicado é o clique: um toque no celular emite `foco` (Android) e
 * depois `clique` no MESMO gesto. Se o clique alternasse, o foco abriria e o clique fecharia — o
 * balão piscava e sumia (bloqueante da crítica da 0031). Por isso o clique num balão aberto que
 * ainda não é fixo o FIXA; só o clique num balão fixo fecha.
 */
export function proximoEstadoBalao(estado: EstadoBalao, evento: EventoBalao): EstadoBalao {
  switch (evento) {
    case "entrar":
    case "foco":
      return estado.aberto ? estado : { aberto: true, fixo: false };
    case "sair":
      return estado.fixo ? estado : BALAO_FECHADO;
    case "clique":
      return estado.fixo ? BALAO_FECHADO : { aberto: true, fixo: true };
    case "desfoco":
    case "esc":
    case "fora":
      return BALAO_FECHADO;
  }
}

/**
 * Deslocamento horizontal (px, relativo à borda esquerda do "?") que mantém o balão inteiro na
 * tela, com `folga` das duas bordas. O balão nasce alinhado à esquerda do "?" e só anda o
 * necessário; mais largo que a tela (não acontece com a largura `min(14rem, 100vw - 16px)`), ele
 * encosta na folga da esquerda.
 */
export function deslocamentoDoBalao({
  ancoraEsquerda,
  larguraBalao,
  larguraViewport,
  folga
}: {
  ancoraEsquerda: number;
  larguraBalao: number;
  larguraViewport: number;
  folga: number;
}): number {
  const maximo = larguraViewport - folga - larguraBalao;
  const esquerda = Math.max(folga, Math.min(ancoraEsquerda, maximo));
  return esquerda - ancoraEsquerda;
}

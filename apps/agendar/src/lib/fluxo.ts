/**
 * Regras puras da navegação do fluxo de agendamento (core/0047). Ficam aqui, e não nos componentes, porque o agendar
 * não tem teste de componente: o que precisa de prova vira função.
 */

export type PassoFluxo = "servico" | "opcoes" | "profissional" | "horario" | "carrinho" | "dados";

/** Direção de uma troca de passo: +1 avança (entra pela direita), -1 volta (entra pela esquerda). */
export type Direcao = 1 | -1;

/**
 * Em qual dos 4 segmentos do progresso cada passo cai: as opções contam como Serviço (são do mesmo item) e a revisão
 * conta como Seus dados (é a porta de entrada dele).
 */
export function segmentoDoPasso(passo: PassoFluxo): number {
  switch (passo) {
    case "servico":
    case "opcoes":
      return 0;
    case "profissional":
      return 1;
    case "horario":
      return 2;
    case "carrinho":
    case "dados":
      return 3;
  }
}

/** Passos de escolha: neles a barra do carrinho leva à revisão ("Ver"). */
export function ehPassoDeEscolha(passo: PassoFluxo): boolean {
  return passo === "servico" || passo === "opcoes" || passo === "profissional" || passo === "horario";
}

/** Se o sistema pede menos movimento (a troca de passo e a escolha de horário pulam a espera da animação). */
export function prefereMenosMovimento(): boolean {
  try {
    return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
}

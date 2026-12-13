/** O mínimo de que a trava precisa — deixa a função testável sem DOM. */
export interface AlvoTravavel {
  style: { overflow: string };
}

let travas = 0;
let overflowOriginal = "";

/**
 * Trava o scroll do fundo enquanto houver ao menos um diálogo aberto, e devolve a função que
 * libera aquela trava.
 *
 * Por que um CONTADOR e não `overflow` salvo por diálogo: os bottom sheets se sobrepõem — a
 * confirmação de alterações fica montada (300ms de animação) enquanto o sheet seguinte já
 * abriu, e o `useConfirm` empilha por cima dos dois. Se cada um guardasse "o valor de antes",
 * o segundo guardaria `"hidden"` e, ao fechar, RESTAURARIA `hidden` — a página ficava sem
 * barra de rolagem para sempre. Aqui só o primeiro guarda o valor original e só o último
 * devolve. Liberar duas vezes a mesma trava não conta duas vezes.
 */
export function travarScroll(alvo: AlvoTravavel): () => void {
  if (travas === 0) {
    overflowOriginal = alvo.style.overflow;
    alvo.style.overflow = "hidden";
  }
  travas += 1;

  let liberado = false;
  return () => {
    if (liberado) return;
    liberado = true;
    travas -= 1;
    if (travas === 0) alvo.style.overflow = overflowOriginal;
  };
}

/** Só para teste: zera o contador entre cenários. */
export function _resetarTravas(): void {
  travas = 0;
  overflowOriginal = "";
}

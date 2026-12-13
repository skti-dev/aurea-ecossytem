import { useEffect, useState } from "react";

/**
 * O teclado virtual está aberto? (core/0048, a barra de salvar da Personalização). A mesma regra da barra do carrinho do
 * agendar (core/0047): a `visualViewport` fica bem menor que a janela. Medido pelo tamanho, nunca pelo foco — no iOS o
 * botão tocado não recebe foco. Sem `visualViewport` (navegador antigo), `false`.
 */
export function useTecladoAberto(): boolean {
  const [aberto, setAberto] = useState(false);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const medir = () => setAberto(vv.height < window.innerHeight - 120);
    medir();
    vv.addEventListener("resize", medir);
    return () => vv.removeEventListener("resize", medir);
  }, []);
  return aberto;
}

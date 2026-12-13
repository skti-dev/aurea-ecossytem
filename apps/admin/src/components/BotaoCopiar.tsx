import { useEffect, useRef, useState, type RefObject } from "react";
import { Copy } from "lucide-react";
import { CheckDesenhado } from "@aurea/ui";

const DURACAO_CHECK = 1600;

/**
 * Copiar um valor que a tela JÁ mostra (core/0049, C15): o id do estabelecimento, o e-mail do responsável e os ids do
 * Stripe. Nada que a projeção não traga entra na área de transferência.
 *
 * O `writeText` é chamado dentro do clique (o navegador exige o gesto). Deu certo ⇒ o ícone vira um check desenhado
 * por 1,6 s e o leitor de tela ouve "Copiado.". Recusado ou sem API (fora de contexto seguro) ⇒ seleciona o texto do
 * `alvo`, para o Ctrl+C. Sem toast: é um gesto pequeno.
 */
export function BotaoCopiar({
  valor,
  rotulo,
  alvo
}: {
  valor: string;
  /** O que é copiado, para o `aria-label` ("o identificador", "o e-mail"…). */
  rotulo: string;
  alvo: RefObject<HTMLElement>;
}) {
  const [copiou, setCopiou] = useState(false);
  const timer = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    },
    []
  );

  function selecionar() {
    const el = alvo.current;
    const sel = window.getSelection();
    if (!el || !sel) return;
    const faixa = document.createRange();
    faixa.selectNodeContents(el);
    sel.removeAllRanges();
    sel.addRange(faixa);
  }

  function copiar() {
    const api = navigator.clipboard;
    if (!api) {
      selecionar();
      return;
    }
    api.writeText(valor).then(
      () => {
        setCopiou(true);
        if (timer.current !== null) window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => setCopiou(false), DURACAO_CHECK);
      },
      () => selecionar()
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={copiar}
        aria-label={`Copiar ${rotulo}`}
        title={`Copiar ${rotulo}`}
        className="inline-grid h-7 w-7 shrink-0 place-items-center rounded-forma-sm text-gray-400 transition-colors duration-rapida hover:bg-gray-100 hover:text-gray-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primaria-400"
      >
        {copiou ? <CheckDesenhado animar tamanho={16} /> : <Copy aria-hidden="true" className="h-3.5 w-3.5" />}
      </button>
      <span className="sr-only" aria-live="polite">
        {copiou ? "Copiado." : ""}
      </span>
    </>
  );
}

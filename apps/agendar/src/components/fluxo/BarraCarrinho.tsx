import { useEffect, useState } from "react";
import { Button, NumeroRolante } from "@aurea/ui";

/** Teclado aberto no celular: a janela visível encolhe bem mais que a barra de endereço faria. */
function useTecladoAberto(): boolean {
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

/**
 * Barra fixa do carrinho (core/0047): quantidade, duração e total sempre à vista, com a ação do passo ao alcance do
 * polegar. No passo de dados ela vem SEM ação — o confirmar é o único `type="submit"` do formulário (Enter,
 * `noValidate`, `FormData` e o erro junto do botão) — e some com o teclado aberto, medido pela `visualViewport`,
 * nunca pelo foco (no iOS o botão tocado não recebe foco).
 */
export function BarraCarrinho({
  resumo,
  total,
  acao
}: {
  /** "2 serviços · 70 min". */
  resumo: string;
  /** O total já formatado ("R$ 95,00"). */
  total: string;
  acao?: { texto: string; onClick: () => void; desabilitado?: boolean };
}) {
  const teclado = useTecladoAberto();
  if (teclado) return null;
  return (
    <div className="fixed inset-x-0 bottom-0 z-30 border-t border-gray-200/80 bg-white/90 backdrop-blur-md motion-safe:animate-sobe">
      <div className="mx-auto flex max-w-md items-center gap-3 px-5 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3">
        <div className="flex min-w-0 flex-1 flex-col leading-tight">
          <span className="truncate text-xs text-gray-500">{resumo}</span>
          <NumeroRolante valor={total} className="font-titulo text-lg font-bold text-gray-900" />
        </div>
        {acao && (
          <Button
            type="button"
            size="lg"
            className="shrink-0 px-7 transition duration-instante ease-saida motion-safe:active:scale-[0.97]"
            onClick={acao.onClick}
            disabled={acao.desabilitado}
          >
            {acao.texto}
          </Button>
        )}
      </div>
    </div>
  );
}

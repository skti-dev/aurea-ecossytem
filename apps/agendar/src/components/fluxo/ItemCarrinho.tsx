import type { ReactNode } from "react";

/**
 * Um item da revisão (core/0047): só o essencial à vista; tocar abre os detalhes e o Remover, com a altura animada.
 * O aviso de que a escolha mudou (0052) e o Refazer NUNCA ficam no recolhido — são a razão de a pessoa olhar o item.
 */
export function ItemCarrinho({
  titulo,
  quando,
  preco,
  precoCheio,
  detalhes,
  aberto,
  onAlternar,
  onRemover,
  rotuloRemover,
  aviso
}: {
  titulo: string;
  quando: string;
  preco: string;
  precoCheio: string | null;
  /** Linhas rótulo → valor do detalhe. */
  detalhes: Array<[string, string]>;
  aberto: boolean;
  onAlternar: () => void;
  onRemover: () => void;
  rotuloRemover: string;
  /** O aviso de mudança + Refazer (0052), quando o item foi apontado. */
  aviso?: ReactNode;
}) {
  return (
    <li
      className={`rounded-forma-lg border bg-white ${aviso ? "border-amber-300 bg-amber-50" : "border-gray-200"}`}
    >
      <button
        type="button"
        aria-expanded={aberto}
        onClick={onAlternar}
        className="flex min-h-14 w-full items-center gap-3 p-3.5 text-left"
      >
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="font-semibold text-gray-900">{titulo}</span>
          <span className="text-[13px] text-gray-500">{quando}</span>
        </span>
        <span className="flex shrink-0 flex-col items-end tabular-nums">
          <span className="font-semibold text-gray-900">{preco}</span>
          {precoCheio && <s className="text-xs text-gray-400">{precoCheio}</s>}
        </span>
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          className={`h-5 w-5 shrink-0 text-gray-400 transition-transform duration-base ease-saida ${aberto ? "rotate-180" : ""}`}
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M6 9l6 6 6-6" />
        </svg>
      </button>
      {aviso && <div className="px-3.5 pb-3">{aviso}</div>}
      <div
        className={`grid transition-[grid-template-rows] duration-base ease-saida ${aberto ? "grid-rows-[1fr]" : "grid-rows-[0fr]"}`}
      >
        <div className="overflow-hidden" {...(aberto ? {} : { inert: "" })}>
          <div className="mx-3.5 flex flex-col gap-2 border-t border-dashed border-gray-200 pb-3.5 pt-3 text-sm">
            {detalhes.map(([rotulo, valor]) => (
              <div key={rotulo} className="flex justify-between gap-3 text-gray-500">
                <span>{rotulo}</span>
                <span className="text-right font-medium text-gray-800">{valor}</span>
              </div>
            ))}
            <button
              type="button"
              onClick={onRemover}
              aria-label={rotuloRemover}
              className="min-h-11 self-start font-semibold text-red-600"
            >
              Remover
            </button>
          </div>
        </div>
      </div>
    </li>
  );
}

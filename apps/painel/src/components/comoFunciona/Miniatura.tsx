import type { ReactNode } from "react";

/**
 * Moldura das miniaturas do "Como funciona" (core/0053, D2): uma mini-tela desenhada, com dados fictícios e na cor do
 * estabelecimento (`primaria-*`). É ILUSTRAÇÃO, não tela: `aria-hidden`, sem campo focável nem link (C6) — quem lê
 * por leitor de tela fica com a frase do passo, que é texto de verdade.
 */
export function Miniatura({ children, rotulo }: { children: ReactNode; rotulo?: string }) {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none select-none overflow-hidden rounded-xl border border-gray-200 bg-gray-50 p-3"
    >
      {rotulo && (
        <div className="mb-2 flex items-center gap-1.5">
          <span className="h-1.5 w-1.5 rounded-full bg-gray-300" />
          <span className="h-1.5 w-1.5 rounded-full bg-gray-300" />
          <span className="h-1.5 w-1.5 rounded-full bg-gray-300" />
          <span className="ml-1 text-[10px] font-medium uppercase tracking-wide text-gray-400">{rotulo}</span>
        </div>
      )}
      <div className="h-44">{children}</div>
    </div>
  );
}

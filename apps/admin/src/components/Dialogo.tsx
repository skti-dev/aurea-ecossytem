import { useEffect, type ReactNode } from "react";

/**
 * A moldura comum dos diálogos do admin (core/0049, C8): véu que esmaece e painel que entra com esmaecer e escala de
 * 0,97 a 1 (só opacidade com movimento reduzido).
 *
 * ⚠️ Local do admin, de propósito: o `BottomSheet` de `@aurea/ui` é mobile por construção (448 px colados na borda,
 * alça de arrastar, trava de rolagem que desloca a página no desktop), e o `useConfirm` não tem canal de retorno para
 * o motivo digitado. Ver o docstring do `MotivoModal`.
 *
 * - Com `aoFechar`: Escape e o clique no véu fecham, os dois respeitando `fecharDesabilitado` (enquanto grava).
 * - Sem `aoFechar` (a senha gerada): nada fecha por fora. É a confirmação "guardei" que fecha.
 * - Sem saída animada: desmonta na hora, como antes.
 */
export function Dialogo({
  rotulo,
  aoFechar,
  fecharDesabilitado = false,
  largura = "normal",
  children
}: {
  rotulo: string;
  aoFechar?: () => void;
  fecharDesabilitado?: boolean;
  largura?: "normal" | "estreita";
  children: ReactNode;
}) {
  useEffect(() => {
    if (!aoFechar) return;
    const aoTeclar = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !fecharDesabilitado) aoFechar();
    };
    window.addEventListener("keydown", aoTeclar);
    return () => window.removeEventListener("keydown", aoTeclar);
  }, [aoFechar, fecharDesabilitado]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={rotulo}
      className="veu-entra fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/40 p-4"
      onMouseDown={(e) => {
        if (aoFechar && !fecharDesabilitado && e.target === e.currentTarget) aoFechar();
      }}
    >
      <div
        className={`dialogo-entra my-auto w-full rounded-forma-lg bg-white p-6 shadow-xl ${
          largura === "estreita" ? "max-w-md" : "max-w-lg"
        }`}
      >
        {children}
      </div>
    </div>
  );
}

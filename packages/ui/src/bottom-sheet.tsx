import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { travarScroll } from "./scroll-lock.js";

/** Quanto (px) a folha precisa descer para fechar ao soltar (core/0047, validado no laboratório). */
export const LIMITE_ARRASTO = 90;

/**
 * Painel deslizante que sobe pela base da tela (bottom sheet), no estilo de app
 * mobile. É a base comum dos diálogos do ecossistema — guia, confirmação de
 * alterações e as confirmações de ação (useConfirm). Anima a entrada/saída, trava
 * o scroll do fundo e fecha no ESC, no toque fora ou pela alça.
 */
export function BottomSheet({
  aberto,
  onFechar,
  titulo,
  subtitulo,
  children,
  rodape,
  fecharAoTocarFora = true,
  arrastavel = false
}: {
  aberto: boolean;
  onFechar: () => void;
  titulo?: string;
  subtitulo?: string;
  children: ReactNode;
  rodape?: ReactNode;
  fecharAoTocarFora?: boolean;
  /**
   * core/0047: fecha também ao arrastar a alça (ou o cabeçalho) para baixo mais que `LIMITE_ARRASTO`. Desligado
   * (padrão), o componente é exatamente o de antes.
   */
  arrastavel?: boolean;
}) {
  const [montado, setMontado] = useState(aberto);
  const [visivel, setVisivel] = useState(false);
  // Arrasto: `arrasto` só existe DURANTE o gesto; `saindoPorArrasto` leva o painel de onde o dedo soltou até o fim,
  // com transição. Fora disso não há `transform` inline (ele anularia o `translate-y-full` da saída normal).
  const [arrasto, setArrasto] = useState<number | null>(null);
  const [saindoPorArrasto, setSaindoPorArrasto] = useState(false);
  const inicioArrasto = useRef<number | null>(null);

  // Monta antes de animar a entrada; só desmonta depois da animação de saída.
  useEffect(() => {
    if (aberto) {
      setSaindoPorArrasto(false);
      setMontado(true);
      const id = requestAnimationFrame(() => setVisivel(true));
      return () => cancelAnimationFrame(id);
    }
    setVisivel(false);
    const id = window.setTimeout(() => setMontado(false), 300);
    return () => window.clearTimeout(id);
  }, [aberto]);

  // `onFechar` costuma ser uma função inline: guardar numa ref evita remontar a trava de
  // scroll a cada render do pai.
  const onFecharRef = useRef(onFechar);
  onFecharRef.current = onFechar;

  // Enquanto montado: trava o scroll do fundo e fecha no ESC. A trava é COMPARTILHADA entre
  // os sheets (eles se sobrepõem) — ver `travarScroll`.
  useEffect(() => {
    if (!montado) return;
    const aoTeclar = (e: KeyboardEvent) => {
      if (e.key === "Escape") onFecharRef.current();
    };
    document.addEventListener("keydown", aoTeclar);
    const liberar = travarScroll(document.body);
    return () => {
      document.removeEventListener("keydown", aoTeclar);
      liberar();
    };
  }, [montado]);

  if (!montado) return null;

  const gesto = arrastavel
    ? {
        onPointerDown: (e: ReactPointerEvent<HTMLElement>) => {
          inicioArrasto.current = e.clientY;
          e.currentTarget.setPointerCapture?.(e.pointerId);
          setArrasto(0);
        },
        onPointerMove: (e: ReactPointerEvent<HTMLElement>) => {
          if (inicioArrasto.current === null) return;
          setArrasto(Math.max(0, e.clientY - inicioArrasto.current));
        },
        onPointerUp: () => {
          if (inicioArrasto.current === null) return;
          const fechar = (arrasto ?? 0) > LIMITE_ARRASTO;
          inicioArrasto.current = null;
          setArrasto(null);
          if (fechar) {
            setSaindoPorArrasto(true);
            onFechar();
          }
        },
        // O navegador tomou o gesto (rolagem, outro dedo): volta para o lugar.
        onPointerCancel: () => {
          inicioArrasto.current = null;
          setArrasto(null);
        },
        style: { touchAction: "none" as const }
      }
    : {};
  const estiloPainel =
    arrasto !== null
      ? { transform: `translateY(${arrasto}px)`, transition: "none" }
      : saindoPorArrasto
        ? { transform: "translateY(100%)" }
        : undefined;

  return (
    <div className="fixed inset-0 z-50 flex flex-col justify-end">
      <div
        className={`absolute inset-0 bg-black/40 transition-opacity duration-300 ${
          visivel ? "opacity-100" : "opacity-0"
        }`}
        onClick={fecharAoTocarFora ? onFechar : undefined}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={titulo}
        className={`relative mx-auto flex max-h-[90vh] w-full max-w-md flex-col rounded-t-2xl bg-white shadow-xl transition-transform duration-300 ease-out ${
          visivel ? "translate-y-0" : "translate-y-full"
        }`}
        style={estiloPainel}
      >
        {/* Alça de arrastar (indicação visual de bottom sheet; com `arrastavel`, o alvo do gesto). */}
        <div
          className={`flex shrink-0 justify-center pb-1 pt-2.5${arrastavel ? " cursor-grab" : ""}`}
          data-alca-arrasto={arrastavel || undefined}
          {...gesto}
        >
          <span className="h-1 w-9 rounded-full bg-gray-300" />
        </div>

        {(titulo || subtitulo) && (
          <header className="shrink-0 px-4 pb-3 pt-1" {...gesto}>
            {titulo && (
              <h2 className="text-base font-semibold text-gray-800">{titulo}</h2>
            )}
            {subtitulo && (
              <p className="mt-0.5 text-xs text-gray-500">{subtitulo}</p>
            )}
          </header>
        )}

        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">{children}</div>

        {rodape && (
          <footer className="shrink-0 border-t px-4 py-3">{rodape}</footer>
        )}
      </div>
    </div>
  );
}

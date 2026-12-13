import { useEffect, useId, useLayoutEffect, useRef, useState, type PointerEvent } from "react";
import {
  BALAO_FECHADO,
  deslocamentoDoBalao,
  proximoEstadoBalao,
  type EventoBalao
} from "../lib/balao";

/** Distância mínima entre o balão e as bordas da tela (px). */
const FOLGA = 8;

/**
 * Ícone "?" com dica curta. Usado para explicar campos técnicos da configuração em linguagem
 * simples, sem poluir o rótulo.
 *
 * 0031 (#149): o balão cabe na tela do celular (desloca na horizontal, medido ao abrir) e abre no
 * toque — tocar abre, tocar de novo fecha; Esc, toque fora ou perda de foco também fecham. No
 * desktop o hover do mouse abre; clicar fixa. As transições moram em `lib/balao.ts`.
 */
export function InfoTooltip({ texto }: { texto: string }) {
  const id = useId();
  const wrapper = useRef<HTMLSpanElement>(null);
  const balao = useRef<HTMLSpanElement>(null);
  const [estado, setEstado] = useState(BALAO_FECHADO);
  const [esquerda, setEsquerda] = useState(0);
  const disparar = (evento: EventoBalao) => setEstado((s) => proximoEstadoBalao(s, evento));
  // O toque não é hover: filtra, para os eventos emulados não brigarem com o clique do toque.
  const doMouse = (evento: EventoBalao) => (e: PointerEvent) => {
    if (e.pointerType === "mouse") disparar(evento);
  };

  // Medido antes da pintura, só ao abrir (R8 da spec: rolar com ele aberto não reposiciona).
  useLayoutEffect(() => {
    if (!estado.aberto || !wrapper.current || !balao.current) return;
    setEsquerda(
      deslocamentoDoBalao({
        ancoraEsquerda: wrapper.current.getBoundingClientRect().left,
        larguraBalao: balao.current.offsetWidth,
        larguraViewport: document.documentElement.clientWidth,
        folga: FOLGA
      })
    );
  }, [estado.aberto]);

  // Esc e toque fora, só enquanto aberto. "Fora" é fora do wrapper: tocar no próprio "?" de novo
  // NÃO é fora — senão o segundo toque fecharia e o clique logo depois reabriria.
  useEffect(() => {
    if (!estado.aberto) return;
    const aoTeclar = (e: KeyboardEvent) => {
      if (e.key === "Escape") disparar("esc");
    };
    const aoTocar = (e: globalThis.PointerEvent) => {
      if (!wrapper.current?.contains(e.target as Node)) disparar("fora");
    };
    document.addEventListener("keydown", aoTeclar);
    document.addEventListener("pointerdown", aoTocar);
    return () => {
      document.removeEventListener("keydown", aoTeclar);
      document.removeEventListener("pointerdown", aoTocar);
    };
  }, [estado.aberto]);

  return (
    <span
      ref={wrapper}
      className="relative inline-flex align-middle"
      onPointerEnter={doMouse("entrar")}
      onPointerLeave={doMouse("sair")}
    >
      <button
        type="button"
        aria-label="Ajuda sobre este campo"
        aria-describedby={id}
        aria-expanded={estado.aberto}
        onFocus={() => disparar("foco")}
        onBlur={() => disparar("desfoco")}
        onClick={() => disparar("clique")}
        className="flex h-4 w-4 items-center justify-center rounded-full border border-gray-300 text-[10px] font-bold text-gray-500 hover:border-primaria-400 hover:text-primaria-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-primaria-400"
      >
        ?
      </button>
      <span
        ref={balao}
        id={id}
        role="tooltip"
        style={{ left: esquerda, width: `min(14rem, calc(100vw - ${2 * FOLGA}px))` }}
        className={`pointer-events-none absolute bottom-full z-20 mb-1 rounded-md bg-gray-800 px-2.5 py-1.5 text-xs leading-snug text-white shadow-lg transition-opacity ${
          estado.aberto ? "visible opacity-100" : "invisible opacity-0"
        }`}
      >
        {texto}
      </span>
    </span>
  );
}

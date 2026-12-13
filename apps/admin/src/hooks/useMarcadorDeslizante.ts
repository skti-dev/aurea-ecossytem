import { useCallback, useLayoutEffect, useState, type CSSProperties, type RefObject } from "react";

export interface Marcador {
  x: number;
  y: number;
  largura: number;
  altura: number;
  visivel: boolean;
  /** `false` até a primeira medida: o marcador nasce no lugar, sem "voar" do canto (core/0049). */
  animar: boolean;
}

const INICIAL: Marcador = { x: 0, y: 0, largura: 0, altura: 0, visivel: false, animar: false };

/**
 * Um marcador que desliza até o item ativo de um grupo (core/0049): a pílula da navegação, o fundo do filtro de status
 * e o traço das abas.
 *
 * ⚠️ O contêiner TEM de ser `relative` e o marcador, filho direto dele: a medida é `offsetLeft/Top`, relativa ao
 * `offsetParent`. Num `nav` que rola de lado, o contêiner é o próprio `nav`, e o marcador acompanha a rolagem.
 *
 * Remede quando `deps` mudam, quando o contêiner muda de tamanho (`ResizeObserver`, se existir) e quando as fontes
 * terminam de carregar (a largura do texto muda). Sem ativo, ou com o grupo escondido (`display:none` mede zero), o
 * marcador some onde está.
 */
export function useMarcadorDeslizante(
  container: RefObject<HTMLElement>,
  seletorAtivo: string,
  deps: readonly unknown[]
): Marcador {
  const [marcador, setMarcador] = useState<Marcador>(INICIAL);

  const medir = useCallback(() => {
    const raiz = container.current;
    const ativo = raiz?.querySelector<HTMLElement>(seletorAtivo) ?? null;
    if (!raiz || !ativo || ativo.offsetWidth === 0) {
      setMarcador((m) => (m.visivel ? { ...m, visivel: false } : m));
      return;
    }
    setMarcador((m) => ({
      x: ativo.offsetLeft,
      y: ativo.offsetTop,
      largura: ativo.offsetWidth,
      altura: ativo.offsetHeight,
      visivel: true,
      // Só anima depois de já ter estado visível uma vez.
      animar: m.visivel
    }));
  }, [container, seletorAtivo]);

  useLayoutEffect(medir, [medir, ...deps]);

  useLayoutEffect(() => {
    const raiz = container.current;
    if (!raiz) return;
    const obs = typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => medir()) : null;
    obs?.observe(raiz);
    let vivo = true;
    document.fonts?.ready.then(() => {
      if (vivo) medir();
    });
    return () => {
      vivo = false;
      obs?.disconnect();
    };
    // As `deps` entram aqui também: o contêiner pode só montar depois (o detalhe nasce com o esqueleto).
  }, [container, medir, ...deps]);

  return marcador;
}

/** O estilo inline do marcador, a partir da medida. As classes de transição ficam em quem desenha. */
export function estiloDoMarcador(m: Marcador): CSSProperties {
  return {
    width: m.largura,
    height: m.altura,
    transform: `translate(${m.x}px, ${m.y}px)`,
    opacity: m.visivel ? 1 : 0,
    transitionProperty: m.animar ? "transform, width, height, opacity" : "opacity"
  };
}

import { useEffect, useState } from "react";
import { agoraNoFuso } from "@aurea/contracts";

export type Agora = { dia: string; minutos: number };

/**
 * O "agora" no fuso do estabelecimento, atualizado a cada minuto (core/0048, a linha do agora da agenda). Sem fuso
 * (config carregando) ou fuso inválido ⇒ `null` — a tela não desenha nada. Acorda na virada do minuto (não a cada 60 s
 * a partir de quando montou) e também quando a aba volta a ficar visível (o relógio andou enquanto ela dormia).
 */
export function useAgora(timezone: string | undefined): Agora | null {
  const [agora, setAgora] = useState<Agora | null>(() => agoraNoFuso(timezone));

  useEffect(() => {
    const atualizar = () => setAgora(agoraNoFuso(timezone));
    atualizar();
    let intervalo: ReturnType<typeof setInterval> | undefined;
    const ateOMinuto = 60_000 - (Date.now() % 60_000);
    const primeiro = setTimeout(() => {
      atualizar();
      intervalo = setInterval(atualizar, 60_000);
    }, ateOMinuto);
    const aoVoltar = () => {
      if (document.visibilityState === "visible") atualizar();
    };
    document.addEventListener("visibilitychange", aoVoltar);
    return () => {
      clearTimeout(primeiro);
      if (intervalo) clearInterval(intervalo);
      document.removeEventListener("visibilitychange", aoVoltar);
    };
  }, [timezone]);

  return agora;
}

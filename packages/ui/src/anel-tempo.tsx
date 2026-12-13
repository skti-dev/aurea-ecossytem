import { useEffect, useState, type ReactNode } from "react";
import { cn } from "./cn.js";

/**
 * Quanto falta (ms) até `expiraEm`, limitado a `[0, totalMs]`; `null` se `expiraEm` não for uma data. `expiraEm` é
 * `unknown` de propósito: vem da rede sem validação, e o relógio do aparelho pode estar adiantado ou atrasado — o
 * limite impede um anel com "47:12" de um prazo de 5 minutos.
 */
export function restanteAte(expiraEm: unknown, agoraMs: number, totalMs: number): number | null {
  if (typeof expiraEm !== "string" || expiraEm.trim() === "") return null;
  const fim = Date.parse(expiraEm);
  if (!Number.isFinite(fim)) return null;
  return Math.max(0, Math.min(totalMs, fim - agoraMs));
}

/** `m:ss` de uma duração em ms (arredonda para cima: "0:01" até o último instante). */
export function formatarMinSeg(ms: number): string {
  const s = Math.ceil(Math.max(0, ms) / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

const R = 15;
const CIRCUNFERENCIA = 2 * Math.PI * R;

/**
 * Anel de tempo restante (core/0047): o prazo do horário reservado. Só INFORMA — quem decide se expirou é o servidor.
 * `role="timer"` sem anúncio a cada segundo (`aria-live="off"`). `expiraEm` inválido ⇒ não renderiza nada.
 */
export function AnelTempo({
  expiraEm,
  totalMs,
  texto,
  textoEsgotado,
  className
}: {
  expiraEm: unknown;
  totalMs: number;
  /** O que dizer com o tempo formatado (ex.: `(t) => <>Seus horários estão guardados por <b>{t}</b></>`). */
  texto: (tempo: string) => ReactNode;
  textoEsgotado: ReactNode;
  className?: string;
}) {
  const [agora, setAgora] = useState(() => Date.now());
  const restante = restanteAte(expiraEm, agora, totalMs);
  const ativo = restante !== null && restante > 0;

  useEffect(() => {
    if (!ativo) return;
    const id = window.setInterval(() => setAgora(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [ativo]);

  if (restante === null) return null;
  const fracao = totalMs > 0 ? restante / totalMs : 0;
  return (
    <div
      role="timer"
      aria-live="off"
      className={cn("flex items-center gap-3 rounded-forma-md bg-primaria-50 px-3.5 py-3 text-sm text-gray-800", className)}
    >
      <svg aria-hidden="true" width="32" height="32" viewBox="0 0 36 36" className="shrink-0 -rotate-90">
        <circle cx="18" cy="18" r={R} fill="none" strokeWidth="4" className="stroke-primaria-100" />
        <circle
          cx="18"
          cy="18"
          r={R}
          fill="none"
          strokeWidth="4"
          strokeLinecap="round"
          strokeDasharray={CIRCUNFERENCIA}
          strokeDashoffset={CIRCUNFERENCIA * (1 - fracao)}
          className="stroke-primaria-500 transition-[stroke-dashoffset] duration-1000 ease-linear motion-reduce:transition-none"
        />
      </svg>
      <span>{restante > 0 ? texto(formatarMinSeg(restante)) : textoEsgotado}</span>
    </div>
  );
}

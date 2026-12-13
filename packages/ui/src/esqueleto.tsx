import { cn } from "./cn.js";

/**
 * Esqueleto de carregamento (core/0047): a FORMA do conteúdo aparece na hora, no lugar de "Carregando…". Os blocos
 * são decorativos (`aria-hidden`); o leitor de tela ouve o rótulo do `role="status"`. O brilho só corre com
 * movimento liberado (`motion-safe`): no reduzido, os blocos ficam parados.
 */
export function Esqueleto({
  linhas = 3,
  altura = 64,
  colunas,
  rotulo = "Carregando…",
  className
}: {
  /** Quantos blocos. */
  linhas?: number;
  /** Altura de cada bloco, em px. */
  altura?: number;
  /** Com colunas, vira grade (ex.: horários); sem, lista. */
  colunas?: 3 | 4;
  rotulo?: string;
  className?: string;
}) {
  return (
    // `animate-aparece`: só opacidade, com atraso de 150 ms — vale também no movimento reduzido (não desloca nada).
    <div role="status" aria-busy="true" className={cn("animate-aparece", className)}>
      <span className="sr-only">{rotulo}</span>
      <div
        aria-hidden="true"
        className={cn(
          "gap-2",
          colunas ? (colunas === 4 ? "grid grid-cols-4" : "grid grid-cols-3") : "flex flex-col"
        )}
      >
        {Array.from({ length: linhas }, (_, i) => (
          <div
            key={i}
            data-bloco-esqueleto=""
            className={cn(
              "relative overflow-hidden bg-gray-100",
              colunas ? "rounded-forma-sm" : "rounded-forma-lg"
            )}
            style={{ height: altura }}
          >
            <span className="absolute inset-0 -translate-x-full bg-gradient-to-r from-transparent via-white/70 to-transparent motion-safe:animate-brilho" />
          </div>
        ))}
      </div>
    </div>
  );
}

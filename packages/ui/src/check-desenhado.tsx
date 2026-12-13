import { cn } from "./cn.js";

/**
 * Check de sucesso (core/0047): com `animar`, o círculo é desenhado, depois o traço, com uma mola leve na escala. Sem
 * `animar` (ou com movimento reduzido), aparece já pronto. Decorativo: quem diz "confirmado" é o texto ao lado.
 */
export function CheckDesenhado({
  animar = false,
  tamanho = 72,
  className
}: {
  animar?: boolean;
  tamanho?: number;
  className?: string;
}) {
  return (
    <svg
      aria-hidden="true"
      width={tamanho}
      height={tamanho}
      viewBox="0 0 60 60"
      data-animando={animar || undefined}
      className={cn(animar && "motion-safe:animate-brota", className)}
    >
      <circle
        cx="30"
        cy="30"
        r="27"
        strokeWidth="3"
        strokeDasharray="170"
        className={cn(
          "fill-primaria-50 stroke-primaria-500",
          animar && "motion-safe:animate-traca motion-safe:[stroke-dashoffset:170]"
        )}
      />
      <path
        d="M18 31l8 8 16-17"
        fill="none"
        strokeWidth="4"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeDasharray="44"
        // O traço começa quando o círculo termina. Inline, para vencer o `animation` abreviado da classe.
        style={animar ? { animationDelay: "360ms", animationDuration: "320ms" } : undefined}
        className={cn("stroke-primaria-600", animar && "motion-safe:animate-traca motion-safe:[stroke-dashoffset:44]")}
      />
    </svg>
  );
}

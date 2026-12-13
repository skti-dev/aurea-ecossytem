import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

/**
 * O `twMerge` só conhece os nomes padrão do Tailwind. Os tokens do preset da core/0047 (`rounded-forma-*`,
 * `duration-rapida`, `ease-saida`, `animate-pulso`…) precisam entrar nos grupos certos: senão
 * `cn("rounded-forma-botao", "rounded-full")` mantém as DUAS classes e o token ganha em silêncio (ele é emitido depois
 * no CSS), anulando o override de quem chama.
 */
const twMerge = extendTailwindMerge({
  extend: {
    classGroups: {
      rounded: [{ rounded: ["forma-sm", "forma-md", "forma-lg", "forma-botao"] }],
      duration: [{ duration: ["instante", "rapida", "base", "lenta", "rola"] }],
      ease: [{ ease: ["saida", "entrada", "mola"] }],
      animate: [
        {
          animate: [
            "entra-frente",
            "entra-tras",
            "sai-frente",
            "sai-tras",
            "sobe",
            "pulso",
            "treme",
            "brilho",
            "traca",
            "brota",
            "progresso-lento",
            "aparece"
          ]
        }
      ],
      "font-family": [{ font: ["titulo"] }]
    }
  }
});

/** Combina classes condicionais e resolve conflitos do Tailwind (inclusive os tokens do preset). */
export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

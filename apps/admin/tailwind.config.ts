import type { Config } from "tailwindcss";
import preset from "@aurea/config/tailwind/preset";

export default {
  presets: [preset],
  content: [
    "./index.html",
    "./src/**/*.{ts,tsx}",
    // ⚠️ OBRIGATÓRIO, e é fácil de esquecer: `@aurea/ui` é publicado só como JS (tsup, sem
    // CSS). Sem esta glob o Tailwind não vê `bg-primaria-500`, `ring-primaria-400` etc., e
    // NENHUMA classe do `Button` é gerada — o botão renderiza sem estilo nenhum.
    // O sintoma parece o CR4 (a rampa de cor) sem ser: é o `content` que está incompleto.
    "../../packages/ui/src/**/*.{ts,tsx}"
  ],
  // core/0049: o admin passa a carregar a Inter, como o painel na 0048. "Inter Variable" é o nome que o
  // @fontsource-variable registra; o `titulo` (Inter Tight) vem do preset.
  theme: {
    extend: {
      fontFamily: {
        sans: ["Inter Variable", "Inter", "system-ui", "sans-serif"]
      }
    }
  },
  plugins: []
} satisfies Config;

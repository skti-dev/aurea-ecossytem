import type { Config } from "tailwindcss";
import preset from "@aurea/config/tailwind/preset";

export default {
  presets: [preset],
  content: [
    "./index.html",
    "./src/**/*.{ts,tsx}",
    "../../packages/ui/src/**/*.{ts,tsx}"
  ],
  // core/0048: o painel passa a carregar a Inter (D1 da 0047, rodada do painel). A `sans` do preset fica intocada
  // (o admin passou a carregar a mesma fonte na core/0049, no próprio tailwind.config); "Inter Variable" é o nome que o @fontsource-variable registra.
  theme: {
    extend: {
      fontFamily: {
        sans: ["Inter Variable", "Inter", "system-ui", "sans-serif"]
      }
    }
  },
  plugins: []
} satisfies Config;

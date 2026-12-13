import type { Config } from "tailwindcss";
import preset from "@aurea/config/tailwind/preset";

export default {
  presets: [preset],
  content: [
    "./index.html",
    "./src/**/*.{ts,tsx}",
    "../../packages/ui/src/**/*.{ts,tsx}"
  ],
  // core/0047: só o agendar carrega a Inter nesta rodada (D1) — a `sans` do preset fica intocada para o painel e o
  // admin não mudarem. "Inter Variable" é o nome que o @fontsource-variable registra.
  theme: {
    extend: {
      fontFamily: {
        sans: ["Inter Variable", "Inter", "system-ui", "sans-serif"]
      }
    }
  },
  plugins: []
} satisfies Config;

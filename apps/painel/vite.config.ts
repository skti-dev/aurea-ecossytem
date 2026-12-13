import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  // Pacotes do workspace ficam fora do pre-bundle (optimizeDeps): o Vite lê o `dist`
  // direto, evitando o cache travar uma versão antiga a cada rebuild dos contracts/ui.
  optimizeDeps: {
    exclude: ["@aurea/contracts", "@aurea/ui"]
  },
  server: {
    port: 5173,
    // Trava a porta: se estiver ocupada, falha em vez de pular (o tunnel mapeia 5173).
    strictPort: true,
    // Libera o acesso pelo hostname do Cloudflare Tunnel (Vite bloqueia hosts externos).
    allowedHosts: ["seabratech-painel.exemplo.dev"]
  }
});

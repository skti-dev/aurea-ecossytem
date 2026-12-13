import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5174,
    // Trava a porta: se estiver ocupada, falha em vez de pular (o tunnel mapeia 5174).
    strictPort: true,
    // Libera o acesso pelo hostname do Cloudflare Tunnel (Vite bloqueia hosts externos).
    allowedHosts: ["seabratech-agendar.exemplo.dev"]
  }
});

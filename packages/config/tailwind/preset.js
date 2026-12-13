/**
 * Preset Tailwind compartilhado do Aurea. Apps importam via
 * `presets: [require("@aurea/config/tailwind/preset")]`.
 * Paleta de marca: índigo/roxo (escala `aurea`).
 */
/** @type {Partial<import('tailwindcss').Config>} */
export default {
  theme: {
    extend: {
      colors: {
        aurea: {
          50: "#eef2ff",
          100: "#e0e7ff",
          400: "#818cf8",
          500: "#6366f1",
          600: "#4f46e5",
          900: "#312e81"
        },
        // Cor principal TEMÁVEL por tenant (white-label, feature 0008). Cada shade é uma
        // CSS var com FALLBACK = o valor aurea exato: sem setar nada (painel), fica
        // idêntico ao aurea. A tela pública (`agendar`) seta `--cor-primaria-*` no root
        // (derivadas de uma cor-base via `derivarRampa` de @aurea/ui) para tematizar.
        //
        // core/0047: rampa completa 50–950. Os 5 tons de antes mantêm o fallback EXATO; os 6 novos caem no índigo do
        // Tailwind. `varsDaRampa` (@aurea/ui) preenche os 11.
        primaria: {
          50: "var(--cor-primaria-50, #eef2ff)",
          100: "var(--cor-primaria-100, #e0e7ff)",
          200: "var(--cor-primaria-200, #c7d2fe)",
          300: "var(--cor-primaria-300, #a5b4fc)",
          400: "var(--cor-primaria-400, #818cf8)",
          500: "var(--cor-primaria-500, #6366f1)",
          600: "var(--cor-primaria-600, #4f46e5)",
          700: "var(--cor-primaria-700, #4338ca)",
          800: "var(--cor-primaria-800, #3730a3)",
          900: "var(--cor-primaria-900, #312e81)",
          950: "var(--cor-primaria-950, #1e1b4b)"
        }
      },
      // Cor do TEXTO desenhado por cima da cor do tenant (0003). A cor principal pode ser
      // qualquer hex — inclusive um amarelo claro, onde o branco fica ilegível. Quem seta a
      // rampa (`varsDaRampa` de @aurea/ui) seta estas duas vars junto, escolhidas por
      // contraste WCAG. FALLBACK branco: sem var setada (padrão aurea), `text-sobre-primaria`
      // é pixel a pixel `text-white`. São DUAS porque o hover (600) pode pedir a cor oposta
      // do repouso (500) — num amarelo, os dois shades querem texto escuro; num índigo, claro.
      //
      // ATENÇÃO: o modificador de opacidade do Tailwind NÃO funciona sobre estes tokens
      // (a var guarda um hex fechado, não canais R G B) — `text-sobre-primaria/80` não gera
      // regra CSS nenhuma, em silêncio. Para texto esmaecido, use `opacity-*`.
      textColor: {
        "sobre-primaria": "var(--cor-texto-primaria-500, #ffffff)",
        "sobre-primaria-600": "var(--cor-texto-primaria-600, #ffffff)"
      },
      fontFamily: {
        sans: ["Inter", "system-ui", "sans-serif"],
        // core/0047: títulos e valores. Quem carrega a fonte é o app (o agendar, nesta rodada); sem ela, cai na sans.
        titulo: ["Inter Tight Variable", "Inter Variable", "Inter", "system-ui", "sans-serif"]
      },
      // FORMA do estabelecimento (core/0047): cantos por CSS var. Quem seta é `varsDaForma` (@aurea/ui), por um mapa
      // fixo. O fallback do botão é EXATAMENTE o `rounded-md` de antes — painel e admin, que não setam nada, ficam
      // pixel a pixel iguais.
      borderRadius: {
        "forma-sm": "var(--raio-sm, 0.5rem)",
        "forma-md": "var(--raio-md, 0.75rem)",
        "forma-lg": "var(--raio-lg, 1rem)",
        "forma-botao": "var(--raio-botao, 0.375rem)"
      },
      // MOVIMENTO (core/0047): durações e curvas validadas no laboratório da spec.
      transitionDuration: {
        instante: "100ms",
        rapida: "160ms",
        base: "240ms",
        lenta: "360ms",
        rola: "420ms"
      },
      transitionTimingFunction: {
        saida: "cubic-bezier(0.22, 1, 0.36, 1)",
        entrada: "cubic-bezier(0.55, 0, 1, 0.45)",
        mola: "cubic-bezier(0.34, 1.56, 0.64, 1)"
      },
      // ⚠️ Toda animação de ENTRADA termina em `transform: none` e usa `backwards` (nunca `forwards`/`both`): um
      // `transform` que sobra no fim vira bloco de contenção dos filhos `fixed` (o seletor de país em tela cheia,
      // `combobox.tsx`). O deslocamento vem de var para o movimento reduzido zerar (`--deslocamento: 0px`).
      keyframes: {
        "entra-frente": {
          from: { opacity: "0", transform: "translateX(var(--deslocamento, 24px))" },
          to: { opacity: "1", transform: "none" }
        },
        "entra-tras": {
          from: { opacity: "0", transform: "translateX(calc(var(--deslocamento, 24px) * -1))" },
          to: { opacity: "1", transform: "none" }
        },
        "sai-frente": {
          from: { opacity: "1" },
          to: { opacity: "0", transform: "translateX(calc(var(--deslocamento, 24px) * -1))" }
        },
        "sai-tras": {
          from: { opacity: "1" },
          to: { opacity: "0", transform: "translateX(var(--deslocamento, 24px))" }
        },
        sobe: {
          from: { opacity: "0", transform: "translateY(var(--deslocamento-y, 8px))" },
          to: { opacity: "1", transform: "none" }
        },
        pulso: { from: { transform: "scale(0.9)" }, to: { transform: "none" } },
        treme: {
          "20%": { transform: "translateX(-5px)" },
          "40%": { transform: "translateX(5px)" },
          "60%": { transform: "translateX(-3px)" },
          "80%": { transform: "translateX(2px)" },
          "100%": { transform: "none" }
        },
        brilho: { from: { transform: "translateX(-100%)" }, to: { transform: "translateX(100%)" } },
        traca: { to: { strokeDashoffset: "0" } },
        brota: { from: { opacity: "0", transform: "scale(0.6)" }, to: { opacity: "1", transform: "none" } },
        "progresso-lento": { from: { width: "0%" }, to: { width: "72%" } },
        aparece: { from: { opacity: "0" }, to: { opacity: "1" } }
      },
      animation: {
        "entra-frente": "entra-frente 240ms cubic-bezier(0.22, 1, 0.36, 1) backwards",
        "entra-tras": "entra-tras 240ms cubic-bezier(0.22, 1, 0.36, 1) backwards",
        // A saída some de vez (a tela velha é desmontada no fim): segurar o último quadro aqui é inofensivo.
        "sai-frente": "sai-frente 140ms cubic-bezier(0.55, 0, 1, 0.45) forwards",
        "sai-tras": "sai-tras 140ms cubic-bezier(0.55, 0, 1, 0.45) forwards",
        sobe: "sobe 300ms cubic-bezier(0.22, 1, 0.36, 1) backwards",
        pulso: "pulso 240ms cubic-bezier(0.34, 1.56, 0.64, 1)",
        treme: "treme 320ms cubic-bezier(0.22, 1, 0.36, 1)",
        brilho: "brilho 1200ms ease-in-out infinite",
        traca: "traca 500ms cubic-bezier(0.22, 1, 0.36, 1) forwards",
        brota: "brota 520ms cubic-bezier(0.34, 1.56, 0.64, 1) backwards",
        "progresso-lento": "progresso-lento 1100ms cubic-bezier(0.1, 0.7, 0.3, 1) forwards",
        // O esqueleto só aparece se a espera passar de 150 ms: resposta rápida não pisca um esqueleto na tela.
        aparece: "aparece 200ms ease-out 150ms backwards"
      }
    }
  },
  plugins: []
};

import { defineConfig } from "vitest/config";

/**
 * ⚠️ **Por que ESTE pacote pode ter `vitest.config.ts`.**
 *
 * A regra da casa é "o vitest herda o `vite.config.ts`, não crie config separada" — e ela vale
 * para os apps web, que têm um `vite.config.ts` para herdar. A exceção declarada é o `apps/api`,
 * que **não tem** vite. `packages/ui` está na mesma situação: é um pacote **tsup**, sem vite.
 * Criar o arquivo aqui é seguir a regra, não quebrá-la. (spec core/0012, plan §P12)
 *
 * ## O ambiente é `node`, e o jsdom entra POR ARQUIVO
 *
 * 🔴 De propósito. As três suítes antigas (`cor`, `scroll-lock`, `whatsapp`) são de lógica pura e
 * **não devem** passar a pagar DOM — o `scroll-lock.spec.ts` chega a fingir o DOM com um objeto
 * literal (`{ style: { overflow: "" } }`), e ligar jsdom global apagaria o sentido daquele desenho.
 * Quem precisa de DOM declara no topo do próprio arquivo:
 *
 *     // @vitest-environment jsdom
 *
 * É o caso de `combobox.spec.tsx`. O `combobox.gate.spec.ts` NÃO precisa: ele lê código-fonte.
 */
export default defineConfig({
  test: {
    environment: "node"
  },
  // O tsconfig usa `jsx: "react-jsx"` (runtime automático); o esbuild do vitest precisa saber
  // disso para transformar os `.tsx` das suítes sem um `import React` explícito.
  esbuild: {
    jsx: "automatic"
  }
});

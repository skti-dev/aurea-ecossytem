# CLAUDE.md — apps/painel (web do assinante)

Superfície **privada** do Aurea: o assinante logado configura e gerencia seus módulos.
Mobile-first. Antes de codar, leia a spec da feature.

## Stack

Vite + React 18 + TypeScript + Tailwind + shadcn (via `@aurea/ui`) + TanStack Query +
react-hook-form + zod. HTTP via `src/lib/api.ts` (axios).

## Padrões

- Tipos/schemas de request/response vêm de **`@aurea/contracts`** — não redeclare.
- Dados do servidor via **TanStack Query** (`hooks/use<Dominio>.ts`); chamadas em
  `lib/api/<dominio>.ts`.
- Componentes de UI reutilizáveis vêm de **`@aurea/ui`**; específicos ficam em
  `src/components`.
- Toda tela opera **no contexto do tenant logado** — o backend isola por `req.user`,
  mas nunca exponha dados de outro tenant na UI.
- PT-BR em UI, textos e comentários.

## Comandos

```bash
pnpm --filter @aurea/painel dev        # http://localhost:5173
pnpm --filter @aurea/painel build
pnpm --filter @aurea/painel typecheck
pnpm --filter @aurea/painel test     # vitest, herdando o vite.config.ts (sem vitest.config.ts)
```

# Crítica — [0053] Vitrine do Premium e Recebimentos repaginada

- Data: 2026-11-18
- Veredito: **GO com ajustes** (confiança alta) — ajustes já aplicados em spec/plan/tasks
- invariantes-guard: **GO** nas três (só painel; nenhuma consulta, rota ou portão novo; o ícone usa a mesma função
  pura `recursoLiberado` da api)

## Achados (leitor adversarial do painel)

| # | Achado | Tipo | Ajuste |
|---|---|---|---|
| 1 | `Button` do `@aurea/ui` sem `type` padrão (`button.tsx:36-40`) e `BottomSheet` sem portal (`bottom-sheet.tsx:116`): dentro do `<form>` da ConfigPage (0054) os botões do convite e do demo enviariam o form | ❌ | `type="button"` em todo botão, travado por teste |
| 2 | `BottomSheet` não tem X (`bottom-sheet.tsx:64-75,117-139`); AC4 pedia "fecha no X" | ❌ | AC4: "Fechar" no 1º passo + fundo + Esc; `@aurea/ui` segue fora |
| 3 | O traço das abas de cima mede `offsetWidth/offsetLeft` (`AppLayout.tsx:159-160`) com chave só das rotas (`:147`); o ícone assíncrono o desalinharia | ⚠️ | chave inclui as rotas com ícone (obrigatório) |
| 4 | `ConteudoItemBarra` é coluna ícone/rótulo truncado (`:338-344`); sem espaço ao lado do rótulo | ⚠️ | AC1: só abas de cima e "Mais"; fixa futura usa ponto sobre o ícone |
| 5 | `lib/recebimentos.ts` não tem rótulo de tom; `neutro` cobre estados diferentes | ⚠️ | sem selo de texto; ícone e cor |
| 6 | Plano esquecia `rotuloOrigem` e `notaPapel` (`RecebimentosPage.tsx:164-165`) | ⚠️ | incluídos no card |
| 7 | Specs do painel não usam `QueryClientProvider`; SSR não avança passo | ⚠️ | `temDemo` puro, `passoInicial`, `PassoDemo` à parte |
| 8 | `ProgressoPassos` usa `key={p}` | ⚠️ | títulos únicos, com teste |

## Confirmado

- `useAssinatura` já é chamado no `AppLayout` via `useModuloLiberado` (`ExigeAssinatura.tsx:39-45`), query deduplicada.
- `CabecalhoPagina` não duplica nada (só a Agenda tem `h1 font-titulo`, `AgendaPage.tsx:311`).
- `visual.gate.spec.ts` só barra escala `primaria-*` inexistente (rampa 50–950 completa) e `textarea` sem
  `resize-none`.
- Ícones do lucide citados existem na versão instalada.
- Nenhum snapshot da `RecebimentosPage`.

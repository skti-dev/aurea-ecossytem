# Tarefas — [0003] Contraste da cor do tenant na web (e cor como fonte única)

> Primeira tarefa: criar a branch `feat/0003-contraste-cor-tenant-web` **a partir de
> `staging`** (não há `sprint-NN` viva; decisão do gate).
>
> Sem tarefas de `api` — nenhum arquivo de `apps/api` é tocado nesta spec.

## contracts (@aurea/contracts)

- [x] **CT-1** — Criar `src/core/cor.ts` movendo de `src/modules/agendamento/index.ts`
  (linhas ~405-465) o bloco de cor: `CorHex`, `COR_PRIMARIA_PADRAO`, `COR_TEXTO_CLARO`,
  `COR_TEXTO_ESCURO`, `luminanciaRelativa`, `razaoContraste`, `corTextoSobre`. Reexportar
  em `src/core/index.ts`. — **Aceite:** `pnpm --filter @aurea/contracts build` e
  `typecheck` verdes e **nenhum** import mudou em `apps/api`/`painel`/`agendar`
  (`export *` na raiz, `src/index.ts:8-9`); `grep -rn "CorHex\|corTextoSobre" apps/` segue
  apontando só para `"@aurea/contracts"`.
- [x] **CT-2** — Exportar `contrasteEntre(corA: string, corB: string): number` (razão WCAG,
  hoje `razaoContraste` privada) com JSDoc em PT-BR. — **Aceite:** importável de
  `@aurea/contracts`; `contrasteEntre("#FFFFFF", "#000000")` ≈ `21`.
- [x] **CT-3** — Mover `modules/agendamento/contraste.spec.ts` → `core/cor.spec.ts`,
  ajustando imports. — **Aceite:** `pnpm --filter @aurea/contracts test` verde, mesma
  contagem de casos de antes.
- [x] **CT-4** — Testes novos — **invariante: superfície pública** (barreira anti-injeção
  de CSS): entradas inválidas (`"#fff"`, `"#GGGGGG"`, `"red"`, `""`,
  `"#fff; background:url(//evil)"`, `"var(--x)"`) são rejeitadas por `CorHex` e caem no
  padrão aurea em `corTextoSobre`. — **Aceite:** teste falha se o regex for afrouxado.
- [x] **CT-5** — Testes de `contrasteEntre` cobrindo os pares da tabela D6 do plano
  (`#6366F1`, `#22C55E`, `#F97316`, `#FFD700`, `#111827`) contra `#FFFFFF` **e** contra o
  `c100` de cada um. — **Aceite:** valores batem com o plano (±0.02).

## config (@aurea/config)

- [x] **CF-1** — `tailwind/preset.js`: `textColor` com `sobre-primaria` →
  `var(--cor-texto-primaria-500, #ffffff)` e `sobre-primaria-600` →
  `var(--cor-texto-primaria-600, #ffffff)`, comentado no padrão do arquivo (linhas 21-28).
  — **Aceite:** `text-sobre-primaria` sai no CSS gerado das duas apps; **sem** var setada,
  computa `rgb(255,255,255)` — idêntico a `text-white`.

## ui (@aurea/ui)

- [x] **UI-1** — Adicionar `"@aurea/contracts": "workspace:*"` em `dependencies`, rodar
  `pnpm install` e **provar a premissa P6**: após `pnpm --filter @aurea/ui build`,
  `dist/index.js` mantém `@aurea/contracts` como `import` externo e **não** contém `zod`
  embutido. Se contiver, acrescentar `--external @aurea/contracts` ao script de build. —
  **Aceite:** `grep -c "zod" packages/ui/dist/index.js` = 0 e o import de
  `@aurea/contracts` aparece no topo do bundle.
- [x] **UI-2** — `src/cor.ts`: apagar `HEX` (linha 20) e `BASE_PADRAO` (linha 23);
  importar `CorHex` e `COR_PRIMARIA_PADRAO` do contrato; `derivarRampa` valida com
  `CorHex.safeParse`. Atualizar o comentário-cabeçalho do arquivo. — **Aceite (critério 4
  da spec):** `grep -n "#6366F1\|0-9a-fA-F" packages/ui/src/cor.ts` não retorna nada;
  comportamento para cor inválida inalterado (cai no padrão aurea).
  — **invariante: superfície pública** (exigido pelo `invariantes-guard.md`): teste
  provando que a barreira do **cliente** continua de pé — `derivarRampa` de
  `"#fff; background:url(x)"`, `"red"`, `""` e `"#GGGGGG"` devolve a rampa do padrão aurea,
  e **todo** valor de `varsDaRampa(<lixo>)` casa com `/^#[0-9a-fA-F]{6}$/`. É o
  `derivarRampa` que fica no caminho do `style.setProperty` e hoje isso **não tem teste
  nenhum**. Como `@aurea/ui` não tem runner (P7), o teste vive em `@aurea/contracts`
  importando de `@aurea/ui`, ou o `ui` ganha `vitest` só para este arquivo — a escolha é de
  implementação, o aceite é inegociável.
- [x] **UI-3** — `src/cor.ts`: `RampaCor` ganha `textoSobre500` e `textoSobre600`,
  preenchidos por `corTextoSobre(c500)` e `corTextoSobre(c600)` (D1/D3). Exportar
  `VARS_RAMPA` (as 7 chaves) e `varsDaRampa(cor): Record<string,string>` (D4); exportar
  ambos em `src/index.ts`. — **Aceite:** `varsDaRampa("#FFD700")["--cor-texto-primaria-500"]`
  = `"#111111"`; `varsDaRampa("#6366F1")["--cor-texto-primaria-500"]` = `"#FFFFFF"`;
  `Object.keys(varsDaRampa(c))` = `VARS_RAMPA` (inclui `--cor-primaria-100`).
- [x] **UI-4** — Trocar os `text-white` sobre a cor do tenant: `button.tsx:16`
  (`text-sobre-primaria hover:text-sobre-primaria-600`) e `seletor-dia.tsx:133,141,150`.
  Nas linhas 141 e 150, usar `text-sobre-primaria opacity-80` / `opacity-90` — **não**
  `text-sobre-primaria/80` (premissa **P9**: sobre `var()` o Tailwind **não emite regra
  nenhuma** — falha silenciosa). — **Aceite:** `grep -n "text-white" packages/ui/src/` não
  retorna nada **e** `grep -rn "sobre-primaria/" packages/ui/src apps/` retorna zero;
  hierarquia visual do dia selecionado preservada.
- [x] **UI-5** *(critério 3 — remover esta tarefa se o gate cortar)* — Clamp de `c600` por
  luminância WCAG **contra o `c100`** (ajuste **A1** do critique — clampar contra o branco
  deixaria `#FFD700` em 4.11 e `#F97316` em 3.64 sobre `bg-primaria-100`): escurece até
  `contrasteEntre(c600, c100) >= 4.5`, partindo do valor atual (busca binária em L).
  Calcular `c100` antes de `c600` em `derivarRampa`. — **Aceite:** as 5 linhas da tabela D6
  do plano batem exatamente; `#6366F1` e `#111827` saem **inalterados**.

## painel

- [x] **PN-1** — `TemaPainel.tsx`: usar `varsDaRampa`/`VARS_RAMPA` no lugar dos 5
  `setProperty` manuais (linhas 27-33) e da lista local `VARS` (linhas 5-11); manter o
  atalho "cor = padrão aurea ⇒ remove tudo" e o cleanup do `useEffect`. — **Aceite:** com
  cor custom, o root passa a ter as 7 vars; com o padrão, nenhuma.
- [x] **PN-2** — `PersonalizacaoPage.tsx`: `varsDaCor` (linhas 141-149) vira
  `varsDaRampa(cor)`, corrigindo o `--cor-primaria-100` esquecido. — **Aceite (premissa
  P8):** a prévia (linha 405) monta as mesmas 7 vars da tela real.
- [x] **PN-3** — Trocar `text-white` por `text-sobre-primaria` em
  `PersonalizacaoPage.tsx:322` (toggle de gênero), `:408` (cabeçalho da prévia) e `:432`
  (botão da prévia, com `hover:text-sobre-primaria-600`), e em `PreviaCalendario.tsx:136`.
  — **Aceite:** `grep -rn "primaria-500 .*text-white\|text-white.*primaria-500" apps/painel/src`
  não retorna nada; os `text-white` sobre cinza/verde/vermelho fixos
  (`InfoTooltip.tsx:17`, `ToastContext.tsx:28-30`) **permanecem** (não são cor de tenant).

## agendar

- [x] **AG-1** — `TemaTenant.tsx`: usar `varsDaRampa`/`VARS_RAMPA` (linhas 13-19 e 39-45),
  mantendo o atalho do padrão aurea e o cleanup. — **Aceite:** com `#FFD700`, o root tem
  `--cor-texto-primaria-500: #111111`; com `#6366F1`, nenhuma var. — **endurecimento da
  superfície pública:** a cor só vira CSS depois de passar por `CorHex`; entrada inválida
  cai no padrão aurea (coberto por **CT-4**).
- [x] **AG-2** — Varredura final: `grep -rn "text-white" apps/agendar/src` — confirmar que
  nenhum texto sobre a cor do tenant sobrou (os componentes vêm de `@aurea/ui`, já
  corrigidos na origem). — **Aceite:** zero ocorrências sobre `bg-primaria-*`.

## roadmap

- [x] **RM-1** — `specs/system/roadmap.md`: marcar **#22** e **#23** como concluídos e
  abrir item novo no grupo H para o **achado colateral** do critique (A4): o modificador de
  opacidade não funciona sobre a rampa, e `bg-primaria-100/50`
  (`AgendaCalendario.tsx:147,227`) e `ring-primaria-400/50` (`PreviaCalendario.tsx:189,205`)
  **hoje não emitem CSS nenhum**; a saída é guardar a rampa em canais `R G B`. — **Aceite:**
  item redigido no padrão do grupo H, com arquivo:linha e o motivo de estar fora da 0003.

## Validação final (Definition of Done)

> Rodado em 2026-08-17: `pnpm build` 5/5 · `pnpm typecheck` 7/7 · `pnpm lint` 7/7 ·
> `@aurea/api` 182 testes · `@aurea/contracts` 47 · `@aurea/ui` 12 (pacote ganhou vitest).
> Falta só o teste funcional no browser (Augusto).

- [x] `pnpm build` verde (inclui a aresta `ui → contracts` no grafo do Turborepo).
- [x] `pnpm typecheck` e `pnpm lint` sem novos erros em contracts, ui, painel e agendar.
- [x] `pnpm --filter @aurea/contracts test` verde (casos antigos + CT-4 + CT-5).
- [x] `pnpm --filter @aurea/api test` verde — **regressão**: a api importa
  `corTextoSobre`/`CorHex` (`RenderizarNotificacaoService.ts:5`) e a realocação da CT-1
  não pode tê-la quebrado.
- [x] `grep -rn "text-white" packages/ui/src apps/agendar/src` = 0 ocorrências sobre a cor
  do tenant; em `apps/painel/src`, só as de cor fixa (tooltip e toasts).
- [x] **Teste funcional (Augusto, no browser):** com um tenant em `#FFD700` — botão
  primário do `agendar` (repouso **e** hover), seletor de dia, calendário do painel e a
  prévia da personalização com texto escuro e legível; com `#6366F1`, tudo idêntico ao de
  hoje. Se a UI-5 entrar: `text-primaria-600` das variantes `outline`/`ghost` legível
  sobre branco.

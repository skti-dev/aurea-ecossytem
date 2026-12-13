# Tarefas — [0013] Concordância de gênero e número nos textos do `agendar`

> Primeira tarefa: criar a branch `feat/0013-concordancia-genero-plural` a partir da
> sprint atual (só após o gate/aprovação).

## contracts (@aurea/contracts)
- [ ] Adicionar helpers puros `possessivo(genero, plural?)`, `outro(genero, plural?)`,
  `nenhum(genero)` e `porQuantidade(n, singular, plural)` em
  `src/modules/agendamento/index.ts`, logo após `artigoDefinido`, com JSDoc no mesmo
  estilo — critério: `possessivo("f", true)="suas"`, `outro("f")="outra"`,
  `nenhum("f")="nenhuma"`, `porQuantidade(1,"s","p")="s"`, `porQuantidade(2,"s","p")="p"`;
  e formas masculinas idênticas às de hoje.
- [ ] Criar `src/modules/agendamento/concordancia.spec.ts` (Vitest, `import { describe,
  it, expect } from "vitest"`) cobrindo m/f × singular/plural × quantidade, **incluindo o
  caso de não-regressão masculino** — critério: `pnpm --filter @aurea/contracts test`
  verde **e** `typecheck` verde (o spec entra no `tsc` estrito via `include:["src"]` →
  tipar limpo, sem `any`); se o vitest não achar o arquivo, ajustar include mínimo.
- [ ] `pnpm --filter @aurea/contracts build` — critério: novos símbolos aparecem no
  `dist` (o `agendar` os enxerga).

## api
- (nenhuma tarefa — feature não toca no backend)

## painel
- (nenhuma tarefa — gênero e plural já configuráveis em `PersonalizacaoPage.tsx`)

## agendar
- [ ] `src/lib/format.ts`: adicionar `capitalizar(s)` — critério: `capitalizar("suas")
  ="Suas"`, `capitalizar("")=""`. — endurecimento da superfície pública: função pura, sem
  entrada de rede.
- [ ] `src/pages/AgendarPage.tsx`: importar `possessivo`, `outro`, `nenhum`,
  `porQuantidade` de `@aurea/contracts` e `capitalizar`; aplicar em:
  - L308 título do carrinho → `Suas/Seus {servicoPlural}`;
  - L310 estado vazio → reescrever para `Você ainda não adicionou {nenhum} {servico}.`;
  - L353 botão → `Adicionar {outro/outra} {servico}`;
  - L427 `Passos` → passar singular+plural e usar `porQuantidade(itens, …)`.
  — critério: os 7 critérios de aceite da spec conferem no browser; padrão masculino
  visualmente idêntico ao atual. — endurecimento: rótulos seguem renderizados como texto
  (sem `dangerouslySetInnerHTML`).

## Validação final (Definition of Done)
- [ ] `pnpm --filter @aurea/contracts typecheck && pnpm --filter @aurea/agendar typecheck`
  e `lint` sem novos erros.
- [ ] `pnpm --filter @aurea/contracts test` verde (novos helpers cobertos).
- [ ] `pnpm --filter @aurea/agendar build` sem erros.
- [ ] Fluxo manual no `agendar` (Augusto): tenant com recurso **feminino** (ex.: "sessão"
  / "sessões", gênero `f`) → carrinho lê "Suas sessões", vazio "Nenhuma sessão…", botão
  "Adicionar outra sessão", resumo "1 sessão / 2 sessões no carrinho"; e um tenant
  **masculino** sem regressão.

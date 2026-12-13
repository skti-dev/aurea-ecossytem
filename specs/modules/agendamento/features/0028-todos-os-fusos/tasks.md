# Tarefas — [0028] Todos os fusos no seletor da configuração

> Branch: `feat/0028-todos-os-fusos`, a partir de `staging`.

## contracts (@aurea/contracts)
- [x] T1 — `fusoValido` + `timezone: min(1).max(64).refine(fusoValido)` (D2) — critério: C7.
- [x] T2 — testes do contrato; rebuild.

## api
- [x] T3 — `config.http.spec.ts`: `PUT /config` com fuso desconhecido e longo → 400, nada gravado —
  invariante: superfície (o fuso alimenta o link público).

## painel
- [x] T4 — `lib/fusos.ts` (D3): offset calculado, 10 regiões PT-BR, rótulos, ordenação, montagem
  em fatias com cache de sessão que não rejeita, `comSelecionado` sem duplicar, fallback —
  critério: C1–C5.
- [x] T5 — `lib/fusos.spec.ts` — critério: verdes.
- [x] T6 — `hooks/useOpcoesFuso.ts` (D4, `useMemo` sobre `[lista, selecionado]`, devolve
  `completa`) — critério: C4, C5.
- [x] T7 — `mensagemErroConfig` em `lib/validarConfig.ts` + testes (D5) — critério: C8.
- [x] T8 — `ConfigPage`: hook no `Combobox` (com "Carregando mais fusos…" enquanto `!completa`), `rotuloFuso` no diff, `mensagemErroConfig` no erro —
  critério: C1, C6, C8.

## Documentação
- [x] T9 — roadmap: #20 implementado; resíduos novos a partir do #130 (o #128 e o #129 estão nas
  branches `fix/0019-…` e `fix/0027-…`, abertas).

## Validação final (Definition of Done)
- [ ] `pnpm typecheck` e `pnpm lint` sem novos erros em todos os pacotes
- [ ] `pnpm test` verde em todos os pacotes
- [ ] Fluxo manual (Augusto, num celular de verdade): abrir o seletor, rolar, buscar "lisbon",
  "europa", "gmt+1", "sao paulo"; salvar um fuso de fora; o diff mostra o rótulo novo

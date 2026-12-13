# Tarefas — [0051] Pacote de polish do fuso (#101, #130, #131)

> Branch: `feat/0051-polish-do-fuso` a partir de `staging` (não existe `sprint-NN`).

## contracts (@aurea/contracts)
- [x] `canonicalizarFuso(tz)` ao lado de `fusoValido` (plano D4) — `america/sao_paulo`→`America/Sao_Paulo`;
  `Etc/UTC`, `etc/utc`, `GMT`, `Zulu`→`UTC`; `Asia/Kolkata` e `Asia/Calcutta` ficam como vieram; `asia/kolkata`→
  `Asia/Calcutta`, `us/eastern`→`America/New_York`; `Europe/Lisbon` e `Etc/GMT+3` intactos.
- [x] `.transform(canonicalizarFuso)` no `timezone` de `AgendamentoConfigCampos` — recusas e `path` iguais; default
  `America/Sao_Paulo`.
- [x] Testes em `fuso.spec.ts`: os casos acima, via `canonicalizarFuso` e via `AgendamentoConfigInput.parse`; toda zona
  do runtime sai inalterada (já canônica).

## api
- [x] Nenhuma mudança de código — invariante: isolamento/entitlement/superfície inalterados (plano, tabela).
- [x] `pnpm --filter @aurea/api test` verde (usa o contrato no `PUT /config`).

## painel
- [x] `NOMES_PT` (id → nome português, só exônimos) e `SUBREGIOES_PT` em `lib/fusos.ts` — Nova York, Lisboa, Londres,
  Cidade do México, Açores, Tóquio, Calcutá, Santarém…; ids antigos (que o Chrome lista) **e** novos
  (`Asia/Kolkata`, `Europe/Kyiv`, `Asia/Ho_Chi_Minh`, `Asia/Yangon`, `Asia/Kathmandu`, `America/Nuuk`).
- [x] Rótulo `"Cidade (Sub-região, Região)"` para 3 segmentos e busca com nomes PT + originais + id (D3).
- [x] `UTC_OPCAO` depois dos 14 do Brasil em `opcoesIniciais`; sem duplicar na completa; `rotuloFuso("UTC")` (D2).
- [x] Testes em `fusos.spec.ts`: rótulos PT, 3 segmentos, busca por "lisbon"/"lisboa", UTC na 15ª posição e única,
  toda chave de `NOMES_PT` passa em `fusoValido` (não em `zonasDoRuntime().includes`) e o nome difere do derivado do
  id, os 14 do Brasil intactos. Atualizar os que hoje prendem o comportamento antigo: `fusos.spec.ts:38-41` (rótulos
  em inglês), `:44` (`rotuloFuso("UTC")`), `:132`/`:154` (lista inicial = 14 → 15), `:149` (contagem `+1`), `:163`
  (`Asia/Kolkata` no topo → "Calcutá (Ásia)").

## agendar
- [x] `janela(agora, dias)` exportada com folga de um dia em UTC (D1); chave de `useSlots` inalterada (a `queryFn`
  recalcula) — endurecimento: largura 23 dias, abaixo do teto de 62 do servidor; nenhuma rota nova.
- [x] `janela.spec.ts`: 21h30 em Brasília (00:30Z) → `de` ≤ dia de Brasília; os cantos de verdade — 00:01 em UTC+14
  (10:01Z da véspera, hoje = UTC+1) e 23:59 em UTC−12 (11:59Z do dia seguinte, hoje = UTC−1) — com o hoje calculado
  por `Intl` no fuso: `de` ≤ hoje e `ate` ≥ hoje + 21; largura 23.

## Validação final (Definition of Done)
- [x] `pnpm typecheck` e `pnpm lint` sem novos erros em contracts, painel e agendar
- [x] `pnpm --filter @aurea/contracts test`, `@aurea/painel test`, `@aurea/agendar test` e `@aurea/api test` verdes
- [x] Fluxo manual (Augusto, 2026-11-13): link público às 21h+ mostra horários de hoje; seletor com UTC e nomes em PT-BR
- [x] Roadmap: #101, #130, #131 ✅; Trilha 2 com o pacote do fuso riscado

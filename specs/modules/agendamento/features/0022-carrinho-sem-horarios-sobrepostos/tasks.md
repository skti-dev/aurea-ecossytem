# Tarefas — [0022] Carrinho sem horários sobrepostos

> Branch: `feat/0022-carrinho-sem-horarios-sobrepostos`, a partir de `staging` (não existe
> `sprint-NN`). O merge é do Augusto.

## api

- [x] **T-API-1 — hold recusa sobreposição com qualquer profissional (D2).** Testes: dois itens de
  profissionais diferentes às 09:00 (60 min) e 09:30 → `409 CARRINHO_CONFLITANTE` com a mensagem
  nova, **sem** travar lock nenhum; encostados (09:00–10:00 e 10:00) com profissionais diferentes
  → reserva criada; o teste do mesmo profissional continua verde. — superfície
- [x] **T-API-2 — reagendamento recusa sobre outro item da reserva (D3).** Testes: mover para cima
  de outro item (de outro profissional e do mesmo) → `409 ITEM_CONFLITA_NA_RESERVA`, sem chamar a
  config, o motor nem o lock; encostado no outro item → passa; mover dentro do próprio horário
  atual passa **porque o próprio item é excluído da comparação** (e o teste diz isso). —
  isolamento (itens da reserva lida por `{ id, tenantId }`)
- [x] **T-API-3 — typecheck, lint e `pnpm --filter @aurea/api test` verdes.**

## agendar

- [x] **T-A1 — `lib/carrinho.ts` + spec (D4).** Aceite: sobreposto colide, encostado não, em
  qualquer profissional; offsets diferentes no ISO comparam por instante; `descreverItem` usa o
  `fim` gravado do slot, e o esperado do teste é montado com `diaLongo(...)` (sem string fixa de
  data, que depende do ICU).
- [x] **T-A2 — `slotsParaCalendario` guarda o `fim` de cada slot** (`fimPorInicio`). Teste novo.
- [x] **T-A3 — `AgendarPage` (D5):** o item guarda o `fim` do slot; lembrete nos passos
  serviço/profissional/horário; slots que colidem desabilitados com título, e a linha visível
  abaixo da grade; defesa no clique com `setErro`; texto novo de `CARRINHO_CONFLITANTE`. —
  superfície (UX; o servidor é a barreira)
- [x] **T-A4 — typecheck, lint e test do agendar.**

## Validação final (Definition of Done)

- [x] `pnpm typecheck` e `pnpm lint` sem novos erros nos apps afetados
- [x] `pnpm --filter @aurea/api test` verde, e os testes do agendar
- [x] Fluxo manual validado pelo Augusto (agendar: montar dois itens, ver o lembrete e os
  horários desabilitados; painel: reagendar um item para cima de outro da mesma reserva)

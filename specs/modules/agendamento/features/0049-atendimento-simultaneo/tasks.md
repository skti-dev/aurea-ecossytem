# Tarefas — [0049] Atendimento simultâneo pelo link (flag por estabelecimento)

> Branch `feat/0049-atendimento-simultaneo` a partir de `staging` (não existe `sprint-NN`).

## contracts (@aurea/contracts)
- [x] T1 — `permiteAtendimentoSimultaneo: z.boolean().default(false)` no `AgendamentoConfigInput`, com docstring — a
  config sem o campo parseia como `false`.
- [x] T2 — `PersonalizacaoPublica` com `permiteAtendimentoSimultaneo: z.boolean()` e o docstring da exceção (R-4).
- [x] T3 — `atendimentosConflitam(a, b, permiteSimultaneo)` + `carrinho.spec.ts`: desligada (sobrepõe com outro
  profissional ⇒ conflita; encosta ⇒ não), ligada (outro profissional ⇒ não; mesmo profissional ⇒ conflita; encosta ⇒
  não), contido/igual. `pnpm --filter @aurea/contracts build`.

## api
- [x] T4 — coluna `permiteAtendimentoSimultaneo Boolean @default(false)` + migration `20261112180000_0049_atendimento_simultaneo`
  (aditiva) + `configSelect` — `GET /config` devolve `false` para tenant antigo; `PUT /config` grava `true` e o `GET`
  devolve — invariante: isolamento (PK `tenantId`).
- [x] T5 — `CriarHoldService` pela `atendimentosConflitam` com a opção da `config` — com a opção ligada, dois itens
  sobrepostos de profissionais diferentes viram hold; do mesmo profissional, `409 CARRINHO_CONFLITANTE`; desligada,
  como a 0022. **AJ-1:** `profissionalId` canônico (minúsculas) em `resolvidos` e na chave NX, com comentário na regra
  — invariante: superfície (motor e trava por item continuam) e ocupação.
- [x] T6 — `ReagendarItemService` (**AJ-2**): sobreposição com o MESMO profissional ⇒ `409` antes da config; com OUTRO
  profissional, lê a config e decide por `atendimentosConflitam`; comentário reescrito; profissionais de
  `reserva.itens` — ligada: outro profissional passa (motor + trava), mesmo profissional `409 ITEM_CONFLITA_NA_RESERVA`;
  desligada: como a 0022 — invariante: isolamento (itens da reserva por `{ id, tenantId }`).
- [x] T7 — `ObterPersonalizacaoPublicaService` com o `select` de um campo — sem linha de config ⇒ `false` — invariante:
  isolamento (`where: { tenantId }`) e superfície (exposição mínima).
- [x] T8 — Testes (Vitest): unidade do hold e do reagendar (as duas tabelas acima, encostar incluído); personalização
  pública com as **chaves exatas** da resposta e `where: { tenantId }`; HTTP: `PUT /config` com o campo (dono e equipe
  como o resto do `PUT /config`), hold sobreposto com a opção ligada ⇒ `201` e desligada ⇒ `409`; a personalização de
  um tenant não reflete a opção de outro. **AJ-1:** opção ligada + mesmo uuid em caixa diferente ⇒ nunca `201`.
  **AJ-3:** fakes de `personalizacao.http.spec.ts` e `personalizacao.spec.ts` com `agendamentoConfig` e a chave nova nas
  listas exatas. **AJ-4:** profissional de outro tenant com a opção ligada ⇒ `404`, sem `HoldStore` e sem teto.
  `reagendarItem.spec.ts:279-295`: o caso do mesmo profissional segue "sem config"; o de outro profissional passa a
  ler a config (dito no teste).

## painel
- [x] T9 — `ConfigPage`: caixa "Permitir atendimentos ao mesmo tempo" depois da do serviço repetido, com a dica leiga
  e a linha do desligado (C1); linha "Atendimentos ao mesmo tempo" no diff do modal — o modal lista a mudança e o toast sai.
  **AJ-5:** `camposGerais` com `?? false` e caso novo em `configPage.campos.spec.ts` (sem linha fantasma "Não → Não").
- [x] T10 — `lib/reagendar.ts` (**AJ-6**): `outroItemQueColide`/`decorarHorariosReagendar` com `permiteSimultaneo`
  obrigatório (sem default), genéricos com `profissional: { id }`, fixture `item()` aceitando o id, pela
  `atendimentosConflitam`; testes no `reagendar.spec.ts` (ligada: outro profissional não apaga, mesmo apaga; desligada:
  como a 0026; `algumApagado` só da colisão).
- [x] T11 — `ReagendarPicker` lê `useAgendamentoConfig()`; enquanto carrega, `false` — a grade e a defesa no clique
  seguem a mesma regra.

## agendar
- [x] T12 — `PERSONALIZACAO_PADRAO.permiteAtendimentoSimultaneo = false`.
- [x] T13 — `lib/carrinho.ts`: `itemQueColide(horario, itens, permiteSimultaneo)` com o profissional do horário e dos
  itens; testes no `carrinho.spec.ts` (as tabelas de C4/C5) — endurecimento: o servidor segue sendo a barreira.
- [x] T14 — `AgendarPage`: a opção da `usePersonalizacaoTenant()` nos dois usos (grade e `adicionarItem`); o lembrete não
  muda; a linha "Os horários apagados…" só aparece com algo apagado. **AJ-7:** `profissional` e a opção nas
  dependências do `useMemo`; opção lida com `=== true`; comentários de `AgendarPage.tsx:198`, `carrinho.ts:17` e
  `format.ts:77` atualizados.

## docs
- [x] T15 — `deploy.md` (migration da 0049 + R-5: painel antigo aberto no deploy desliga a opção ao salvar), `glossario.md` ("Atendimento ao mesmo tempo"), `invariantes.md` (uma linha:
  a única regra de funcionamento na personalização pública), roadmap #94 ▶ (→ ✅ no fechamento), spec com o status.

## Validação final (Definition of Done)
- [x] `pnpm typecheck` e `pnpm lint` sem novos erros em contracts, api, painel e agendar
- [x] `pnpm --filter @aurea/api test` verde (e os testes de painel e agendar)
- [x] Fluxo manual (Augusto, no browser): ligar a opção; no link, manicure com a Ana e pedicure com a Bia às 14:00 viram
  uma reserva; o mesmo profissional duas vezes às 14:00 segue apagado no link (no reagendar do painel ele some da grade); no painel, reagendar um item para cima do outro
  (outro profissional) passa; desligar e conferir que volta a ser a 0022

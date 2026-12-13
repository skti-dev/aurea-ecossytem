# Tarefas — [0014] Múltiplos lembretes antes do atendimento (até 3)

> Primeira tarefa de cada app: trabalhar na branch `feat/0014-multiplos-lembretes`
> criada a partir da branch `staging` (não de `main`/`sprint`).

## contracts (@aurea/contracts)
- [ ] Adicionar `export const MAX_LEMBRETES = 3;` — critério: importável por api e painel.
- [ ] Substituir `lembreteHorasAntes` (escalar) por `lembretesHorasAntes: z.array(int 1..720).max(MAX_LEMBRETES).refine(sem duplicata).default([24])` em `AgendamentoConfigInput` — critério: `[]` aceito (desligado); `[24,24]` rejeitado; `[1,2,3,4]` rejeitado; `[0]` rejeitado (mín. 1).
- [ ] `pnpm --filter @aurea/contracts build` — critério: `dist` atualizado, sem erro de tipo.

## api
- [ ] `schema.prisma`: `AgendamentoConfig.lembretesHorasAntes Int[]` **sem `@default`** (remover o escalar) — critério: `prisma validate` ok; sem drift (o DB default é dropado na migration, ver A2).
- [ ] Migration `<ts>_multiplos_lembretes/migration.sql`: `ADD COLUMN Int[] NOT NULL DEFAULT ARRAY[24]` (backfill) → `UPDATE` convertendo (`0`→`[]`, `N`→`[N]`) → **`ALTER COLUMN ... DROP DEFAULT`** → `DROP` da coluna antiga — critério: aplica em banco com linhas existentes sem perda; tenant com `0` fica `[]`; `prisma migrate dev` não acusa drift depois. — invariante: isolamento (dado por tenant).
- [ ] `prisma generate` — critério: client tipa `lembretesHorasAntes: number[]`. (Parar o dev server antes — Windows.)
- [ ] `selects.ts`: `configSelect.lembretesHorasAntes: true` (remover o antigo) — critério: `Obter`/`Atualizar` retornam o array.
- [ ] `FilaNotificacoes.ts`: `jobIdLembrete(reservaId, i)` → `lembrete:${reservaId}:${i}`; **importar `MAX_LEMBRETES` de `@aurea/contracts`** (não redeclarar) — critério: assinatura com índice; comentário PT-BR do slot; uma só fonte do teto (A3).
- [ ] `AgendarNotificacaoService.ts`: `reprogramarLembretes` remove **todos os MAX slots** (`0..MAX-1`) e agenda um job por `horas[i]` futuro no slot `i`; `aoCancelar` usa `removerLembretes` (loop `0..MAX-1`) — critério: N jobs para lista de N; nenhum para `[]`; slots limpos antes de reagendar. — invariante: isolamento (lê item por `{tenantId, reservaId}`).
- [ ] `AtualizarConfigService.ts`: normalizar `lembretesHorasAntes` — **só ordena desc.** (o dedupe já é do contrato, ver A1) — antes do upsert — critério: `[2,24]` persiste como `[24,2]`.
- [ ] Testes (Vitest) em `notificacoes.spec.ts` — invariante: isolamento/entitlement inalterados:
  - [ ] `aoConfirmar` com `[24,2]` agenda 2 jobs (`lembrete:r1:0`,`:1`) com delays corretos.
  - [ ] `[]` → nenhum job agendado, nem lê o item.
  - [ ] Lembrete cujo instante já passou é pulado; os demais agendam.
  - [ ] `aoReagendar` recalcula todos; remove os MAX slots antes.
  - [ ] Idempotência ao encolher: 1ª vez `[24,2,1]` (3 jobs), 2ª vez `[24]` → só slot 0 fica, `:1`/`:2` removidos (sem órfão).
  - [ ] **Reordenação** (A5): `[2,24]` e depois `[24,2]` não duplica nem deixa órfão (slots limpos por índice).
  - [ ] `aoCancelar` remove os MAX slots e não deixa agendado.
- [ ] Teste do contrato (`contracts.spec.ts` ou equivalente): `[]` ok; `[24,24]` rejeitado (duplicata); `[1,2,3,4]` rejeitado (máx 3); `[0]` rejeitado (mín 1); normalização/ordenação do service com caso alcançável `[2,24]→[24,2]`.
- [ ] Ajustar `reservasPainel.http.spec.ts` para o novo campo — critério: suíte da api verde.

## painel
- [ ] `ConfigPage.tsx`: editor de **até 3** lembretes (adicionar/remover linha; cada linha um number 1..720), **estado via `useState<number[]>`** (padrão de `DisponibilidadePage.tsx`, **não** `useFieldArray`) sincronizado ao form por `setValue(..., { shouldDirty: true })`; ler `config.lembretesHorasAntes ?? []` (cast, não parse — fallback obrigatório); botão "adicionar lembrete" some ao chegar em 3; lista vazia = "Desligado" — critério: UI cria/edita/remove; não quebra se o campo vier ausente.
- [ ] Validação **manual** antes de `setPendente` (o form não tem `zodResolver`): bloqueia >3, duplicata e fora de `1..720` com mensagem PT-BR leiga — critério: submit barrado no cliente; servidor é a barreira real.
- [ ] Cópia: trocar "use 0 para desligar"/"0 desliga" (`ConfigPage.tsx:243,260-261`) por "sem lembretes = desligado"; `min=1` em cada linha — critério: nenhuma instrução legada de "digite 0".
- [ ] `diffConfig`: comparar `lembretesHorasAntes` por **conteúdo ordenado** (não `!==` de referência) e renderizar "de → para" (ex.: `24 h, 2 h` → `24 h`; `[]` = "Desligado") no modal — critério: diff correto, **sem alteração-fantasma** quando igual (inclusive ordem diferente vinda da API).
- [ ] `pnpm --filter @aurea/painel typecheck` — critério: sem novos erros.

## agendar
- [ ] Nada nesta feature.

## Validação final (Definition of Done)
- [ ] `pnpm typecheck` e `pnpm lint` sem novos erros nos apps afetados (contracts, api, painel).
- [ ] `pnpm --filter @aurea/api test` verde.
- [ ] Busca por `lembreteHorasAntes` (nome antigo) não retorna nada fora de specs/migrations históricas.
- [ ] Fluxo manual no painel (config de 0/1/2/3 lembretes + diff) — validado pelo Augusto no browser.

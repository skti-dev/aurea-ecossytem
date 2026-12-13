# Crítica — [0051] Pacote de polish do fuso

- Veredito: **GO com ajustes** (ajustes já aplicados em spec/plan/tasks)
- Confiança: **alta**
- Leitores: dois adversariais independentes — `agendar` (D1) e `painel` + `contracts` (D2–D4). A api não muda código;
  o caminho dela (`PUT /config`, `/slots` público) foi lido pelos dois.

## Produto
Resolve os três itens. O #101 era o de maior impacto: das 21h à meia-noite em Brasília o link público escondia os
horários restantes de hoje. Nenhuma premissa ❌ bloqueante.

## Achados e destino

| # | Sev. | Achado | Evidência | Destino |
|---|------|--------|-----------|---------|
| A1 | ajuste | Os testes de canto da `janela` não pegavam os extremos: 23:59 em UTC+14 e 00:01 em UTC−12 caem no mesmo dia UTC. Os cantos de verdade são 00:01 em UTC+14 (hoje = UTC+1) e 23:59 em UTC−12 (hoje = UTC−1). | tasks.md (versão 1) | tasks: cantos corrigidos, hoje calculado por `Intl` |
| A2 | ajuste | Pôr `de`/`ate` na `queryKey` faz a grade piscar "Carregando" na virada do dia UTC (21h em Brasília); um clique nesse intervalo é ignorado. A chave rende pouco: a `queryFn` já recalcula a janela a cada busca. | `AgendarPage.tsx:259-260,775-788`; `useAgendamento.ts:54,60`; `lib/retry.ts:71` | spec AC2 e plan D1: chave inalterada |
| A3 | nota | A largura efetiva chega a 23, não "≤ 22". | `CalcularSlotsService.ts:175-192` | plan corrigido |
| A4 | nota | Linha citada errada (`169-174`). | `CalcularSlotsService.ts:175-176` | plan corrigido |
| P1 | ajuste | Um alias em minúsculas (`asia/kolkata`, `us/eastern`) passava pelo D4 sem canonicalizar e era gravado em minúsculas, contra o AC7. | medido no Node 26.10 | spec AC7 e plan D4 (passos 5–6): bem grafado fica; mal grafado → id resolvido |
| P2 | nota (premissa ❌ não bloqueante) | "A resposta `AgendamentoConfig` não é parseada" é falso: `ObterConfigService.ts:19` faz `parse({})`. Sem efeito: o default já é canônico. | `ObterConfigService.ts:19` | premissa corrigida no plan |
| P3 | ajuste | Os exônimos só estavam nos ids antigos. Um fuso salvo como `Asia/Kolkata` aparecia no topo como "Kolkata (Ásia)". | `fusos.spec.ts:163` | plan D3 e tasks: ids novos na tabela; validade por `fusoValido` |
| P4 | ajuste | Testes do painel que vão quebrar e não estavam listados. | `fusos.spec.ts:38-41,44,132,149,154,163` | tasks: listados |
| P5–P8 | nota | UTC sem conflito com `comSelecionado`, com a busca (sem acento, `combobox-nav.ts:40`) ou com a ordenação. O `.transform` não quebra o `superRefine`, o `.extend` nem os tipos (zod 3.23 não roda o transform se o refine falhou). Não há diff fantasma: o `onSuccess` reseta sobre a resposta (`ConfigPage.tsx:215-227`). Nada viola o `apps/painel/CLAUDE.md`. | relatório do leitor | sem mudança |

## Direção cross-app
`contracts` (canonicalização) → `api` (só consome o contrato) → `painel` (rótulos) / `agendar` (janela): coerente.

## Invariantes
Ver `invariantes-guard.md`: GO nas três.

## Escopo / tasks↔plano / rollback
Tasks cobrem D1–D4. Rollback é reverter os commits; nenhum dado migra.

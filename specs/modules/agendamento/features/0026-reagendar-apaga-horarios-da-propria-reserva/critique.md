# Crítica — [0026] O reagendar do painel apaga os horários que colidem com a própria reserva

- Data: 2026-09-25
- Leitores: um subagente independente (painel + a regra no servidor + `@aurea/ui`), com mandato de
  falsificar. api, agendar e contracts não mudam.
- **Veredito: GO com ajustes (aplicados).** Confiança: alta.

## Dimensões

| Dimensão | Resultado |
|---|---|
| Produto | ✅ Fecha o #93: o lojista deixa de escolher um horário que o servidor vai recusar. |
| Direção cross-app | ✅ Só painel; consome `ReservaPainel` e os slots que já chegam. |
| Invariantes | ✅ Ver `invariantes-guard.md`. Filtro de conveniência; o 409 continua sendo a barreira. |
| Padrões | ✅ Lib pura testada, textos leigos em PT-BR, `useToast`. |
| Escopo / tasks↔plano | ✅ Depois dos ajustes (decoração extraída e testada). |
| Riscos / rollback | ✅ Só painel; reverter o commit. |

## Premissas

P1–P6 confirmadas.
- Fórmula idêntica à do servidor: `fimMs = novoInicioMs + item.duracaoMin*60*1000`
  (`ReagendarItemService.ts:73`), comparada com o `fim` gravado dos outros itens via
  `intervalosSobrepoem` semiaberto (`motor/tempo.ts:74-81`). No painel, `servico.duracaoMin` é
  `item.duracaoMin` e `fim` é `instanteISO(item.fim)` (`montarReservaPainel.ts:44,49`).
- A reserva chega completa nos dois usos: `ListarReservasPainelService.ts:42-51` e
  `ListarImpactoExpedienteService.ts:57-60` fazem `include: { itens: true }` sem filtro. Não existe
  status por item (`schema.prisma:388-410`).
- A grade não dispara para desabilitado e mostra o `title` (`grade-horarios.tsx:50-51`).

## Achados

| # | Sev. | Achado | Tratamento |
|---|---|---|---|
| 1 | ajuste | Copiar o `algumApagado = some(desabilitado)` do agendar daria falso positivo no painel: o horário atual já é desabilitado e o `isPending` desabilita tudo. | `algumApagado` sai da colisão (C6, D2). |
| 2 | ajuste | C5/C6 morariam no `useMemo`, sem teste (o painel só testa lib). | Decoração extraída para `decorarHorariosReagendar`, testes T-g…T-j. |
| 3 | ajuste | Texto do toast do C7 indefinido. | Reusa `textoColisao` (o mesmo do título). |
| 4 | nota | Serviço excluído chega com nome `""` → "já tem  nesse horário". | C9: "outro serviço". |
| 5 | nota | A linha do "adiantar" fica órfã se todos os anteriores colidirem. | C10: condicionada a `algumDestacado`. |
| 6 | nota | No toque o `title` não aparece. | Registrado no C6: a linha é quem explica. |
| 7 | nota | R2 aceitável: o reagendar invalida as queries (`useReservas.ts:50`). | — |

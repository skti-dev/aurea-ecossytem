# Crítica — [0049] Atendimento simultâneo pelo link

- Data: 2026-11-12 (kickoff)
- Leitores independentes: api + contracts, painel, agendar (mandato de falsificar, com `arquivo:linha`)
- **Veredito: GO com ajustes** — confiança **alta**. Nenhuma premissa ❌; os ajustes foram aplicados no `plan.md`
  ("Ajustes da validação", AJ-1 a AJ-7), no `tasks.md` e nos riscos da `spec.md` (R-5 a R-7).

## Dimensões

| Dimensão | Resultado |
|---|---|
| Produto | Resolve o R1 da 0022 sem desfazer a 0022 para quem não liga: desligada é idêntica. Mesmo profissional nunca. |
| Direção cross-app | contracts (campo + `atendimentosConflitam`) → api → painel/agendar, a mesma função nos quatro lados. |
| Invariantes | Ver `invariantes-guard.md`: GO com ajustes (1 e 3), GO (2). |
| Padrões | Função pura no contrato como `faixasSobrepostas`/`faixasCobrem`; migration aditiva no padrão da 0032; UI no padrão da Config (Campo, diff, toast). |
| Escopo / tasks↔plano | Tasks cobrem o plano; faltavam testes que quebram (AJ-3, AJ-5, AJ-6) — incluídos. |
| Riscos / rollback | Migration aditiva; reverter deixa a coluna órfã; reservas sobrepostas seguem válidas (P4). |

## Premissas confirmadas (amostra)

- Config lida antes do conflito no hold (`CriarHoldService.ts:101` × `:178-190`); depois dele, motor, promoções, chave NX e
  `garantirOcupacaoLivre` são por profissional — nada recusa profissionais diferentes sobrepostos.
- Mesmo profissional sobreposto no carrinho: a regra intra-carrinho é a **única** barreira (motor e releitura não veem o
  carrinho) — por isso o teste da T5 e o AJ-1 são obrigatórios.
- Confirmar, pagar, prolongar e "no local" releem com `ignorar: { reservaId }` (`ConfirmarReservaService.ts:118-122`,
  `IniciarPagamentoService.ts:301-305`, `EscritorPagamentoReserva.ts:893`): o R-2 se confirma, sem overbooking.
- Único `reserva.create` é o do hold; não há reagendar no agendar; só dois serviços checam sobreposição intra-reserva.
- `AtualizarConfigService` grava `...dados` sem `pick`; nenhum teste lista as chaves da config.
- Painel: `ItemReservaPainel.profissional.id` existe; `GET/PUT /config` sem `ensurePapel`; `ReagendarPicker` em 2 telas,
  uma já com `useAgendamentoConfig`; a agenda tem coluna por profissional.
- Agendar: profissional sempre concreto no passo horário (`AgendarPage.tsx:751-753`); `AgendarPage` dentro do
  `PersonalizacaoProvider`; `algumApagado` só vem da colisão.

## Achados e destino

| # | Sev. | Achado | Destino |
|---|---|---|---|
| 1 | média | `personalizacao.http.spec.ts` e `personalizacao.spec.ts` quebram (fake sem `agendamentoConfig`, chaves exatas) | AJ-3 |
| 2 | média | `reagendarItem.spec.ts:279-295` ("sem config") quebra se a config subir inteira | AJ-2 (mesmo profissional antes da config) |
| 3 | média | Form da Config não usa defaults do contrato ⇒ diff fantasma "Não → Não" | AJ-5 |
| 4 | média | `useMemo` do `horariosDoDia` sem a opção/profissional nas dependências | AJ-7 |
| 5 | baixa | Fixture do `reagendar.spec.ts` não monta o mesmo profissional | AJ-6 |
| 6 | baixa | Comentários desatualizados (agendar, api) | AJ-2, AJ-7 |
| 7 | baixa | `PUT /config` de painel antigo zera a opção | R-5 (aceito) |
| 8 | baixa | Textos de colisão do painel; horário do mesmo profissional some em vez de apagar | R-7 (aceito) |
| 9 | baixa | Aviso ao dono usa `itens[0]` como primeiro horário (pré-existente, não é da 0049) | fora — registrado aqui |

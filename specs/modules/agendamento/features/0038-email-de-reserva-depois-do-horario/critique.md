# Crítica — [0038] E-mail de reserva depois do horário

- Veredito: **GO com ajustes** — confiança **alta**
- Leitor adversarial independente (api), 2026-10-10. Todos os ajustes incorporados na rodada 2 do spec/plan/tasks.

Premissas conferidas e que se sustentam: só o Processar consome o render (`ProcessarNotificacaoService.ts:93,141`);
nenhum outro caminho manda e-mail ao cliente sobre a reserva (`EnviarEmailService` só serve o core e o código de acesso,
`SolicitarCodigoConsumidorService.ts:40`); o reembolso entra pela mesma fila (`ReconciliarPagamentosService.ts:239`);
o status já é `confirmada` antes de todo `aoConfirmar` (`FinalizarPagamentoService.ts:287,301` → `:362`;
`confirmarReservaDoHold.ts:73`); reagendar exige reserva `confirmada` e slot livre do motor
(`ReagendarItemService.ts:114,167`); o painel não cria reserva retroativa.

| # | Severidade | Achado | Evidência | Incorporado |
|---|-----------|--------|-----------|-------------|
| CR1 | ajuste | O snapshot de caracterização compara o render inteiro; o campo `atendimento` muda os 15 casos | `notificacoes.caracterizacao.spec.ts:86-88` | T2: compara `{ destino, conteudo }`; o `.snap` não muda |
| CR2 | ajuste | Mocks avulsos do render sem `atendimento` quebrariam com TypeError (o `as Any` esconde do typecheck) | `notificacoes.spec.ts:409-411`, `:489` | T4: fábrica `renderOk` |
| CR3 | ajuste | Confirmação de última hora descartada: antecedência mínima padrão 0 h, hold de 5 min; quem confirma/paga com o horário iniciado ficaria sem confirmação e sem link | `contracts/.../agendamento/index.ts:309-314`, `CriarHoldService.ts:63`, `FinalizarPagamentoService.ts:283` | D2: confirmação/remarcação/cancelamento ancorados no **fim** do último item |
| CR4 | nota | O agendador usa o `Relogio` injetado; o Processar, `new Date()` | `AgendarNotificacaoService.ts:29,128` | T3: `Relogio` injetado (= G5) |
| CR5 | nota | `TipoCliente` é local ao Processar; importá-lo na regra criaria ciclo | `ProcessarNotificacaoService.ts:46` | T1: `TipoEventoNotificacao` |
| CR6 | nota | A fixture do render não tem `status` | `notificacoes.spec.ts:640-680` | T2 |
| CR7 | nota | O caso "aviso ao dono com atendimento passado ⇒ enviada" não prova nada (o ramo usa o `renderAviso`) | `ProcessarNotificacaoService.ts:107-127` | T4(e) reformulado |

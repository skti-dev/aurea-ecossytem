# Crítica — [0027] Corrida no reagendamento de itens da mesma reserva

- Data: 2026-09-25
- Leitores: um subagente independente (api: serviço, stores, rotas, notificações; painel: como o
  `409` novo chega), com mandato de falsificar.
- **Veredito: GO com ajustes (aplicados).** Confiança: alta.

## Dimensões

| Dimensão | Resultado |
|---|---|
| Produto | ✅ Fecha o #95: dois reagendamentos da mesma reserva não gravam sobreposição. |
| Direção cross-app | ✅ Só api; o painel mostra a mensagem do servidor e não re-tenta a mutation. |
| Invariantes | ✅ Ver `invariantes-guard.md`. |
| Padrões | ✅ Mesmo mecanismo e contrato da trava do slot (`HoldStore`, fail-closed, `409`). |
| Escopo / tasks↔plano | ✅ Depois dos ajustes (onde soltar, testes ampliados). |
| Riscos / rollback | ✅ R2 detalhado (lembretes), R3 (TTL) acrescentado. |

## Premissas

P1–P5 confirmadas.
- Só `ReagendarItemService.ts:130` muda horário de item; itens só nascem no hold, em reserva nova
  (`CriarHoldService.ts:216-233`); o fluxo 0017 usa a mesma rota.
- `RedisHoldStore.ts:101-104` é `SET PX NX`, `liberar` (`:110-118`) é compare-and-delete em Lua;
  Redis fora → rejeita em ~2 s (fail-closed real, sai como 500).
- Nenhuma chave `reagendar:` existe (as de hoje: `hold:`, `consumidor:entrar:`, `email:*:destino:`,
  `notif:*`, `bull:`).

## Achados

| # | Sev. | Achado | Tratamento |
|---|---|---|---|
| 1 | ajuste | R2 subestimado: o `aoReagendar` também **reprograma os lembretes**, e o worker não confere status — cancelada recebe "remarcado" e lembretes. | R2 reescrito; resíduo #129 com a saída barata (worker descartar se não `confirmada`). |
| 2 | ajuste | `liberar` que lança no `finally` troca sucesso por 500; a nova tentativa duplica o aviso. | C7: falha ao soltar é logada e engolida; o TTL limpa. Teste R-c3. |
| 3 | ajuste | Segurar a trava durante a notificação: a fila BullMQ (`maxRetriesPerRequest: null`) pode pendurar e trancar a reserva por 30 s. | Trava solta logo após a gravação (C7, D2). Teste R-c2. |
| 4 | nota | TTL de 30 s contra "ler → gravar". | R3. |
| 5 | ajuste | A rota é `POST …/reagendar`, não `PATCH`. | Corrigido na spec. |
| 6 | nota | Com a trava antes da leitura, 404/409 de validação também dependem do Redis. | Registrado no C6. Comentários antigos corrigidos na T1. |
| 7 | nota | R-a precisa iniciar B só depois de A chegar ao motor; R-b sequencial seria tautológico; R-c sem alguns desfechos; `LOCK_TTL_MS` não exportada. | R-a com `vi.waitFor`; R-b com Prisma com estado e a corrida real; R-c ampliado; R-f com literal. |
| 8 | nota | Branch 0026 aberta mexe na seção W do roadmap; #128 está na `fix/0019-…`. | Conflito só textual; T3 corrigida. |

# Invariantes-guard — [0038] E-mail de reserva depois do horário

- Veredito: **GO com ajustes** nas três invariantes (nenhum NO-GO). Leitor independente, 2026-10-10.

## 1. Isolamento por tenant — GO

A situação do atendimento sai da leitura que o render já faz (`RenderizarNotificacaoService.ts:131-134`,
`findFirst({ where: { id, tenantId }, include: { itens: true } })`). O job só carrega ids; nenhum instante vem do payload.

Cenário tentado: item de outro tenant pelo `include` (sem filtro por `tenantId` do item). Nenhum caminho da API grava
item com tenant diferente do da reserva (o hold grava os dois com o mesmo). Mesmo que existisse, o efeito seria só
`min`/`max` de `inicio` para decidir NÃO enviar — nenhum dado alheio entra no e-mail por esta feature. Assimetria
cosmética: `reprogramarLembretes` filtra os itens por `{ tenantId, reservaId }` (`AgendarNotificacaoService.ts:121-125`)
e o render não. → G1.

## 2. Entitlement — GO

Ordem dos portões preservada: tenant suspenso (`:101`) → ramo do dono, estrito, retorna antes (`:107-128`) → carve-out
(`:131-137`) → render → `sem_destino` → descarte (novo). O descarte só devolve "não enviar": nenhum caminho que hoje dá
`carve_out_expirada`/`sem_entitlement`/`tenant_suspenso` vira `enviada`.

## 3. Superfície / anti-abuso — GO

- Anônimo forçar descarte de e-mail alheio: exigiria mudar status/horário de reserva alheia — só pelo token (dono da
  reserva) ou pelo painel autenticado; reagendar exige slot livre agora (`ReagendarItemService.ts:34,190`). Cancelar não
  cala: o cancelamento não é descartado por status e o aviso ao dono segue.
- Multiplicar e-mails: o descarte é `return`, não erro — o BullMQ conclui sem retentativa; nenhuma marca liberada. Lembrete
  recriado tem `criadoEm` novo (desenho do #157).
- Contadores: descarte antes dos tetos só deixa de gastar.
- `agora`: relógio do processo, sem entrada externa (R1 declarado).
- Corrida "confirmação lê `hold`": não se sustenta — `aoConfirmar` roda depois do commit (`confirmarReservaDoHold.ts:73`,
  `FinalizarPagamentoService.ts:362`). → G2.

## Ajustes

| # | Ajuste | Incorporado |
|---|--------|-------------|
| G1 | T2 trava a única `findFirst({ id, tenantId })` sem consulta nova e que os instantes vêm de `reserva.itens`; comentário de que os itens vêm pela FK da reserva já filtrada | T2 |
| G2 | Premissa no plano: todo `aoConfirmar`/`aoReagendar` enfileira depois do commit; comentário em `descarteNoEnvio.ts` | plan (premissas), T1 |
| G3 | T4: o descarte devolve valor (não lança) e `tentarSegurar` não é chamado | T4 |
| G4 | Uma linha na docstring do Processar: o descarte vem depois da carve-out e do portão estrito e só reduz envios | T3 |
| G5 | Usar o `Relogio` injetado (como o `AgendarNotificacaoService`) no `agora` do Processar | plan D3, T3 |

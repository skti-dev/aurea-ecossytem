# [0027] Corrida no reagendamento de itens da mesma reserva

- Status: concluída
- Tipo: correção
- Eixo: module:agendamento
- Apps afetados: [x] api  [ ] painel  [ ] agendar  [ ] contracts  [ ] ui

> Item **#95** do roadmap (seção W). R3 da `agendamento/0022`.

## Problema / motivação

O `ReagendarItemService` checa se o novo horário do item cai em cima de **outro item da mesma
reserva** (0022, `409 ITEM_CONFLITA_NA_RESERVA`) sobre os itens que leu **no começo** da
requisição. A única trava é a do **slot** (`hold:<tenant>:<profissional>:<instante>`), que é por
profissional e instante.

Cenário: reserva com Corte (Ana, 9:00) e Barba (Bruno, 10:00). Dois operadores, ao mesmo tempo:
A move o Corte para 14:00; B move a Barba para 14:00. Os dois leem a reserva antes de qualquer
gravação, nenhum vê conflito, as travas de slot têm chaves diferentes (Ana ≠ Bruno) e as duas
gravações passam. O cliente fica em dois lugares às 14:00 — exatamente o que a 0022 proíbe.

## Resultado esperado (critérios de aceite)

- **C1.** Dois reagendamentos **da mesma reserva** nunca rodam a seção "ler itens → checar →
  gravar" ao mesmo tempo. O segundo que chega enquanto o primeiro está nela recebe
  `409 RESERVA_EM_ALTERACAO` ("Esta reserva está sendo alterada agora. Tente de novo em
  instantes.") e não grava nada.
- **C2.** A leitura da reserva e dos itens acontece **dentro** da trava: quem entra depois que o
  outro saiu enxerga a gravação dele (e aí recebe `ITEM_CONFLITA_NA_RESERVA`, se for o caso).
- **C3.** A trava é por `(tenant, reserva)`: reservas diferentes — do mesmo tenant ou não — seguem
  em paralelo como hoje.
- **C4.** A trava é liberada em **todo** desfecho (sucesso, 404, 409 de conflito/slot, erro na
  gravação) e tem prazo curto, para não trancar a reserva se o processo cair.
- **C5.** Fail-closed, como a trava do slot: store indisponível → a requisição falha, nunca grava
  sem trava.
- **C6.** O comportamento de um reagendamento sozinho não muda (todos os testes atuais da 0004,
  0022 e 0025 continuam verdes). Única diferença: com o Redis fora, também os desfechos que antes
  não tocavam a trava (404, `RESERVA_NAO_EDITAVEL`, `INICIO_INVALIDO`, `ITEM_CONFLITA_NA_RESERVA`)
  passam a falhar, porque a trava agora vem antes da leitura.
- **C7.** A trava cobre só "ler → checar → gravar". O aviso de remarcação e a releitura final
  ficam **fora** dela: uma fila de notificação lenta não tranca a reserva para os outros
  operadores. Falha ao soltar a trava depois de gravar é logada e não troca o desfecho (o prazo a
  limpa); senão um sucesso viraria 500 e a nova tentativa duplicaria o aviso.

## Escopo
- Dentro: `ReagendarItemService` + testes.
- Fora: transação/lock de linha no Postgres (ver D1 do plano); o cancelamento concorrente com o
  reagendamento (ver R2) — o painel e o agendar não mudam: o `409` novo chega como toast pela
  mensagem do servidor (`mensagemErro`) e não é re-tentado (mutations com `retry: 0`, `retry.ts:139+`).

## Invariantes (obrigatório — ver system/invariantes.md)
- **Isolamento por tenant:** a chave da trava carrega o `tenantId` da sessão; a leitura continua
  `findFirst({ id, tenantId })`. Um tenant não consegue trancar reserva de outro.
- **Entitlement:** inalterado (rota privada já sob `ensureEntitlement("agendamento")`).
- **Superfície:** privada. Fail-closed.

## Impacto por app
- api: `ReagendarItemService.ts`, `reagendarItem.spec.ts`.
- painel / agendar / contracts: nenhum.

## Contratos de API envolvidos
`POST /modules/agendamento/reservas/:reservaId/itens/:itemId/reagendar` (rota existente,
`routes.ts:368-379`): novo desfecho `409 RESERVA_EM_ALTERACAO`.

## Notificações (WhatsApp / e-mail)
Nenhuma mudança.

## Riscos / questões em aberto
- **R1.** O segundo operador recebe "tente de novo" em vez de esperar. Aceito: dois operadores
  movendo a mesma reserva no mesmo segundo é raro, e é o mesmo contrato do `SLOT_EM_HOLD`.
- **R2.** Cancelar a reserva enquanto um reagendamento dela está no meio: o reagendar já leu
  `confirmada` e grava o horário (inofensivo para a ocupação — `ReservasOcupadasProvider.ts:72-73`
  filtra por status), mas depois o `aoReagendar` enfileira o aviso de remarcação **e reprograma
  os lembretes** (`AgendarNotificacaoService.ts:43-46`), possivelmente depois de o `aoCancelar`
  tê-los removido. O worker não confere o status (`ProcessarNotificacaoService.ts:55-106`): o
  cliente recebe "remarcado" e lembretes de uma reserva cancelada. Os cancelamentos não tomam esta
  trava. Vira resíduo (#129); saída barata: o worker descartar lembrete/reagendamento de reserva
  que não esteja `confirmada`.
- **R3.** A trava expira em 30 s; se "ler → gravar" passar disso (banco degradado), ela deixa de
  proteger. Mesmo risco, e mesmo prazo, da trava do slot.

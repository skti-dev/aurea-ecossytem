# [0026] O reagendar do painel apaga os horários que colidem com a própria reserva

- Status: concluída
- Tipo: melhoria
- Eixo: module:agendamento
- Apps afetados: [ ] api  [x] painel  [ ] agendar  [ ] contracts  [ ] ui

> Item **#93** do roadmap (seção W). Resíduo da `agendamento/0022`.

## Problema / motivação

Desde a 0022 o servidor recusa mover um item para cima de **outro item da mesma reserva**
(`409 ITEM_CONFLITA_NA_RESERVA`, `ReagendarItemService.ts:77-90`): o cliente é uma pessoa só e
não está em dois lugares. O motor não enxerga isso quando o outro item é de outro profissional,
então o `ReagendarPicker` do painel **oferece** esses horários. O lojista escolhe, confirma o
resumo "de → para" e só aí o toast explica que não dá.

O agendar já resolve o mesmo caso no carrinho: os horários que colidem aparecem **apagados**,
com o motivo no título, e uma linha embaixo explica (`AgendarPage.tsx:143-155`, `:534-537`).

## Resultado esperado (critérios de aceite)

- **C1.** No `ReagendarPicker`, todo horário cujo intervalo `[início, início + duração do item)`
  sobrepõe **outro** item da mesma reserva (de qualquer profissional) aparece desabilitado, com o
  título "Este cliente já tem <serviço> nesse horário".
- **C2.** O próprio item não conta: movê-lo para um horário que só sobrepõe a posição atual dele
  continua possível (mesma regra do servidor).
- **C3.** Encostar não é sobrepor: começar exatamente quando outro item termina (ou terminar
  quando ele começa) continua habilitado.
- **C4.** A regra é a mesma do servidor: fim = início + `item.servico.duracaoMin` (a duração
  congelada, com acréscimos — 0025), comparação por instante (ms), intervalo semiaberto.
- **C5.** Um horário apagado nunca aparece como "adiantar" (destaque); a colisão prevalece.
- **C6.** Quando algum horário do dia está apagado, uma linha explica: "Os horários apagados
  coincidem com outro serviço desta reserva."
  O aviso vem **só da colisão**: o horário atual (desabilitado) e a trava durante o envio não o
  acendem. No toque o `title` não aparece; é esta linha que explica de fato.
- **C7.** Defesa no clique: se um horário que colide chegar ao `escolher` (não deveria — a grade
  não dispara para desabilitado), o picker mostra em toast "Este cliente já tem <serviço> nesse
  horário." e não pede confirmação nem chama a api.
- **C8.** Vale nos dois usos do picker: o detalhe da reserva e a resolução de conflitos de
  expediente (0017), que recebem a reserva completa.
- **C9.** Serviço com nome vazio (serviço excluído, `montarReservaPainel.ts:42`) vira "outro
  serviço" no texto.
- **C10.** A linha "Horários em destaque são mais cedo que o atual" só aparece se houver algum
  horário destacado de fato (todos os mais cedo podem estar apagados).

## Escopo
- Dentro: funções puras no painel (colisão + decoração dos horários) + uso no `ReagendarPicker` +
  testes das funções.
- Fora: mudar o servidor (continua sendo a barreira real); esconder dias inteiros cujos horários
  estão todos apagados (o agendar também não esconde — o dia continua marcado e a grade mostra os
  horários apagados); compartilhar a função com o agendar via contracts (ver R1).

## Invariantes (obrigatório — ver system/invariantes.md)
- **Isolamento por tenant:** inalterado. Nenhuma rota nova; a função lê só a `ReservaPainel` que a
  tela já tem, vinda de rota privada que resolve o tenant da sessão.
- **Entitlement:** inalterado; as rotas consumidas já passam por `ensureEntitlement("agendamento")`.
- **Superfície:** privada. É filtro de conveniência; o servidor continua recusando com 409.

## Impacto por app
- api / agendar / contracts / ui: nenhum.
- painel: `lib/reagendar.ts` (novo, puro) + `ReagendarPicker.tsx` + `lib/reagendar.spec.ts`.

## Contratos de API envolvidos
Nenhum novo. Consome `ReservaPainel.itens` (já carregado) e os slots de `horariosReagendar`.

## Notificações (WhatsApp / e-mail)
Nenhuma.

## Riscos / questões em aberto
- **R1.** A regra fica em três lugares (servidor, agendar, painel). É a mesma fórmula de uma
  linha, e o servidor é a barreira; mover para `@aurea/contracts` fica como possível resíduo se
  uma quarta tela precisar.
- **R2.** A reserva na tela pode estar desatualizada (outro operador moveu um item). O picker
  apaga pela versão que tem; o servidor decide pela atual. Não é pior que hoje.

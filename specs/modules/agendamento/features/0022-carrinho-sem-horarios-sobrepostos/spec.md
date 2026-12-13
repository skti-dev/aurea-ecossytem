# [0022] Carrinho sem horários sobrepostos

- Status: concluída
- Tipo: melhoria
- Eixo: module:agendamento
- Apps afetados: [x] api  [ ] painel  [x] agendar  [ ] contracts  [ ] ui

> Pedido do Augusto (2026-09-24): enquanto o consumidor monta o carrinho e escolhe o próximo
> serviço, a tela deve lembrar o que ele já escolheu ("você já tem {serviço} para DATA - HORA"),
> para ajudar a encaixar dois serviços perto um do outro. E serviços diferentes no mesmo horário
> devem ser bloqueados.

## Problema / motivação

1. **O consumidor escolhe o segundo serviço às cegas.** Depois de adicionar um item, o fluxo
   volta a serviço → profissional → horário (`AgendarPage.tsx:123-129`), e nenhum desses passos
   mostra o que já está no carrinho. O cabeçalho só diz "1 serviço no carrinho" (`Passos`,
   `:476-498`). Para marcar o corte logo depois da barba, a pessoa precisa lembrar o horário de
   cabeça.
2. **Dois serviços no mesmo horário passam, desde que com profissionais diferentes.** O servidor
   só recusa sobreposição dentro do carrinho quando o profissional é o mesmo
   (`CriarHoldService.ts:128-143`, condição `x.profissionalId === y.profissionalId`). Corte com a
   Ana às 14:00 e barba com o João às 14:00 viram uma reserva válida, com um cliente em dois
   lugares ao mesmo tempo.
3. **O agendar oferece horários que o servidor vai recusar.** Os slots vêm do banco, e o carrinho
   ainda não está gravado. Por isso o horário que a pessoa acabou de pôr no carrinho continua
   aparecendo livre para o mesmo profissional, e o erro (`409 CARRINHO_CONFLITANTE`) só aparece
   no "Finalizar", depois de todo o carrinho montado.
4. **O reagendamento pelo painel tem o mesmo buraco.** `ReagendarItemService` confere que o
   novo horário é um slot livre do profissional, excluindo o próprio item, mas não confere os
   **outros itens da mesma reserva** (`ReagendarItemService.ts:69-94`). O lojista pode mover a
   barba para cima do corte do mesmo cliente com outro profissional.

## Resultado esperado (critérios de aceite)

1. **C1 — lembrete do carrinho.** Com ao menos um item no carrinho, os passos **serviço,
   profissional e horário** mostram, acima da escolha, uma linha por item:
   "Você já tem **{nome do serviço}** para {dia} - {hora início} às {hora fim}", por exemplo
   "Você já tem **Corte** para sex., 10 de jul. - 14:00 às 14:30" (o dia no mesmo formato que o
   carrinho já usa). O passo "carrinho" não repete
   (ele já lista os itens), e o passo "dados" também não.
2. **C2 — horário que colide com o carrinho não é escolhível.** No passo horário, um slot que se
   sobrepõe a qualquer item do carrinho (de **qualquer** profissional) aparece **desabilitado**,
   com o título "Você já tem {serviço} nesse horário". Como o título não aparece no toque, abaixo
   da grade, quando algum horário do dia estiver apagado, aparece a linha "Os horários apagados
   coincidem com o que você já escolheu.". Encostar não é sobrepor: terminar às 14:30 e começar
   às 14:30 é permitido.
3. **C3 — o servidor recusa sobreposição no carrinho, qualquer que seja o profissional.**
   `POST …/reservas/hold` com dois itens sobrepostos devolve `409 CARRINHO_CONFLITANTE`, com a
   mensagem "Dois serviços do seu agendamento ficariam no mesmo horário.". Itens encostados
   passam.
4. **C4 — o reagendamento também recusa.** Mover um item para um horário que se sobrepõe a outro
   item **confirmado** da mesma reserva devolve `409 ITEM_CONFLITA_NA_RESERVA`, com a mensagem
   "Este cliente já tem outro serviço desta reserva nesse horário.". O painel já mostra a
   mensagem do servidor no toast (`lib/erros.ts`), então ele não muda. Uma sobreposição com outro
   item do **mesmo** profissional, que antes saía como `SLOT_INDISPONIVEL` (pelo motor), passa a
   sair com este código, que explica melhor.
5. **C5 — o texto do erro no agendar deixa de falar de "mesmo profissional".** A mensagem de
   `CARRINHO_CONFLITANTE` em `lib/format.ts` passa a dizer que dois serviços ficariam no mesmo
   horário.

## Escopo

- **Dentro:** `apps/agendar` (lembrete, slots desabilitados, texto do erro) e `apps/api` (regra
  do hold e do reagendamento, testes).
- **Fora:**
  - **Reservas anteriores do mesmo consumidor.** O agendar é anônimo, então não há como saber que
    a pessoa já tem outra reserva. A regra vale dentro do carrinho, e dentro da reserva no
    reagendamento.
  - **O painel desabilitar os horários conflitantes no `ReagendarPicker`.** O servidor recusa e o
    toast explica; mostrar antes é conveniência, e fica no roadmap.
  - **Intervalo (`buffer`) entre itens de profissionais diferentes.** A regra é de sobreposição do
    atendimento; o intervalo é do profissional, e o motor já o aplica para o mesmo profissional.

## Invariantes (obrigatório — ver system/invariantes.md)

- **Isolamento por tenant:** não muda. O hold continua lendo serviços por `{ id, tenantId }`; o
  reagendamento continua lendo a reserva por `{ id, tenantId }`, e a checagem nova usa os itens
  **dessa** reserva, já carregados. O lembrete e o bloqueio de slots no agendar usam só o estado
  local do carrinho.
- **Entitlement:** não muda. Nenhuma rota nova. Hold com `comEntitlement` e reagendamento no
  router privado com `ensureEntitlement`.
- **Superfície:** pública (hold) e privada (reagendar). A superfície pública fica **mais**
  estrita: uma regra a mais recusa um carrinho. Nenhum dado novo é exposto (o lembrete mostra ao
  consumidor só o que ele mesmo escolheu). Rate-limit inalterado.

## Impacto por app

- **api:** `CriarHoldService` (regra sem o profissional, mensagem), `ReagendarItemService`
  (checagem contra os outros itens da reserva), testes.
- **agendar:** `lib/carrinho.ts` (novo, puro, com teste), `AgendarPage.tsx` (lembrete e slots
  desabilitados), `lib/format.ts` (texto do erro).
- **contracts / painel / ui:** nada. O `HorarioSelecionavel` já tem `desabilitado` e `titulo`
  (`grade-horarios.tsx:5-14`).

## Contratos de API envolvidos

- `POST /modules/agendamento/public/:tenantSlug/reservas/hold`: mais um motivo de `409
  CARRINHO_CONFLITANTE`.
- `POST /modules/agendamento/reservas/:reservaId/itens/:itemId/reagendar` (privada): novo `409
  ITEM_CONFLITA_NA_RESERVA`.

Formas de entrada e saída não mudam.

## Notificações (WhatsApp / e-mail)

Nenhuma.

## Riscos / questões em aberto

- **R1 — atendimento simultâneo legítimo deixa de ser possível pelo link.** Manicure e pedicure
  ao mesmo tempo com duas profissionais, ou um responsável marcando o corte de dois filhos no
  mesmo horário, eram aceitos (por acaso) e passam a ser recusados. É o pedido do Augusto. Se um
  dia for preciso, cabe uma flag por tenant no molde de `permiteServicosRepetidos`.
- **R3 — corrida no reagendamento.** Dois operadores movendo, no mesmo instante, dois itens
  diferentes da mesma reserva com profissionais diferentes usam travas diferentes, e cada um lê
  os itens antes da mudança do outro. Os dois passam. Exige dois operadores ao mesmo tempo no
  mesmo cliente; aceito na v1.
- **R4 — carrinho dividido.** Duas reservas separadas, de um item cada, no mesmo horário com
  profissionais diferentes, continuam possíveis: o agendar é anônimo e a regra é por carrinho.
- **R2 — o texto usa o nome do serviço sem artigo** ("Você já tem Corte…"), porque o gênero do
  nome de cada serviço não é conhecido (a concordância da 0013 é do **rótulo**, "serviço",
  "procedimento"). "Você já tem um Corte" erraria em "Escova".

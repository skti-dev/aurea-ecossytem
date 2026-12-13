# [0049] Atendimento simultâneo pelo link (flag por estabelecimento)

- Status: concluída (kickoff de 2026-11-12: spec-critique e invariantes-guard GO com ajustes, aplicados no `plan.md`;
  testada no browser pelo Augusto e mergeada em `staging` em 2026-11-12)
- Tipo: melhoria
- Eixo: module:agendamento
- Apps afetados: [x] api  [x] painel  [x] agendar  [x] contracts  [ ] ui
- Origem: item **#94** do `specs/system/roadmap.md` (seção W), primeiro da **Trilha 2** (escolhida pelo Augusto em
  2026-11-12, depois de fechar o #155). Nasce do **R1 da `agendamento/0022`**. Número: `specs/modules/agendamento/features`
  termina na `0048`; nenhuma branch aberta fora da `staging`. **Regra do congelamento:** achado abaixo de severidade
  média vai para "Riscos aceitos".

## Problema / motivação

Desde a `agendamento/0022` o carrinho é de **uma pessoa**: dois serviços que se sobrepõem são recusados, qualquer que
seja o profissional (`CriarHoldService.ts:173-190`, `409 CARRINHO_CONFLITANTE`), e o agendar apaga os horários que
colidem com o carrinho (`AgendarPage.tsx:198-221`). O reagendamento pelo painel recusa do mesmo jeito
(`ReagendarItemService.ts:135-152`, `409 ITEM_CONFLITA_NA_RESERVA`), e o `ReagendarPicker` apaga antes (0026,
`lib/reagendar.ts`).

Isso fechou um buraco real (um cliente em dois lugares), mas também fechou casos **legítimos**:

- manicure e pedicure **ao mesmo tempo**, com duas profissionais (salão de beleza);
- um responsável marcando o corte de **dois filhos** no mesmo horário, com dois barbeiros;
- massagem a dois (casal), com duas terapeutas.

Hoje esses clientes precisam fazer duas reservas separadas (o que o R4 da 0022 deixa passar, por acaso) ou desistir.

## Decisões de produto (kickoff de 2026-11-12)

- **P1. Uma opção por estabelecimento, desligada por padrão.** "Permitir atendimentos ao mesmo tempo", na tela de
  Configurações do agendamento, ao lado de "Permitir o mesmo serviço mais de uma vez" (`permiteServicosRepetidos`, 0009),
  salva pelo mesmo botão. Desligada, tudo continua como na 0022. Quem nunca mexer não percebe nada.
- **P2. Ligada, o que passa é sobrepor com profissionais DIFERENTES.** O mesmo profissional nunca atende dois serviços
  ao mesmo tempo: dois itens do carrinho com o mesmo profissional em horários sobrepostos continuam recusados, com ou
  sem a opção. (É também o que a agenda do profissional já impõe fora do carrinho.)
- **P3. Vale no link e no reagendamento pelo painel.** Com a opção ligada, o lojista pode mover um item para cima de
  outro item da mesma reserva, desde que com outro profissional. A regra é lida **na hora** (do hold, do reagendar).
- **P4. Desligar não mexe no que já foi marcado.** As reservas sobrepostas feitas com a opção ligada continuam válidas.
  Reagendar um item delas depois de desligar segue a regra do momento (não pode cair em cima de outro item da reserva).
- **P5. Não é recurso de plano.** É uma regra de funcionamento do estabelecimento, como `permiteServicosRepetidos`, e
  vale em qualquer plano (Básico e Premium).
- **P6. O lembrete do carrinho fica.** "Você já tem **Corte** para sex., 10 de jul. - 14:00 às 14:30" (C1 da 0022) continua
  nos passos serviço, profissional e horário — com a opção ligada ele ajuda ainda mais a encaixar os dois juntos.

## Resultado esperado (critérios de aceite)

1. **C1 — a opção no painel.** Configurações → "Permitir atendimentos ao mesmo tempo", caixa "Deixar marcar serviços
   ao mesmo tempo com profissionais diferentes", com a dica em linguagem leiga ("Ex.: manicure e pedicure juntas, ou
   o corte de dois filhos no mesmo horário.") e a linha "Desligado, o cliente não marca dois serviços no mesmo horário.".
   Desligada por padrão. Mudar aparece no modal de confirmação de alterações ("Atendimentos ao mesmo tempo: Não → Sim"),
   e salvar mostra o toast de sempre.
2. **C2 — hold com a opção ligada.** `POST …/public/:tenantSlug/reservas/hold` com dois itens sobrepostos de
   profissionais **diferentes** cria o hold (cada item ainda passa pela revalidação do motor e pela trava da
   ocupação do seu profissional). Dois itens sobrepostos do **mesmo** profissional: `409 CARRINHO_CONFLITANTE`, como hoje.
3. **C3 — hold com a opção desligada.** Exatamente a 0022: qualquer sobreposição ⇒ `409 CARRINHO_CONFLITANTE`. Encostar
   (fim === início) passa nos dois casos.
4. **C4 — agendar com a opção ligada.** No passo horário, só fica apagado o horário que colide com um item do carrinho
   **do mesmo profissional** escolhido agora; o título e a linha "Os horários apagados coincidem com o que você já
   escolheu." continuam valendo para esse caso. Horário que só coincide com item de outro profissional fica escolhível.
   A defesa no clique (`adicionarItem`) segue a mesma regra.
5. **C5 — agendar com a opção desligada.** Exatamente a 0022 (apaga o que colide com qualquer item).
6. **C6 — reagendar com a opção ligada.** Mover um item para um horário sobreposto a outro item confirmado da mesma
   reserva **de outro profissional** passa (sujeito ao motor e à trava, como sempre). Do **mesmo** profissional:
   `409 ITEM_CONFLITA_NA_RESERVA`. No `ReagendarPicker` só fica apagado o que colide com item do mesmo profissional.
7. **C7 — reagendar com a opção desligada.** Exatamente a 0022/0026.
8. **C8 — exposição mínima.** O agendar fica sabendo da opção por **um booleano** a mais na personalização pública
   (`GET …/public/:tenantSlug/personalizacao`), `permiteAtendimentoSimultaneo`. Nada mais da config sai para o público.

## Escopo

- **Dentro:** `@aurea/contracts` (campo na config e na personalização pública, função pura da regra), `apps/api`
  (coluna + migration, hold, reagendar, personalização pública, testes), `apps/painel` (caixa na Config, diff do
  modal, `ReagendarPicker`), `apps/agendar` (horários apagados e defesa no clique).
- **Fora:**
  - **Nome de outra pessoa por item** ("corte do Pedro, corte do João"). A reserva continua com um consumidor só; a
    observação do item (0025) já serve para isso quando o lojista ligar uma opção com observação.
  - **"Duração total" do carrinho.** O agendar soma as durações (`Total (60 min)`); com itens simultâneos é a soma do
    tempo de serviço, não o tempo de relógio. Fica como está (R-3).
  - **Regra por serviço ou por par de serviços** ("manicure pode com pedicure, corte não pode com barba"). É por
    estabelecimento, como a opção do serviço repetido.
  - **Reservas separadas do mesmo consumidor** (R4 da 0022): continuam como estão.

## Invariantes (obrigatório — ver system/invariantes.md)

- **Isolamento por tenant:** a opção mora na `AgendamentoConfig` (PK = `tenantId`) e é lida pelo `ObterConfigService`
  com o `tenantId` do usuário (privado) ou do slug (público). A personalização pública lê a config por `{ tenantId }` do
  slug. O hold e o reagendar já leem serviços e reserva por `{ id, tenantId }`; a regra nova só compara ids de
  profissional que vieram dessas leituras (reagendar) ou do carrinho, que a revalidação por item confere contra o tenant
  (o motor recusa profissional de outro tenant).
- **Entitlement:** nenhuma rota nova. `PUT /config` e `GET /config` no roteador privado atrás do portão do módulo; o
  hold e a personalização pública com `comEntitlement`. Não é recurso de plano (P5): sem `portaoRecurso`.
- **Superfície:** pública (hold, personalização) e privada (config, reagendar). A pública fica **menos** estrita só para
  quem liga a opção, e só no que sobrepõe com profissionais diferentes; toda a revalidação por item, a trava da
  ocupação e os tetos de hold (0036) continuam. Exposição: um booleano de regra da tela, sem dado de ninguém.

## Impacto por app

- **contracts:** `permiteAtendimentoSimultaneo` em `AgendamentoConfigInput` (default `false`) e em
  `PersonalizacaoPublica`; função pura `atendimentosConflitam(a, b, permiteSimultaneo)` usada pelos três lados.
- **api:** coluna + migration; `configSelect`; `CriarHoldService` e `ReagendarItemService` pela função pura;
  `ObterPersonalizacaoPublicaService` com o booleano; testes.
- **painel:** `ConfigPage` (caixa + diff); `lib/reagendar.ts` e `ReagendarPicker` com a opção (via
  `useAgendamentoConfig`).
- **agendar:** `lib/carrinho.ts` (`itemQueColide` com profissional e a opção); `AgendarPage` lendo a opção da
  personalização.

## Contratos de API envolvidos

- `GET/PUT /modules/agendamento/config` (privadas): mais um campo booleano.
- `GET /modules/agendamento/public/:tenantSlug/personalizacao`: mais um campo booleano.
- `POST …/public/:tenantSlug/reservas/hold` e `POST /modules/agendamento/reservas/:reservaId/itens/:itemId/reagendar`:
  formas iguais; o `409` deixa de sair no caso P2 com a opção ligada.

## Notificações (WhatsApp / e-mail)

Nenhuma. Os e-mails já listam os itens um a um, com profissional e horário.

## Riscos / questões em aberto

- **R-1 — personalização em cache no agendar (até 5 min).** A `usePersonalizacao` tem `staleTime` de 5 min. Logo depois
  de o lojista mudar a opção, o agendar pode apagar um horário que já seria aceito (ligou) ou oferecer um que o servidor
  recusa (desligou — o `409 CARRINHO_CONFLITANTE` explica). O servidor é a barreira; aceito.
- **R-2 — opção mudada entre o hold e o "Finalizar".** O confirmar não refaz a regra do carrinho (só a ocupação de cada
  profissional). Um hold sobreposto feito com a opção ligada confirma mesmo se o lojista desligar no meio. Aceito: é a
  regra do momento do hold, e a ocupação real continua protegida.
- **R-3 — "Total (N min)" no agendar soma as durações.** Com itens simultâneos, não é o tempo de relógio. Fora (Escopo).
- **R-4 — a opção na personalização pública.** O tipo dela é "apresentacional"; um booleano de regra da tela a mais não
  expõe dado, mas muda o docstring. Alternativa descartada: um endpoint só para isso (mais uma rota pública, com
  rate-limit e gate) por um booleano. A opção já é descobrível hoje sem efeito colateral (dois itens sobrepostos, um
  com profissional inexistente: `409` desligada, `404` ligada, nada segurado), então expor não acrescenta informação.
- **R-5 — `PUT /config` de um painel antigo desliga a opção.** O `PUT /config` substitui a config inteira com os defaults
  do contrato (`AtualizarConfigService.ts:20-27`); uma aba aberta antes do deploy que salve sem o campo grava `false`. O
  mesmo risco que a 0032 aceitou para os avisos. Aceito; linha no `deploy.md`.
- **R-6 — um hold segura até 5 profissionais no mesmo instante.** Com a opção ligada, uma requisição anônima segura o
  salão inteiro (até `MAX_ITENS_CARRINHO`) por 5 min. É a mesma capacidade de 5 holds de 1 item, que já era possível
  (R4 da 0022): os tetos que limitam contam **slots** (`MAX_SLOTS_POR_IP` por /64 e /56, 0036), não requisições, e não
  mudam. Aceito.
- **R-7 — os textos de colisão do painel não dizem "mesmo profissional".** "Este cliente já tem X nesse horário" segue
  verdadeiro nos dois modos. E, no `ReagendarPicker`, o horário do mesmo profissional quase sempre some (o motor já o
  vê como ocupação) em vez de aparecer apagado. Aceito.
- **Restrição futura:** se a opção um dia virar recurso de plano, a pública não pode dar `402` (core/0039): teria de
  cair em silêncio pelo `recursoLiberado`, e o booleano exposto viraria oráculo de plano.

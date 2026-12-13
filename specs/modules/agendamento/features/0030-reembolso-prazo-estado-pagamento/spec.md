# [0030] Reembolso pelo prazo do lojista, estado do pagamento no painel e contestação visível

- Status: concluída (mergeada em staging em 2026-10-05; teste funcional do Augusto como cliente e como estabelecimento; fumaça F6 e F7 na conta de teste — resultados no `tasks.md`)
- Tipo: feature
- Eixo: module:agendamento
- Apps afetados: [x] api  [x] painel  [x] agendar  [x] contracts  [ ] ui
- Origem: épico **#18** do `specs/system/roadmap.md` (seção G), fatia **3 de 3** (**18c**). Fecha o épico. A 18a é a
  `core/0020` (conta de recebimento) e a 18b é a `agendamento/0029` (cobrar na reserva), as duas mergeadas em
  staging (a 0029 em 2026-10-05). Leva junto o **#136** (e-mail de pagamento devolvido) e o **#137** (contestação).

## Problema / motivação

A 0029 ligou o dinheiro: o cliente paga no ato da reserva, na conta do lojista, e o cancelamento **pelo lojista**
devolve tudo. Ficaram quatro buracos, todos declarados lá:

1. **O cliente não consegue cancelar uma reserva paga.** O servidor recusa com `409 RESERVA_PAGA`
   (`CancelarReservaPorTokenService.ts:44-50`) e a página manda falar com o estabelecimento. Foi uma trava de
   segurança (cancelar sem reembolso reteria o dinheiro sem caminho de volta), não uma regra de produto. A regra de
   produto é a **D6**: dentro do prazo do lojista volta o valor do serviço, a taxa de pagamento online não volta;
   fora do prazo, nada volta.
2. **O lojista não tem onde ver os pagamentos.** Só há o selo "Pago" na Agenda, a linha no detalhe da reserva e o
   aviso de reembolsos com falha. Não há lista, filtro nem histórico.
3. **Contestação (chargeback no cartão, MED no Pix) é invisível.** O Stripe tira o dinheiro do lojista (e cobra a
   tarifa da disputa) e a reserva continua "paga" no Aurea (risco 6 da 0029, #137).
4. **Quem fechou a aba não sabe que o dinheiro voltou.** O Stripe só manda recibo de reembolso para cobrança feita
   num *Customer* (P24 da 0029), e o Checkout é de convidado (#136).

⚠️ **Achado do kickoff:** o "prazo do lojista" da D6 **não existe** no sistema. O `AgendamentoConfig`
(`schema.prisma:310-331`) só tem antecedência mínima/máxima **de agendamento**; nenhuma regra limita quando o cliente
cancela, e o cancelamento por token aceita qualquer reserva não cancelada, a qualquer momento. Esta spec cria o
prazo.

## Decisões de produto herdadas (não reabrir)

- **D1** (o lojista é o vendedor oficial; tarifa, estorno e contestação são dele), **D2** (o cliente paga a taxa),
  **D5** (valor integral), **D6** (reembolso pelo prazo do lojista; o lojista cancelando, tudo volta) — roadmap #18.
- **G1** da 0029: cancelamento pelo **lojista** devolve também o 1% da plataforma. Fica como está.

## Decisões desta spec (default do kickoff, contestáveis no gate)

- **H1. O prazo é do lojista, em horas antes do atendimento.** Campo novo `prazoReembolsoHoras` na configuração do
  agendamento: **padrão 24 h**, de **0** ("até o horário do atendimento") a **720 h** (30 dias). Fica no card
  "Pagamento online" e, como o modo de cobrança, **só o dono** altera (dinheiro é decisão do dono, E6 da 0029). O
  `PUT /config` geral não toca nele.
- **H2. Vale o prazo que o cliente viu ao pagar.** O prazo é **gravado na sessão de pagamento** quando ela é criada e
  aparece na tela de pagamento ("Cancelando até 24 h antes, você recebe R$ 100,00 de volta; a taxa de pagamento online
  não volta"). Mudar o prazo depois **não** muda o direito de quem já pagou. Sessões da 0029 sem o carimbo usam o
  prazo atual da config. (O carimbo sai da oferta recalculada ao abrir a sessão; uma mudança do lojista nos minutos entre
  ver a oferta e ir ao Stripe vale a nova — declarado.)
- **H3. O prazo conta até o início do primeiro atendimento da reserva**, no relógio do servidor (a mesma âncora dos
  lembretes, `AgendarNotificacaoService.ts:83-88`). Dentro do prazo ⇔ `agora ≤ início − prazo`.
- **H4. Dentro do prazo volta o preço dos serviços** (`valorServicosCentavos`); a taxa de pagamento online fica. **Fora
  do prazo o cancelamento continua permitido**, sem devolução: o horário é liberado e o cliente confirma sabendo que
  nada volta. Reserva **não paga** segue como hoje (cancela a qualquer momento, sem prazo).
- **H5. O valor aparece antes e é o que acontece.** A página da reserva recebe do servidor a prévia do cancelamento
  (quanto volta, quanto fica, até quando vale). O pedido de cancelamento leva o valor que a tela mostrou, e o servidor
  **recusa** (`409 CONDICAO_DE_REEMBOLSO_MUDOU`; a página relê a prévia nova) se a conta dele der outro número — o prazo pode ter
  vencido entre abrir a página e clicar. O número do cliente **só é comparado**, nunca usado para mover dinheiro.
- **H6. O cancelamento pelo cliente não chama o Stripe.** Ele grava, numa transação, a reserva cancelada **e** o pedido
  de reembolso parcial; quem devolve é o job da 0029 (≤ 5 min), sob a exceção já declarada (`invariantes.md` §2:
  reembolso pelo job não reconfere a assinatura). Assim a rota continua na carve-out (o link do e-mail funciona por 90
  dias após o vencimento) e fora do grafo do Stripe (`cobranca.gate.spec.ts`). O cliente vê "devolução em andamento".
- **H7. Contestação é registrada e mostrada, não decidida.** Os eventos de disputa da conta conectada viram um registro
  ligado à sessão paga; o painel mostra "Contestado" com o prazo para responder e manda o lojista ao painel do Stripe
  dele (D1). A reserva **não** muda de status. Com contestação **aberta ou perdida**, nenhum reembolso automático é
  criado **nem executado** — inclusive um que já estava pendente (por saldo, até 85 dias): o dinheiro já está com o
  banco/cliente, e devolver de novo pagaria duas vezes. Cancelar segue possível, sem devolução, e a tela explica. Uma
  **consulta** do banco (pré-disputa, `warning_*`) **não** bloqueia: o reembolso a encerra sem tarifa. Disputa ganha reabre a
  devolução que ela travou; perdida a encerra.
- **H8. E-mail de "pagamento devolvido" sai quando a devolução se CONCLUI**, não quando é pedida: no cancelamento pelo
  cliente, no cancelamento pelo lojista e nos casos do E3 da 0029 (pagamento sem horário, sessão encerrada, valor
  divergente). Não sai para devolução espontânea que o lojista faz no Stripe numa reserva ativa (não sabemos o motivo)
  nem para a declaração manual "já devolvi" (sem prova). Um e-mail por sessão.
- **H9. Lista e histórico de pagamentos são do dono**, como os itens das pendências da 0029. Os demais papéis
  continuam vendo o selo "Pago" na Agenda e a linha do pagamento no detalhe, e passam a ver também o selo "Contestado".

## Decisões do gate (Augusto, 2026-10-05)

- **Q1 = (a): o 1% da plataforma NÃO volta** no reembolso parcial do cliente (`refund_application_fee: false`). H1–H9
  ficam como estão.

## Pergunta para o gate (do pedido)

- **Q1. O 1% da plataforma volta no reembolso parcial do cliente?** O Stripe devolve a tarifa da plataforma
  **proporcionalmente** num reembolso parcial com `refund_application_fee: true` (`stripe@22.5.0`,
  `Refunds.d.ts:467`), e a tarifa do Stripe **nunca** volta (F3 da 0029).
  Conta num serviço de R$ 100 no cartão (cliente pagou R$ 105,61; Stripe ficou com R$ 4,60; plataforma com R$ 1,00;
  lojista recebeu R$ 100,01):
  - **(a) não volta (recomendado).** `refund_application_fee: false`. O lojista devolve R$ 100,00 e fica com R$ 0,01;
    a plataforma fica com R$ 1,00; o cliente perde R$ 5,61 (a taxa). Coerente com a D6: a taxa que o cliente pagou
    **é** a soma da tarifa do Stripe com o 1%, e ela não volta para ninguém.
  - **(b) volta proporcional.** `true`: a plataforma devolve ~R$ 0,95 **ao lojista** (não ao cliente). O lojista fica
    com ~R$ 0,96 de um cancelamento; a plataforma, com ~R$ 0,05.
  - Em nenhum dos dois o cliente recebe mais que o preço (D6). G1 (cancelamento pelo lojista devolve o 1%) não muda.

## Resultado esperado (critérios de aceite)

### A) Prazo de devolução (painel)

1. O card "Pagamento online" de **Configurações do agendamento** ganha **"Devolução quando o cliente cancela"**: até
   quantas horas antes do atendimento o cliente recebe o valor do serviço de volta (padrão 24 h; 0 = até o horário).
   Salva junto com o modo, pelo mesmo botão e o mesmo modal de/para; só o **dono** altera, os demais leem.
2. O texto explica em linguagem leiga, com o exemplo de R$ 100: "dentro do prazo o cliente recebe R$ 100,00; a taxa de
   pagamento online (R$ 5,61 no cartão) não volta. Fora do prazo, nada volta. Se **você** cancelar, tudo volta."
3. O prazo é aceito entre 0 e 720 h, inteiro, conferido no servidor; o `PUT /config` geral não o altera.

### B) Antes de pagar (agendar)

4. A escolha do meio de pagamento (0029, critério 8) mostra a regra de devolução do estabelecimento, com o prazo e o
   valor que volta, calculados no servidor (vêm na oferta do hold).

### C) Cancelamento pelo cliente (página da reserva; Minhas reservas leva a ela)

5. Reserva paga e confirmada: a página mostra o botão **Cancelar** (hoje oculto) e, **antes de confirmar**, a prévia:
   - dentro do prazo: "Você recebe **R$ 100,00** de volta no cartão/Pix. A taxa de pagamento online (R$ 5,61) não é
     devolvida. Prazo para cancelar com devolução: até dd/mm às hh:mm.";
   - fora do prazo: "O prazo para devolução terminou em dd/mm às hh:mm. Se cancelar, **o valor não será devolvido**.";
   - pagamento contestado (H7): "Este pagamento está em contestação no seu banco ou cartão; a devolução segue por lá."
6. Confirmar cancela a reserva e, dentro do prazo, registra a devolução **na mesma transação**. A página passa a mostrar
   "Devolução em andamento" e, quando concluída, "Devolvido R$ 100,00 (a taxa não volta)".
7. Se a prévia do servidor mudou entre a página e o clique (H5), nada é gravado: o servidor responde `409
   CONDICAO_DE_REEMBOLSO_MUDOU`, a página relê a reserva (prévia nova), mostra e pede nova confirmação.
8. Pedido sem o valor confirmado numa reserva paga (agendar antigo em cache) ⇒ `409 REEMBOLSO_NAO_CONFIRMADO`, sem
   escrita. Pagamento **em andamento** continua `409 RESERVA_PAGA` como hoje.
9. Dois cliques, dois aparelhos ou o lojista cancelando ao mesmo tempo ⇒ uma única devolução e um único e-mail de
   cancelamento (transições condicionais).
10. A devolução é feita pelo job (H6): valor = preço dos serviços, tarifa da plataforma conforme **Q1**, chave de
    idempotência por sessão e tentativa (0029, T12), com as mesmas retentativas por saldo e o mesmo aviso de falha.
11. O cancelamento fora do prazo libera o horário e **não** cria devolução; o pagamento aparece como "Pago, sem
    devolução (cancelado fora do prazo)" para os dois lados. Cancelada com contestação aberta/perdida, aparece como
    "Contestado" (texto próprio), nunca como "fora do prazo". Em andamento, a página mostra o valor que **vai** voltar
    (R$ 100,00), não o total pago.
11a. Uma reserva paga cuja devolução o lojista já fez pelo Stripe (reserva ainda ativa) cancela como hoje, sem prévia.
11b. **Freio de operação:** uma configuração da api desliga o cancelamento de reserva paga pelo cliente (volta a resposta
    da 0029, "fale com o estabelecimento") — usada no deploy e numa emergência.

### D) Estado do pagamento no painel (só o dono, H9)

12. Menu novo **Pagamentos** (dentro do agendamento; no desktop uma aba do dono, no celular um link no topo da Agenda —
    o menu de baixo já está cheio; com a assinatura vencida some junto com a Agenda): lista dos pagamentos online, mais recentes primeiro, com cliente,
    data do atendimento, meio, total pago, valor devolvido, situação e selo de contestação; paginada.
13. Filtros: **Todos**, **Pagos**, **Devolvidos** (integral), **Devolvidos em parte**, **Devolução em andamento ou com
    falha**, **Contestados**. Filtro inválido ⇒ 400.
14. O detalhe da reserva paga ganha o **histórico** do pagamento, em ordem: tentativas de pagamento (meio, criada,
    paga, encerrada), devolução pedida (motivo em linguagem leiga, valor), concluída ou com falha, contestação aberta,
    atualizada e encerrada (com o resultado). Nenhum id do Stripe.
15. Os outros papéis não veem a lista nem o histórico (`403` no servidor; o menu não aparece), e veem os selos.

### E) Contestação (#137)

16. O endpoint Connect passa a receber `charge.dispute.created`, `charge.dispute.updated`, `charge.dispute.closed`,
    `charge.dispute.funds_withdrawn` e `charge.dispute.funds_reinstated`. Cada um relê a disputa no Stripe com o `acct_`
    da sessão e grava/atualiza o registro: valor, motivo (traduzido), situação, prazo para responder, encerramento e
    resultado.
17. Disputa de cobrança que não é nossa (o lojista vende por fora no mesmo Stripe) ⇒ nenhuma escrita e nenhuma chamada
    ao Stripe (busca no banco primeiro, como a 0029).
18. A Agenda mostra o selo **"Contestado"** no bloco e no detalhe (todos os papéis); o detalhe, para o dono, diz o que
    fazer: "O cliente contestou este pagamento no banco/cartão. Responda pelo painel do Stripe até dd/mm." Encerrada,
    mostra "ganha" ou "perdida".
19. Com disputa aberta ou perdida (H7), cancelar pelo lojista ou pelo cliente **não** cria devolução; o aviso antes de
    cancelar diz isso. Uma devolução que já estava pendente quando a disputa chegou **não é feita**: vai para o aviso de
    falha com o motivo "contestação"; se a disputa for ganha, a devolução volta a andar; se for perdida, o aviso some (o
    cliente já recebeu pelo banco). Consulta do banco (pré-disputa) não bloqueia.
20. O job da 0029 relê as disputas abertas cujo prazo passou (o evento pode não chegar), no mesmo molde da releitura
    das sessões.

### F) E-mail de pagamento devolvido (#136)

21. Quando uma devolução se conclui (H8), o cliente recebe um e-mail do estabelecimento (identidade visual da 0015, fila
    da 0006): valor devolvido, meio, o que não volta (a taxa, no cancelamento pelo cliente) e quanto tempo leva para
    aparecer (cartão: até 10 dias úteis na fatura; Pix: na conta de origem). Para o E3, o texto explica que o horário
    não pôde ser confirmado.
22. O destino é o e-mail gravado no pagamento (o E3 nunca chegou a gravar os dados na reserva). Nenhum texto digitado
    pelo cliente entra no corpo (regra da 0021). Valem o freio de tenant suspenso, a carve-out de 90 dias e os tetos por
    destino e por estabelecimento da 0006.
23. Um e-mail por sessão devolvida, mesmo com a conclusão chegando por dois caminhos (job e webhook).

### G) Segurança

24. **Superfície pública:** a prévia sai na leitura por token (carve-out, como hoje); o cancelamento segue com o
    limitador de criação, o token como **única** autoridade, corpo zod estrito com o valor confirmado, e nenhuma rota
    nova pública. Nenhum id do Stripe, nenhum dado de outra reserva.
25. **Entitlement:** as rotas novas do painel (lista, histórico) ficam no router do módulo, atrás de
    `ensureEntitlement("agendamento")`, com `ensurePapel("owner")`. O `cobranca.gate.spec.ts` ganha as rotas novas que
    leem pagamento e a prova de que o cancelamento por token e a leitura por token **continuam** sem alcançar o
    `StripeClient`.
26. **Webhook:** o tenant sai da conta conectada (`event.account`, 0020); a disputa é achada no banco pelo
    `payment_intent` (pré-filtro) da sessão daquele tenant e daquela conta; a releitura confere que a disputa é **da
    mesma cobrança**. `metadata` nunca é lida.

## Escopo

- **Dentro:**
  - `prazoReembolsoHoras` (coluna, contrato, rota do dono, card) e o carimbo do prazo na sessão;
  - prévia do cancelamento na leitura por token (Minhas reservas já abre a página do token, `MinhasReservasPage.tsx:217`);
    cancelamento por token com devolução parcial;
  - reembolso parcial no job (valor e tarifa da plataforma por sessão), motivo novo `cancelada_pelo_cliente`;
  - contestação: tabela, cinco eventos no webhook Connect, releitura no job, selos e textos no painel;
  - lista de pagamentos com filtros e histórico na reserva (painel, só o dono);
  - e-mail de pagamento devolvido;
  - estados novos do resumo do pagamento ("devolvido em parte", "sem devolução", contestação);
  - fumaça F6 (reembolso parcial com e sem `refund_application_fee`) e F7 (disputa de teste);
  - testes (regras, invariantes, gates, HTTP).
- **Fora:**
  - **#138** (disjuntor mais esperto), **#139** (Pix sem link — depende da F4), **#140** (tarifa por conta): sem motivo
    para puxar; nenhum deles toca o fluxo desta fatia;
  - responder a contestação pelo Aurea (enviar evidências) — é no Stripe do lojista (D1);
  - devolução "de cortesia" pelo painel fora do prazo (o lojista pode cancelar ele mesmo, e aí tudo volta; ou devolver
    pelo Stripe) — roadmap;
  - direito de devolução integral quando o **lojista** remarcou para dentro do prazo (ver risco 3) — roadmap;
  - reagendamento pelo cliente (não existe); sinal (D5);
  - mudar o e-mail de cancelamento para falar de dinheiro (o e-mail de devolução cobre).

## Invariantes (obrigatório — ver system/invariantes.md)

### 1. Isolamento por tenant

- `ContestacaoPagamento` nasce com `tenantId` + índice, escrita **só** pelo escritor único (o gate
  `pagamentoWriters.gate.spec.ts` passa a cobrir as três tabelas), com `tenantId` e o estado de origem no `where`.
- Cancelamento por token: reserva por `{ tenantId, token }` (como hoje); pagamento e sessão por `{ reservaId, tenantId }`
  e `{ id, tenantId }`; a transição reserva + sessão é uma `$transaction` condicional.
- Webhook de disputa: tenant ← `ContaRecebimento` por `event.account`; sessão ← `{ tenantId, stripeContaId, paymentIntentId
  }` com o `payment_intent` do corpo **só como pré-filtro**; achou ⇒ relê a disputa com o `acct_` da sessão e confere
  `payment_intent` relido = o da sessão. Não achou ⇒ nada.
- Lista e histórico: `withTenant` ← `req.user`; toda leitura por `tenantId`, inclusive cada salto (sessão → pagamento →
  reserva → itens), como as pendências da 0029.
- E-mail: o job carrega `{ tenantId, reservaId, tipo }`; o render relê pagamento e sessão por `tenantId`.
- Job: a releitura de disputas entra na varredura de sistema já declarada (seleciona só `{ id, tenantId }`).

### 2. Entitlement

- Rotas privadas novas no router do módulo (`ensureEntitlement`) + `ensurePapel("owner")`.
- O cancelamento por token **fica na carve-out** e continua sem alcançar o Stripe (H6); quem move o dinheiro é o job,
  sob a exceção já declarada. Consequência: com a assinatura vencida (dentro dos 90 dias), o cliente ainda cancela e
  recebe de volta — é devolver dinheiro dele, não cobrança nova.
- O webhook de disputa não reconfere a assinatura (só registra o que o Stripe já fez).

### 3. Superfície pública endurecida

- Nenhuma rota pública nova. O `POST …/token/:token/cancelar` ganha corpo `{ reembolsoEsperadoCentavos? }` estrito
  (inteiro ≥ 0, teto), mantém `rateLimitPublicoCriacao`, o token de formato exato (0021) e o 404 indistinto.
- A prévia sai **só** na leitura por token (quem já tem o token), sem id do Stripe e sem dado de outra reserva.
- Anti-abuso: o valor do cliente nunca move dinheiro (só é comparado); a devolução é limitada ao preço gravado; uma
  devolução por sessão (transição condicional `paga ⇒ reembolso_pendente`).

## Impacto por app

- **contracts:** `prazoReembolsoHoras` (config de saída e `DefinirPagamentoOnlineInput`), prévia do cancelamento
  (`PreviaCancelamento`) em `ReservaPublica`, `CancelarReservaPorTokenInput`, situações novas do
  `PagamentoResumo` (+ `valorDevolvidoCentavos`, `contestacao`), `OfertaPagamento` com a regra de devolução,
  `ListarPagamentosQuery`/`PaginaPagamentos`, `HistoricoPagamento`, `TipoEventoNotificacao` + `reembolso`, códigos de
  erro novos.
- **api:** migration aditiva · escritor (métodos novos + 3ª tabela) · `CancelarReservaPorTokenService` · prévia ·
  `ReembolsarSessaoService` parcial · processador de disputas no webhook Connect · job (disputas) · lista e histórico ·
  notificação `reembolso` · `.env.example` (eventos) · fumaça F6/F7 · testes.
- **painel:** campo do prazo no card, página **Pagamentos** (menu, filtros, paginação), histórico no detalhe, selo
  "Contestado", textos de cancelamento com disputa.
- **agendar:** prévia e confirmação do cancelamento pago (página do token e Minhas reservas), regra de devolução na
  escolha do meio, estados novos do pagamento, mensagens dos códigos novos.

## Contratos de API envolvidos

- **Alterado:** `GET public/:slug/reservas/token/:token` ⇒ `cancelamento: PreviaCancelamento | null`; esta rota e as de
  Minhas reservas ⇒ estados novos do `pagamento`.
- **Alterado:** `POST public/:slug/reservas/token/:token/cancelar` ⇒ corpo `{ reembolsoEsperadoCentavos? }`; `409
  CONDICAO_DE_REEMBOLSO_MUDOU`, `409 REEMBOLSO_NAO_CONFIRMADO`; deixa de responder `RESERVA_PAGA` para
  reserva paga e confirmada.
- **Alterado:** `POST public/:slug/reservas/hold` ⇒ `pagamento.devolucao: { prazoHoras, valorCentavos }`.
- **Alterado:** `GET/PUT /modules/agendamento/config/pagamento-online` (e `GET /config`) ⇒ `prazoReembolsoHoras`.
- **Novo:** `GET /modules/agendamento/pagamentos?filtro=&pagina=` (owner) ⇒ `PaginaPagamentos`.
- **Novo:** `GET /modules/agendamento/reservas/:reservaId/pagamento/historico` (owner) ⇒ `HistoricoPagamento`.
- **Alterado:** `ReservaPainel.pagamento` ⇒ situações novas + `contestacao`.
- **Webhook Connect:** + `charge.dispute.created|updated|closed|funds_withdrawn|funds_reinstated`.

## Notificações (WhatsApp / e-mail)

- **Novo** evento `reembolso` ("Pagamento devolvido"), H8 e critérios 21–23.
- Cancelamento pelo cliente de reserva confirmada: o `aoCancelar` de hoje (uma vez, pela transição condicional).
- Contestação: nenhum e-mail (o Stripe avisa o lojista por e-mail dele; o painel mostra).

## Riscos / questões em aberto

1. **Premissas do Stripe não verificáveis pelo repositório:** reembolso parcial de Pix (sem Pix na conta de teste, como
   a F4), id de disputa de Pix/MED, recusa de reembolso em cobrança contestada. Fumaça F6/F7 e degradação declarada no
   `plan.md`.
2. **Deploy conjunto.** Os enums novos do resumo quebram um agendar/painel antigo que faça `parse` estrito do enum:
   api, painel e agendar sobem juntos (deploy manual, como a 0029). O plano trata a leitura tolerante onde couber.
3. **Remarcação pelo lojista encurta o prazo do cliente.** Se o lojista remarca para mais perto, o prazo (H3, âncora no
   início atual) pode vencer. Mitigação desta fatia: o cliente fala com o lojista, que cancela com devolução integral
   (G1). Regra automática fica no roadmap.
4. **Devolução fora do prazo é decisão do lojista.** Sem botão de cortesia nesta fatia (Fora).
5. **Contestação aberta DEPOIS de uma devolução já concluída** (o cliente recebe duas vezes) é problema do Stripe e do
   banco; o histórico mostra as duas coisas para o lojista contestar. O que **nós** disparamos é travado (H7).
6. **O 1% numa contestação perdida fica com a plataforma**: o Stripe tira do lojista o valor e a tarifa da disputa, e a
   tarifa da plataforma não volta sozinha. Coerente com D1; mudar é decisão de produto (fora).
7. **Pix e os 90 dias de reembolso do Stripe**: já cobertos pelo E5 da 0029 (Pix só para atendimento a ≤ 80 dias).
8. **Deploy e rollback**: sem sobreposição de instâncias (a antiga reembolsaria integral um pedido parcial) e sem reverter
   só o código depois da migration (o Prisma antigo não lê o motivo novo); o freio 11b cobre os dois. Roteiro no `plan.md`.

# [0029] Cobrar o pagamento na reserva (pagamento online, cartão e Pix)

- Status: concluída (mergeada em staging em 2026-10-05; teste funcional do Augusto com cartão; fumaça F1, F2, F3 e F5 na conta de teste — a F4 fica com o #139, sem Pix na conta. Resultados no `tasks.md`)
- Tipo: feature
- Eixo: module:agendamento
- Apps afetados: [x] api  [x] painel  [x] agendar  [x] contracts  [ ] ui
- Origem: épico **#18** do `specs/system/roadmap.md` (seção G), fatia **2 de 3** (**18b**). A 18a é a
  `core/0020` (conta de recebimento, mergeada em staging em 2026-09-25); a 18c será a `agendamento/0030`.

## Problema / motivação

A 0020 entregou a **conta de recebimento**: o lojista conecta uma conta Stripe própria, com painel
completo, e o nosso banco sabe se ela pode cobrar (`podeCobrar`) e se o Pix está ativo (`pixAtivo`).
Nenhum centavo se move ainda. O consumidor-final continua reservando e pagando no local, e o lojista
não tem como exigir o pagamento antecipado de quem costuma faltar.

Esta spec liga o dinheiro: o cliente final **paga no ato da reserva**, com cartão ou Pix, numa página
hospedada pelo Stripe, e o dinheiro cai **na conta do lojista** (ele é o vendedor oficial, D1), com
**1%** para a SeabraTech. A reserva só é confirmada quando o pagamento se confirma.

O modelo de hoje não comporta isso sem mudanças estruturais, e elas são o grosso desta spec:

- a reserva só conhece `hold | confirmada | cancelada`, e o hold dura **5 min** (`CriarHoldService.ts:51`),
  menos que o **mínimo de 30 min** de uma sessão de Checkout do Stripe;
- a confirmação acontece **na requisição do cliente** (`/confirmar`); com pagamento, ela passa a
  acontecer **no servidor**, quando o Stripe avisa (webhook) ou quando nós perguntamos (releitura);
- o total **não é gravado** (é a soma dos snapshots de `ReservaServico.valorCentavos`), e nenhum
  cancelamento (`CancelarReservaPorTokenService`, `CancelarReservaPainelService`) sabe de dinheiro.

## Decisões de produto herdadas (D1–D8, do Augusto, no kickoff do #18 — não reabrir)

- **D1.** O lojista é o vendedor oficial: **cobrança direta** na conta conectada, com
  `application_fee` para a plataforma. Tarifa, estorno e contestação são do lojista.
- **D2.** O cliente paga as taxas, **exatas por meio**: preço + uma linha **"taxa de pagamento online"**
  que cobre a tarifa do Stripe daquele meio e o 1% da plataforma. O lojista recebe o preço cheio.
- **D3.** Cartão e Pix.
- **D4.** O lojista escolhe: **desligado**, **opcional** (o cliente escolhe pagar agora ou no local) ou
  **obrigatório**.
- **D5.** Valor integral (sem sinal).
- **D6.** Cancelamento **pelo lojista** reembolsa sempre, integralmente (entra aqui). O reembolso pelo
  prazo do lojista quando **o cliente** cancela é a 18c.
- **D7.** Todos os planos.
- **D8.** Plataforma brasileira.

## Decisões do gate (Augusto, 2026-09-25)

- **G1. Sim:** reserva paga cancelada pelo **lojista** ⇒ o reembolso devolve também o 1% da plataforma
  (`refund_application_fee: true` em todos os motivos). O lojista perde só a tarifa do Stripe.
- **G2. Aceito como risco declarado:** o DoS residual do disjuntor por estabelecimento no modo obrigatório
  (risco 1). O refinamento proposto pelo `invariantes-guard` (recusar só os grupos de IP que já abriram sessões)
  vai para o roadmap.
- E1–E7 abaixo ficam como estão.

## Decisões desta spec (tomadas com default, contestáveis no gate)

- **E1. Quem absorve a diferença de tarifa.** A taxa é calculada pela **tabela padrão do Stripe
  Brasil** (cartão nacional 3,99% + R$ 0,39; Pix 1,19%, conferida em 2026-09-25), gravada como
  constante versionada. Como a conta é do lojista, a tarifa real pode diferir (cartão internacional,
  tarifa negociada, impostos sobre a tarifa). **A diferença é do lojista**, para mais ou para menos, e
  a tela de configuração diz isso. O cliente vê sempre o valor exato que vai pagar, calculado no
  servidor. O 1% da plataforma é sobre o **preço** (o que o lojista vende).
- **E2. A reserva fica segura enquanto o cliente paga, com prazo absoluto.** Ao escolher pagar agora,
  o hold é prolongado para cobrir a sessão do Stripe (31 min, o mínimo aceito é 30) **mais** a janela
  do QR do Pix (10 min) e uma margem. Trocar de meio ou tentar de novo abre uma sessão nova, **no
  máximo 3 por reserva**, e **nenhuma** prolonga o hold além de **75 min** desde a primeira ida ao
  pagamento. Esgotado, o cliente recomeça a reserva.
- **E3. Pagamento que chega sem horário.** Se o pagamento se confirmar depois de a reserva ter
  expirado **e** o horário ter sido tomado por outra pessoa, o valor é **devolvido integralmente e
  automaticamente** (inclusive a taxa e o 1% da plataforma). Com os prazos de E2 isso é raro (só com
  atraso anormal do Stripe). ⚠️ O Stripe **não devolve a tarifa dele** num reembolso: nesse caso raro o
  lojista perde a tarifa (é a conta dele, D1). O mesmo vale para qualquer pagamento que chegue a uma
  sessão já encerrada ou substituída, ou com o estabelecimento **suspenso** pela SeabraTech: devolvido,
  nunca retido. A conferência do horário é a mesma do agendamento normal: se o pagamento tardio cair
  dentro da antecedência mínima do lojista, ele também é devolvido.
- **E4. Sem conta que possa cobrar, o link não para.** Se a conta de recebimento deixar de poder
  cobrar (pendência no Stripe, desconexão), a cobrança **cai para "no local"** até voltar, mesmo com o
  modo obrigatório, e o painel avisa o lojista. Parar a agenda por um problema do Stripe seria pior.
- **E5. Pix só quando o reembolso cabe.** O Stripe só reembolsa Pix até **90 dias** e aceita de
  **R$ 0,50 a R$ 3.000** por transação. O Pix só é oferecido com `pixAtivo`, total nesses limites e o
  último atendimento da reserva a **no máximo 80 dias**. Fora disso, só cartão. ⚠️ No Brasil o Pix do
  Stripe é **por convite** (stripe.com/br/pricing): a maioria dos lojistas terá só cartão no começo, e o
  fluxo degrada para isso sem mudança.
- **E6. Só o dono muda o modo de cobrança** (dinheiro é decisão do dono, como na 0020). Cancelar uma
  reserva paga continua aberto a todos os papéis, como cancelar qualquer reserva hoje; o aviso de
  reembolso aparece antes.
- **E7. Reagendar uma reserva paga pelo painel continua permitido**: o dinheiro fica, o serviço é o
  mesmo, o preço não muda.

## Resultado esperado (critérios de aceite)

### A) Configuração (painel)

1. Em **Configurações do agendamento**, o card "Pagamento online" (hoje "em breve") passa a ter a
   escolha **Desligado / Opcional / Obrigatório**, com salvar próprio e confirmação de/para. Só o
   **dono** altera; os outros papéis veem o modo atual e "peça ao responsável pela conta".
2. Ligar (opcional ou obrigatório) **exige** a conta de recebimento com `podeCobrar` verdadeiro,
   conferido **no servidor** na hora de salvar. Sem ela, as duas opções aparecem desabilitadas com o
   motivo e o link para Recebimentos, e o servidor recusa com `409 CONTA_RECEBIMENTO_INDISPONIVEL`.
3. **Desligar é sempre permitido**, inclusive com a conta suspensa.
4. O card mostra, em linguagem leiga, **quanto o cliente paga** num exemplo (serviço de R$ 100 ⇒
   cartão R$ 105,61, Pix R$ 102,22, **você recebe R$ 100**), calculado pela **mesma** função do servidor,
   e a frase de E1.
5. Com o modo ligado e a conta sem poder cobrar (E4), o card avisa: "o pagamento online está suspenso;
   seus clientes pagam no local até a conta voltar". A tela de Recebimentos (fora do paywall, 0020)
   **não** consulta a configuração do agendamento: ela diz, sem saber o modo, "se o pagamento online
   estiver ligado, seus clientes pagam no local até a conta voltar".
6. Salvar o modo **não** descarta edições não salvas do formulário de configuração.

### B) Reserva com pagamento (agendar)

7. Depois dos dados do cliente, com o modo **opcional**, o cliente escolhe entre **pagar no local**,
   **pagar agora com cartão** e **pagar agora com Pix** (quando disponível, E5). Com **obrigatório**,
   só os dois últimos. Com o modo desligado, ou sem conta que possa cobrar (E4), ou com total zero, o
   fluxo é o de hoje, sem nenhuma mudança visível.
8. Cada opção de pagar agora mostra **preço + taxa de pagamento online = total**, com os valores
   **vindos do servidor**. O front nunca calcula taxa.
9. "Pagar agora" leva à **página hospedada do Stripe** (Checkout), restrita ao meio escolhido, com
   duas linhas: os serviços e a "Taxa de pagamento online". Cartão **sem parcelamento** (D5 e taxa
   exata).
10. A reserva fica segura durante o pagamento (E2). O "voltar" do Stripe **e** o "voltar" do
    navegador levam a uma tela de retorno com: tentar de novo, trocar o meio, ou (no modo opcional)
    pagar no local. Trocar de meio ou escolher o local **encerra** a sessão anterior no Stripe antes;
    se o Stripe não confirmar o encerramento, nada novo é criado (erro claro, tentar de novo).
11. Se, na hora de pagar, a **conta** deixar de poder cobrar (E4 — estado conhecido pelo servidor), a
    tela oferece **"confirmar e pagar no local"**, também no modo obrigatório. Um erro passageiro (Stripe
    fora, muitas tentativas) oferece só **"tentar de novo"** no modo obrigatório — e "tentar de novo" ou
    "pagar no local" no opcional. O modo obrigatório **nunca** é dispensado por um erro que o cliente viu:
    senão provocar o erro viraria um jeito de não pagar.
12. Quando o pagamento se confirma, a reserva vira **confirmada**, o e-mail de confirmação sai como
    hoje, e o cliente é levado à página da reserva (a do token), que mostra **"Pago online"** com o meio
    e o total ("inclui a taxa de pagamento online").
13. **A confirmação não depende só do webhook** (lição da 0013/0020): a tela de retorno pergunta ao
    servidor, e o servidor, se o pagamento ainda estiver em aberto, **relê no Stripe** (com cooldown).
    Um job periódico fecha o que ninguém perguntou: pagamento feito e não avisado, sessão vencida, Pix
    não pago, reembolso pendente.
14. **Pix**: o cliente gera o QR na página do Stripe e paga no app do banco, em até 10 min. A tela de
    retorno diz "aguardando a confirmação do Pix", mostra o link das instruções do Stripe quando houver,
    e depois de 10 min diz "a confirmação chega no seu e-mail" com um botão "verificar de novo".
15. Pagamento recusado, sessão vencida ou Pix não pago ⇒ a reserva **não** é confirmada e o horário
    volta a ficar livre. A tela explica e oferece recomeçar.
16. Pagamento que chega sem horário ou numa sessão encerrada (E3) ⇒ reembolso integral automático, e
    a tela de retorno diz "o valor foi devolvido".

### C) Cancelamento e reembolso

17. **Cancelada pelo lojista** (painel: detalhe da reserva **e** folha de conflitos de expediente) uma
    reserva paga ⇒ **reembolso integral automático** do total pago (preço + taxa). O aviso vem **antes**
    ("o cliente pagou R$ X online; cancelar devolve o valor integral pelo Stripe") e, depois, diz se o
    reembolso foi feito, está em andamento, ou precisa ser feito pelo painel do Stripe.
18. O pedido de reembolso é gravado **junto** com o cancelamento, antes de chamar o Stripe, e é
    **retentado** até dar certo (inclusive quando o Stripe recusa por saldo ainda indisponível, o que
    é comum logo depois do pagamento). Um duplo clique não gera dois reembolsos, e um reembolso feito
    pelo lojista direto no Stripe é reconhecido.
19. Cancelar pelo painel uma reserva **ainda em pagamento** encerra a sessão no Stripe; se o cliente
    pagar mesmo assim, o valor volta (E3).
20. **Cancelada pelo cliente** (página do token) uma reserva paga ⇒ **bloqueado até a 18c**: o servidor
    recusa com `409 RESERVA_PAGA`, e a página não oferece o botão; mostra "Esta reserva foi paga online.
    Para cancelar, fale com o estabelecimento".
21. A página do token e "Minhas reservas" mostram o estado do pagamento (**pago**, **reembolso em
    andamento**, **reembolsado**).
22. **Agenda do painel:** a reserva paga tem um selo "Pago" no bloco e, no detalhe, a linha "Pago
    online · R$ X · cartão/Pix". Reembolsos que o Stripe não conseguiu fazer aparecem num **aviso na
    Agenda** ("N reembolsos precisam ser feitos pelo seu painel do Stripe"). O **dono** vê a lista (cliente,
    data, valor, motivo) e marca cada um como "já devolvi pelo Stripe". Com a conta acessível, o sistema
    **confere** a devolução no Stripe antes de aceitar; com a conta desconectada (o Stripe não nos avisa
    mais), fica registrada a declaração do dono, e ela não move dinheiro da plataforma. A lista de pagamentos e o histórico completo são da 18c.

### D) Segurança e as regras herdadas da 0020

23. **Dois portões (herdado a):** toda rota que cria, consulta ou encerra cobrança passa por
    `ensureEntitlement("agendamento")` **e** confere a conta de recebimento no servidor. Travado por
    **gate estrutural** com a lista exata dessas rotas e por **teste HTTP**: "conta ativa + assinatura
    vencida ⇒ 402".
24. **Pix só com `pixAtivo` (herdado b)**, lido do nosso banco no hold e na criação da cobrança.
25. **Conta inacessível (herdado c):** se o Stripe recusar a cobrança por conta inacessível, a api
    aciona a releitura da 0020 (que confirma e marca a perda de acesso), responde
    `503 PAGAMENTO_INDISPONIVEL`, e o modo cai para "no local" (E4, critério 11).
26. **Webhook (herdado d):** os eventos de pagamento chegam pelo endpoint **Connect**, e o
    `.env.example` lista os eventos novos. O webhook **relê** no Stripe e resolve o pagamento **pelo
    nosso banco** (sessão/reembolso + conta do evento), nunca por metadata. Sessões e reembolsos que o
    **próprio lojista** faz no Stripe dele não geram escrita nem chamada ao Stripe.
27. **Trava de cancelamento (herdado e):** critérios 17–20.
28. **Nenhum valor vem do cliente.** O cliente manda ids, o meio e os dados de contato. Preço, taxa,
    total e tarifa da plataforma são calculados e gravados pelo servidor; o valor relido no Stripe
    precisa **bater** com o gravado, senão a reserva não é confirmada e o valor volta.
29. Toda criação no Stripe (sessão, reembolso) usa **chave de idempotência por entidade, com
    parâmetros fixos para a chave**; o ramo "erro repetido do cache ⇒ uma nova tentativa com chave
    nova" da 0020 se aplica.
30. **Anti-abuso:** além do prazo e do teto de E2, há teto de horários por IP (devolvido quando a
    tentativa falha antes do Stripe) e um disjuntor de volume por estabelecimento — que suspende o
    pagamento online, mas **nunca** libera o obrigatório.

## Escopo

- **Dentro:**
  - modo de cobrança por estabelecimento (contrato, coluna, rota do dono, card no painel);
  - função pura da taxa em `@aurea/contracts` + tabela de tarifas versionada;
  - oferta de pagamento no hold; rotas públicas de pagar, de situação e de "pagar no local" depois de
    tentar pagar; tela de retorno no agendar; escolha do meio na etapa de dados;
  - `PagamentoReserva` + histórico de sessões com escritor único; prolongamento do hold com prazo
    absoluto; confirmação por webhook, por releitura e pelo job;
  - reembolso integral no cancelamento pelo lojista e no E3; reconhecimento de reembolso externo;
  - trava do cancelamento pelo cliente;
  - selo, linha de pagamento e aviso de reembolso com falha no painel; estado do pagamento no agendar;
  - eventos novos no webhook Connect + `.env.example`; job de reconciliação de pagamentos;
  - script de fumaça no modo de teste para as premissas do Stripe;
  - testes (regras, invariantes, gates, HTTP).
- **Fora:**
  - **reembolso quando o cliente cancela** (pelo prazo do lojista, D6) — 18c;
  - **painel de pagamentos** (lista, filtros, extrato), **contestação/chargeback** — 18c;
  - **e-mail nosso de pagamento devolvido** (E3/cancelamento): o Stripe só manda recibo de reembolso
    para cobrança feita num *Customer*, e o Checkout aqui é de convidado. Nesta fatia o cliente vê o
    estado na tela de retorno e na página da reserva; o e-mail vai para a 18c (roadmap);
  - sinal/pagamento parcial (D5), gorjeta, cupom, parcelamento;
  - mudar o texto do e-mail de confirmação para mencionar o pagamento (o recibo do **pagamento** vem
    do Stripe pelo `receipt_email`);
  - reagendamento pelo cliente (não existe hoje);
  - conta de recebimento na área administrativa (#133).

## Invariantes (obrigatório — ver system/invariantes.md)

### 1. Isolamento por tenant

- `PagamentoReserva` e `SessaoPagamento` têm `tenantId` + índice, e toda leitura/escrita filtra por
  ele, inclusive o resumo nas telas (`{ reservaId, tenantId }`).
- Público: tenant do **slug** (`withTenant`); as rotas de pagamento exigem o `segredoHold` (dono do
  hold no Redis) ou, depois, o mesmo segredo conferido contra um **hash** gravado no pagamento.
- Webhook: tenant ← `ContaRecebimento` pelo `event.account` (0020); a sessão é achada por
  `{ tenantId, stripeContaId: event.account, checkoutSessionId }` (ou reembolso/cobrança
  equivalente), **antes** de qualquer chamada ao Stripe. O objeto relido precisa ter o **mesmo** id e o
  **mesmo** valor.
- Toda chamada ao Stripe leva o `acct_…` **gravado na sessão** (o da conta no momento da cobrança),
  nunca um valor do cliente. A `metadata` e o `client_reference_id` do Stripe **nunca** são lidos de
  volta (gate).
- O job varre pagamentos de **todos** os estabelecimentos (varredura de sistema, como a reconciliação
  da 0013), seleciona só `{ id, tenantId }` e relê cada linha por `{ id, tenantId }`. Não devolve dado a
  ninguém. Declarado no `invariantes.md` §1.
- Painel: o modo de cobrança, o cancelamento e o aviso de reembolsos usam o tenant de `withTenant`.

### 2. Entitlement

- Rotas públicas novas (pagar, situação, pagar no local): `withTenant → ensureEntitlement("agendamento")`,
  no portão **padrão** (não no carve-out). Rotas privadas novas (modo de cobrança, aviso de reembolsos):
  dentro do router do módulo, já atrás de `ensureEntitlement`; a do modo com `ensurePapel("owner")`.
- `podeCobrar` **não** é entitlement: são dois portões, os dois conferidos no servidor (critério 23).
- **Exceção declarada:** a **finalização** de uma cobrança e o **reembolso** feitos pelo **webhook** e
  pelo **job** não reconferem a assinatura. Eles completam uma transação que começou atrás do portão, e
  parar no meio seria reter o dinheiro do cliente. Nenhuma **nova** cobrança nasce sem o portão, e a
  ocupação criada assim é limitada pelo prazo absoluto de E2 (75 min). A tela de retorno (situação)
  **fica** no portão: com a assinatura vencida no meio do pagamento ela recebe 402, e o agendar diz "a
  confirmação chega no seu e-mail" — quem confirma é o webhook/job.
- Consequência aceita: com a assinatura vencida, o lojista não cancela pelo painel (402) uma reserva
  paga; o reembolso, nesse caso, é pelo painel do Stripe dele (D1).

### 3. Superfície pública endurecida

- Rate-limit por IP nas rotas novas (o de criação para pagar/local; um **próprio** para a situação,
  que é consultada em intervalos); prazo absoluto e teto de 3 sessões por reserva; teto de horários por
  IP (com IPv6 agrupado por /64); disjuntor de 200 sessões por hora por estabelecimento, que **não**
  dispensa o modo obrigatório (DoS residual declarado no risco 1); validação zod `.strict()` na entrada;
  **nenhum valor** no corpo.
- As URLs de retorno saem **só** de `APP_AGENDAR_URL` + o slug do **nosso** banco + o id da reserva;
  nenhum segredo na URL. Com chave de produção (qualquer uma que não seja de teste, inclusive restrita)
  e `APP_AGENDAR_URL` sem `https` público, a cobrança não é oferecida (fail-closed) e a api avisa no boot.
- Exposição mínima: a rota de pagar devolve só a URL do Checkout (validada no servidor **e** no
  agendar antes do redirecionamento); a de situação devolve o estado e, **só quando confirmada**, o
  token da reserva. Nenhum id do Stripe sai para o cliente.
- O webhook Connect já é endurecido (0020); os eventos novos herdam rate-limit, assinatura, ledger e
  resposta fixa.
- O `/confirmar` passa a **recusar** reserva de estabelecimento com cobrança obrigatória
  (`409 PAGAMENTO_OBRIGATORIO`), **antes** de qualquer escrita; o "pagar no local" depois de tentar pagar
  segue a mesma regra, decidida só por estado do servidor.

## Impacto por app

- **contracts:** `ModoPagamentoOnline`, `MeioPagamento`, tabela + `calcularTaxaPagamentoOnline`,
  `OfertaPagamento` (no `HoldCriado`), `IniciarPagamentoInput`/`PagamentoIniciado`,
  `SituacaoPagamentoInput`/`SituacaoPagamento`, `PagarNoLocalInput`, `PagamentoResumo` (em `ReservaPublica`,
  `ReservaPainel` e Minhas reservas), `PendenciasPagamento`, `AgendamentoConfig` com `pagamentoOnline`,
  `DefinirPagamentoOnlineInput`.
- **api:** migration · serviços de oferta, pagar, pagar no local, situação, finalizar, reembolsar,
  pendências · escritor único + gate · `HoldStore.prolongar` · eventos no webhook Connect · trava no
  `/confirmar` e nos cancelamentos · job (BullMQ) · envs e `.env.example` · fumaça · testes.
- **painel:** card do modo em `ConfigPage`, aviso E4, selo e linha na agenda, aviso de reembolsos com
  falha, aviso no cancelamento (detalhe e conflitos), textos de `lib/recebimentos.ts` (sai o "em breve").
- **agendar:** escolha do meio na etapa de dados, tela de retorno `/:slug/pagamento/:reservaId`,
  estado do pagamento na página do token e em Minhas reservas, trava do botão de cancelar.

## Contratos de API envolvidos

- **Alterado:** `POST public/:slug/reservas/hold` → `HoldCriado` + `pagamento: OfertaPagamento | null`.
- **Novo:** `POST public/:slug/reservas/:reservaId/pagamento` (`IniciarPagamentoInput`: `segredoHold`,
  `meio` e, na primeira vez, os dados do consumidor) → `PagamentoIniciado` (`{ url }`).
- **Novo:** `POST public/:slug/reservas/:reservaId/pagamento/situacao` (`{ segredoHold }`) → `SituacaoPagamento`.
- **Novo:** `POST public/:slug/reservas/:reservaId/pagamento/no-local` (`{ segredoHold }`) →
  `ConfirmarReservaResponse` (só no modo opcional ou com a oferta nula, usando os dados já gravados).
- **Alterado:** `POST public/:slug/reservas/:reservaId/confirmar` → `409 PAGAMENTO_OBRIGATORIO`.
- **Alterado:** `POST public/:slug/reservas/token/:token/cancelar` → `409 RESERVA_PAGA`.
- **Alterado:** `GET public/:slug/reservas/token/:token`, rotas de "Minhas reservas", `GET /reservas`
  (painel) → `pagamento: PagamentoResumo | null`.
- **Alterado:** `POST /modules/agendamento/reservas/:id/cancelar` → reembolso; a resposta
  `ReservaPainel` traz `pagamento` com o estado resultante.
- **Alterado:** `GET /modules/agendamento/config` → `pagamentoOnline`.
- **Novo:** `PUT /modules/agendamento/config/pagamento-online` (só `owner`).
- **Novo:** `GET /modules/agendamento/pagamentos/pendencias` → `{ reembolsosComFalha, itens }` (`itens` só
  para o dono).
- **Novo:** `POST /modules/agendamento/pagamentos/sessoes/:sessaoId/reembolso-manual` (só `owner`).
- **Webhook Connect:** `checkout.session.completed`, `checkout.session.async_payment_succeeded`,
  `checkout.session.async_payment_failed`, `checkout.session.expired`, `refund.updated`,
  `refund.failed`, `charge.refunded`.

## Notificações (WhatsApp / e-mail)

- A confirmação da reserva paga usa o `aoConfirmar` de hoje, disparado **na finalização** do pagamento.
- O cancelamento pelo lojista de uma reserva **confirmada** usa o `aoCancelar` de hoje. Uma reserva que
  nunca foi confirmada (hold cancelado no E3/no painel) **não** dispara e-mail.
- Recibo do **pagamento**: do Stripe (`receipt_email`), com a marca da conta do lojista.
- Recibo de **reembolso**: não sai (ver "Fora"). Nenhum e-mail novo nosso nesta fatia.

## Riscos / questões em aberto

1. **Horário preso sem pagar.** Limitado por E2 (75 min, 3 sessões) e pelos tetos do critério 30.
   Sob ataque distribuído (~20 redes distintas por hora), o disjuntor por estabelecimento suspende o
   pagamento online daquele link: no **opcional** o cliente paga no local; no **obrigatório** as reservas
   param enquanto durar o ataque. É um **DoS residual declarado**: a alternativa (dispensar o obrigatório)
   seria um jeito de não pagar. O log de alerta do disjuntor avisa a SeabraTech.
2. **Premissas do Stripe não verificáveis pelo repositório** (listadas no `plan.md`), conferidas por
   um script de fumaça no modo de teste antes do teste funcional.
3. **Lojista desconecta no meio de um pagamento.** A plataforma perde o acesso à conta e não consegue
   ler nem reembolsar. O dinheiro está na conta **dele** (D1); o aviso de reembolsos do painel orienta.
4. **Tabela de tarifas muda.** Constante versionada; o lojista absorve a diferença até o deploy (E1).
5. **Reembolso pendente por saldo.** Retentado por até 85 dias (janela do Pix), mostrado como "em
   andamento" ao cliente e como aviso ao lojista quando desiste.
6. **Contestação (chargeback/MED)** retira o dinheiro do lojista e não aparece para nós até a 18c.
7. **A 18a + 18b vão juntas para os lojistas** (recomendação da 0020). Decisão de merge em `main`, do
   Augusto.

## Emendas (revisão 3, 2026-09-25, segunda rodada)

Na segunda rodada, os quatro validadores deram os bloqueantes da primeira como resolvidos. Três deram
**GO com ajustes** e o `invariantes-guard` manteve **NO-GO na superfície** por um motivo novo: o teto de
pagamentos por estabelecimento, com o modo obrigatório, ou bloqueava a agenda com poucos IPs ou virava um
jeito de reservar sem pagar. Mudanças na spec:

- critério 11: só **estado do servidor** dispensa o obrigatório; erro passageiro ⇒ "tentar de novo";
- critério 30 e §Invariantes 3: o teto por estabelecimento vira **disjuntor** alto que nunca dispensa o
  obrigatório; risco 1 declara o DoS residual;
- critério 22: lista e "já devolvi pelo Stripe" para o dono;
- E3: estabelecimento suspenso e antecedência mínima também devolvem;
- fail-closed de ambiente para qualquer chave de produção.

## Emendas (revisão 2, 2026-09-25, antes do gate)

A revisão 1 passou por quatro validadores independentes, e os **quatro** deram NO-GO: crítica da api
(7 bloqueantes), crítica dos apps web (2), `invariantes-guard` (invariante 3), revisor do fluxo de
dinheiro no Stripe (1, com confiança alta). Mudanças na spec:

- prazo absoluto e teto de sessões (E2, critério 30) — o horário podia ficar preso para sempre;
- janela do Pix de 10 min contada da geração do QR, dentro do prazo da reserva (E2) — o E3 virava o
  caminho normal do Pix;
- pagamento em sessão encerrada/substituída sempre devolvido (E3, critério 16);
- "voltar" do navegador e oferta indisponível na hora de pagar (critérios 10, 11);
- aviso E4 da tela de Recebimentos sem ler a config do módulo (critério 5) — senão a tela caía no
  paywall e regredia a 0020;
- desligar sempre possível e salvar sem perder edição (critérios 3, 6);
- cancelamento pela folha de conflitos e de reserva em pagamento (17, 19);
- reembolso com saldo indisponível, externo e aviso de falha na Agenda (18, 22);
- recibo de reembolso do Stripe não sai para convidado (Fora, Notificações);
- Pix por convite e mínimo de R$ 0,50 (E5);
- situação no portão, com a exceção restrita a webhook/job (§Invariantes 2).

# [0050] Devolução de cortesia pelo painel

- Status: concluída (kickoff de 2026-11-12: spec-critique e invariantes-guard GO com ajustes, aplicados no `plan.md`;
  testada no browser pelo Augusto e mergeada em `staging` em 2026-11-13)
- Tipo: feature
- Eixo: module:agendamento
- Apps afetados: [x] api  [x] painel  [x] agendar (só um texto)  [x] contracts  [ ] ui
- Origem: item **#141** do `specs/system/roadmap.md` (seção AH), segundo da **Trilha 2** (depois do #94). Nasce do
  "Fora" e do risco 4 da `agendamento/0030`. Número: `specs/modules/agendamento/features` termina na `0049`; nenhuma
  branch aberta fora da `staging`. **Regra do congelamento:** achado abaixo de severidade média vai para "Riscos
  aceitos".

## Problema / motivação

Desde a 0030, o cliente que cancela uma reserva paga **fora do prazo** do estabelecimento não recebe nada (D6): a
reserva fica `cancelada`, a sessão de pagamento continua `paga` e o painel mostra "Pago, sem devolução (cancelado fora
do prazo)" (`montarPagamentoResumo.ts:37-55`, `pagamentoOnline.ts:147`).

Muitas vezes o lojista quer devolver mesmo assim: um imprevisto do cliente, um cliente antigo, uma doença. Hoje ele só
tem dois caminhos, os dois ruins:

- **devolver pelo painel do Stripe** — sai do Aurea, e a devolução parcial nem é reconhecida aqui (o webhook só marca
  devolução **total** externa, `ProcessarEventoPagamentoService.ts:140`): a reserva segue "sem devolução" e o cliente não
  recebe o e-mail de "pagamento devolvido";
- **não tem como desfazer o cancelamento** para cancelar ele mesmo (o que devolveria tudo, G1).

## Decisões de produto (default do kickoff, contestáveis no gate)

- **C1. Só o dono, só na reserva cancelada sem devolução.** O botão aparece na tela **Pagamentos** (na linha, ao lado de
  "Histórico") e no detalhe da reserva aberto pela **área de clientes** (a Agenda não lista canceladas), quando o
  pagamento está **"Pago, sem devolução"**: reserva cancelada, sessão `paga`, **nenhuma** contestação (em qualquer
  situação) e nenhuma devolução já feita pelo Stripe. Dinheiro é decisão do dono (E6 da 0029, H9 da 0030); a equipe vê o resultado, não o botão.
- **C2. O valor é escolhido pelo dono, de R$ 0,01 até o preço dos serviços** (`valorServicosCentavos`, o preço
  congelado, já com promoção — limitado ao total pago). O campo vem preenchido com o preço. A **taxa de pagamento online
  não volta** em nenhum caso, como no cancelamento do cliente dentro do prazo (D6): ela é a tarifa do Stripe mais o 1%,
  e não está mais com o lojista.
- **C3. O 1% da plataforma não volta** (`refund_application_fee: false`), coerente com o Q1 da 0030.
- **C4. Uma cortesia por pagamento.** Feita a devolução, o botão some; não há segunda devolução pelo Aurea (para mais,
  só pelo Stripe). A transição `paga ⇒ reembolso_pendente` é condicional: dois cliques ou duas abas ⇒ uma devolução.
- **C5. A devolução sai na hora, como no cancelamento pelo lojista.** O pedido é gravado e a api já tenta o Stripe
  (com o mesmo tempo-limite do cancelamento); se o Stripe não responder, o job da 0029 conclui em até 5 min, com as
  mesmas retentativas por saldo e o mesmo aviso de falha ("Devolução não feita: faça pelo seu painel do Stripe").
- **C6. O cliente recebe o e-mail de "pagamento devolvido"** (H8 da 0030) quando a devolução se conclui, com texto
  próprio: o estabelecimento devolveu o valor mesmo fora do prazo; a parte que não volta é dita em reais.
- **C7. Não dá para desfazer.** O modal diz isso e mostra o valor no botão ("Devolver R$ 100,00").

## Resultado esperado (critérios de aceite)

### A) Painel (detalhe da reserva)

1. Para o **dono**, num pagamento "Pago, sem devolução" de reserva **cancelada** e sem contestação, aparece o botão
   **"Devolver ao cliente"**: na linha da tela **Pagamentos** e no rodapé do detalhe da reserva (aberto pela área de
   clientes; hoje vazio na reserva cancelada). Para os demais papéis, e em qualquer outra
   situação do pagamento (pago numa reserva ativa, devolvido, em andamento, com falha, contestado), o botão não aparece.
2. O botão abre um modal "Devolver ao cliente" com:
   - a linha "O cliente cancelou fora do prazo de devolução, então nada voltou automaticamente.";
   - o campo **Valor a devolver**, em reais, preenchido com o preço dos serviços (ex.: "100,00"), com a dica "Até
     R$ 100,00 (o valor dos serviços). A taxa de pagamento online (R$ 5,61) não volta.";
   - a linha "O valor sai do seu saldo no Stripe e volta no cartão/Pix do cliente. Não dá para desfazer.";
   - o botão de confirmar com o valor ("Devolver R$ 100,00"), desabilitado com valor vazio, zero, acima do teto ou com
     mais de duas casas decimais (mensagem curta sob o campo).
3. Confirmado: toast "Devolução feita: R$ 100,00 voltam para o cliente." quando o Stripe já aceitou, ou "Devolução em
   andamento: R$ 100,00 voltam para o cliente em breve." quando ficou para o job. A linha do pagamento passa a
   "Devolução em andamento" / "Devolvido ao cliente (a taxa não volta) · … · devolvido R$ 100,00", e o botão some.
4. Recusas do servidor viram toast em linguagem leiga e releem a reserva: a situação mudou ("Esta reserva não pode mais
   receber devolução pelo Aurea. A tela foi atualizada."), contestação ("Este pagamento está em contestação no banco ou
   cartão do cliente; a devolução segue por lá."), valor acima do teto.
5. O **histórico do pagamento** (só o dono) mostra "Devolução pedida · R$ 100,00 (você devolveu por cortesia)" e depois
   "Devolvido" ou a falha, como os outros motivos.

### B) Api

6. `POST /modules/agendamento/reservas/:reservaId/pagamento/devolver` com `{ valorCentavos }`, **só o dono**
   (`ensurePapel("owner")`), atrás do portão do módulo. Corpo zod estrito: inteiro ≥ 1 e ≤ teto técnico.
7. O servidor relê tudo pelo tenant do usuário: a reserva (`cancelada`), o pagamento (`pago`, com `sessaoPagaId`), a
   sessão (`paga`) e as contestações. Grava `reembolso_pendente` com o motivo novo **`cortesia`**, o valor pedido e
   `reembolsoDevolveTarifa: false`, por uma transição condicional do escritor único.
8. Valor acima de `min(valorServicosCentavos, totalCentavos)` ⇒ `400 DEVOLUCAO_ACIMA_DO_PRECO`, sem escrita.
9. Reserva de outro tenant ou inexistente ⇒ `404` (indistinto). Reserva sem pagamento online, não cancelada, ou sessão
   que não está `paga` (já devolvida, em andamento) ⇒ `409 DEVOLUCAO_INDISPONIVEL`. Qualquer contestação na sessão ⇒
   `409 REEMBOLSO_EM_CONTESTACAO`. Devolução já feita (mesmo parcial) pelo painel do Stripe, conferida no Stripe antes de
   gravar ⇒ `409 DEVOLUCAO_JA_FEITA_NO_STRIPE`; conta do Stripe inacessível (desconectada, sem acesso ou trocada) ⇒
   `409 DEVOLUCAO_INDISPONIVEL` ("faça pelo painel do Stripe"); Stripe fora ⇒ `503 PAGAMENTO_INDISPONIVEL`. Nada é
   gravado em nenhum dos casos.
10. Dois pedidos ao mesmo tempo ⇒ um grava, o outro recebe `409 DEVOLUCAO_INDISPONIVEL`. Um só reembolso no Stripe.
11. Depois de gravar, a api chama a devolução da 0029/0030 com o tempo-limite do painel (fail-open: erro ou demora fica
    para o job). Resposta `200` com o `PagamentoResumo` atualizado.
12. A devolução no Stripe é parcial pelo valor gravado (`amount`), `refund_application_fee: false`, chave de
    idempotência por sessão e tentativa; com as retentativas por saldo, o aviso de falha e o bloqueio por contestação
    (inclusive consulta, o conjunto do parcial) de sempre.
13. O e-mail `reembolso` sai uma vez, na conclusão, com o parágrafo da cortesia (C6). Nenhum texto digitado entra nele.

## Escopo

- **Dentro:** `@aurea/contracts` (motivo `cortesia` no espelho do enum, `DevolverCortesiaInput`); `apps/api` (valor no
  enum do banco + migration, método do escritor, serviço e rota, parágrafo do e-mail, gates, testes); `apps/painel`
  (botão, modal com o valor, mutation, textos do motivo no histórico).
- **Fora:**
  - **Devolver numa reserva ativa ou já realizada** (cliente faltou, ficou insatisfeito): é outra regra (a reserva não
    cancela) e outro risco; o lojista usa o Stripe. Roadmap, se pedirem.
  - **Segunda cortesia / complementar uma devolução já feita** (C4).
  - **Devolver a taxa de pagamento online** (C2).
  - **Agendar:** nenhuma tela nova. As situações já existem; só o texto do devolvido parcial muda quando volta menos que
    o preço ("R$ X não foi devolvido" em vez de "a taxa não volta").
  - **Registrar qual dono pediu** (há um papel `owner` por tenant hoje): ver R-4.

## Invariantes (obrigatório — ver system/invariantes.md)

- **Isolamento por tenant:** o tenant vem de `req.user` (`withTenant`). Reserva por `{ id, tenantId }`, pagamento por
  `{ reservaId, tenantId }`, sessão por `{ id: sessaoPagaId, tenantId }`, contestações com `tenantId`. A escrita é um
  método novo do **escritor único** (`pagamentoWriters.gate.spec.ts`), `updateMany` com `tenantId`, status de origem
  `paga`, a reserva `cancelada` conferida na mesma transação e o filtro de contestação. A chamada ao Stripe usa o `acct_`
  gravado na sessão (0029). Nenhum modelo novo.
- **Entitlement:** rota nova no roteador privado do módulo, atrás de `ensureEntitlement("agendamento")`, com
  `ensurePapel("owner")`. Ela alcança o `StripeClient`: entra nas listas exatas do `cobranca.gate.spec.ts`
  (`STRIPE_PRIVADAS`, `COBRANCA_PRIVADAS`) e na checagem de `exigirPapel` antes do handler. A conclusão pelo job segue a
  exceção já declarada (`invariantes.md` §2: reembolso pelo job não reconfere a assinatura). Assinatura vencida ⇒ `402`,
  sem escrita. Não é recurso de plano.
- **Superfície:** só privada. Nenhuma rota pública nova, nenhuma leitura pública muda (o cliente vê as situações que já
  existem).

## Impacto por app

- **contracts:** `MotivoReembolsoPagamento` + `cortesia`; `DevolverCortesiaInput`.
- **api:** `MotivoReembolso` + `cortesia` (migration `ALTER TYPE … ADD VALUE`); `EscritorPagamentoReserva.devolverCortesia`;
  `DevolverCortesiaService`; rota; `paragrafosReembolso` com o ramo da cortesia; gates (`cobranca`, `pagamentoWriters`
  se a lista de métodos for travada); testes.
- **painel:** `DevolverCortesiaModal`; botão no `ReservaDetalheSheet`; `devolverCortesia` em `lib/api/agendamento.ts` e
  a mutation em `useReservas.ts`; `MOTIVO_REEMBOLSO.cortesia`; conversão de reais (reusar a de `lib/promocoes.ts`).

## Contratos de API envolvidos

- **Novo:** `POST /modules/agendamento/reservas/:reservaId/pagamento/devolver` (owner) — corpo `{ valorCentavos }` ⇒
  `200 PagamentoResumo`; `400 DEVOLUCAO_ACIMA_DO_PRECO`; `404`; `409 DEVOLUCAO_INDISPONIVEL`;
  `409 REEMBOLSO_EM_CONTESTACAO`; `402`/`403` dos portões.
- **Alterado:** `MotivoReembolsoPagamento` (histórico do pagamento) ganha `cortesia`.

## Notificações (WhatsApp / e-mail)

- O e-mail `reembolso` (0030) ganha o parágrafo da cortesia, depois do "Devolvemos {valor} …" de sempre: "O
  estabelecimento fez esta devolução por cortesia." e, quando parte fica, "O restante ({retido}) não é devolvido.". Sai pelo job, uma
  vez por sessão (`devolucaoAvisadaEm`), como os outros motivos.
- Nenhum aviso novo ao dono (foi ele quem fez).

## Riscos / questões em aberto

- **R-1 — devolução pelo Stripe na corrida.** O webhook não marca devolução externa **parcial**; por isso o servidor
  confere a cobrança no Stripe antes de gravar (critério 9). Se o lojista devolver pelo Stripe entre essa conferência e
  a execução, a devolução adota o que já existe se a soma cobrir o valor pedido, ou soma as duas (nunca acima da
  cobrança). Janela de segundos, ato do próprio dono. Aceito.
- **R-2 — prazo do Stripe para devolver** (cartão ~180 dias, Pix 90 dias). Fora dele o Stripe recusa e a cortesia cai no
  aviso de falha ("faça pelo seu painel do Stripe"). Sem trava no botão nesta fatia. Aceito.
- **R-3 — saldo do lojista.** Sem saldo na conta conectada, a devolução espera (1 h, 6 h, 24 h, até 85 dias), como as
  outras. O toast diz "em andamento". Aceito.
- **R-4 — quem pediu.** O histórico diz "você devolveu", sem registrar o usuário: hoje só o `owner` alcança a rota e há
  um por estabelecimento. Se vier multi-dono, gravar o autor (como `reembolsoDeclaradoPor`). Aceito.
- **R-6 — cortesia integral e o webhook.** Com taxa zero (teto = total), um `charge.refunded` integral que chegue antes do
  id do reembolso marca a devolução como "externa" no histórico. Sem dinheiro em dobro; mesma corrida da 0030. Aceito.
- **R-5 — deploy.** O `ALTER TYPE … ADD VALUE` é aditivo. Uma api antiga ao lado da nova leria `cortesia` como valor
  desconhecido no Prisma: subir sem sobreposição de instâncias, como a 0030. Painel antigo não mostra o botão (nada
  quebra); o histórico de um painel antigo mostraria "(undefined)" no motivo. Linha no `deploy.md`.

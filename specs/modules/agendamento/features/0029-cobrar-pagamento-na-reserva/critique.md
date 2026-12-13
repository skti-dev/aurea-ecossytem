# Crítica — [0029] Cobrar o pagamento na reserva

> Validação adversarial do planejamento (spec + plan + tasks), por leitores **independentes** de quem
> escreveu o plano, com mandato de falsificar premissas citando `arquivo:linha`. Três leitores de crítica
> (api + contracts; agendar + painel; fluxo de dinheiro no Stripe, com o SDK fixado e a doc oficial) e o
> `invariantes-guard` (registrado em [`invariantes-guard.md`](./invariantes-guard.md)).

## Rodada 1 — revisão 1

| Leitor | Veredito | Confiança | Bloqueantes |
|---|---|---|---|
| api + contracts | **NO-GO** | alta | 7 |
| agendar + painel | **NO-GO** | média-alta | 2 |
| fluxo de dinheiro (Stripe) | **NO-GO** | alta | 1 |

**Bloqueantes:**

1. **Horário preso para sempre** trocando de meio a cada ~30 min: o teto por IP só contava a primeira
   abertura, e cada troca prolongava o hold por mais 36 min (api B1; também guard 1, Stripe 11).
2. **Ciclo de import no contrato**: `pagamento.ts` precisava de `TokenOpaco`/`ConfirmarReservaInput`, que moram
   no `index.ts`, e o `index.ts` precisaria dele — o ciclo que `index.ts:955-961` documenta e o build não pega.
3. **"Abandonado" expirava a reserva** e contradizia a E4; linha `aberto` sem sessão virava zumbi.
4. **Chave de idempotência com parâmetros variáveis** (`expires_at` recalculado): um timeout no `create` virava
   `idempotency_error` por 24 h, beco sem saída no modo obrigatório.
5. **Pagamento em sessão substituída retido**: a troca de meio zerava o id da sessão; o webhook dela caía em
   `sem_pagamento` e o cliente pagava duas vezes sem registro.
6. **Corrida no caminho E3** (duas finalizações concorrentes: "reserva confirmada com o dinheiro devolvido") e
   reserva `confirmada` sem tratamento (laço sem limite).
7. **Polling da situação estourava o rate-limit** (20/min contra 10/min do balde de criação, compartilhado com
   hold/confirmar) — o Pix morria e o "pagar no local" também caía em 429 (api B7, fronts B1).
8. **Aviso E4 na tela de Recebimentos** exigia ler a config do módulo, atrás do paywall: com a assinatura
   vencida o painel redirecionaria a tela para `/assinatura`, regredindo a 0020 (fronts B2).
9. **Janela do Pix maior que a reserva**: o Checkout conclui a sessão ao gerar o QR, e o prazo do Pix conta daí
   (docs.stripe.com/payments/pix/accept-a-payment?payment-ui=checkout); com 30 min de QR sobre 31 de sessão, o
   E3 (reembolso, com a tarifa perdida pelo lojista) virava o caminho normal (Stripe B1).

Além dos bloqueantes, ~40 ajustes. Todos entraram na revisão 2 (mapa em `plan.md` §Emendas rev. 2).

## Rodada 2 — revisão 2

| Leitor | Veredito | Confiança | Novos bloqueantes |
|---|---|---|---|
| api + contracts | **GO com ajustes** | média | 1 (coerência T6 × T15) |
| agendar + painel | **GO com ajustes** | média-alta | 0 (3 ajustes altos) |
| fluxo de dinheiro (Stripe) | **GO com ajustes** | média-alta | 0 (2 ajustes altos) |

Os três deram **todos** os bloqueantes da rodada 1 como resolvidos de fato. Achados novos que importam:

- **api N1 (bloqueante):** o `/confirmar` recusava `409 PAGAMENTO_EM_ANDAMENTO` exatamente no caminho que o
  agendar usava como saída "pagar no local" depois de um 503 — o cliente ficava preso no caso E4.
- **Stripe N1 / api N3:** `paymentIntents.cancel` **não** é permitido em PI de Checkout (só em
  `requires_capture`), e sessão `complete` não pode ser expirada: o QR do Pix só morre ao vencer. Três passos do
  plano dependiam disso.
- **Stripe N2:** a chave fixa do reembolso repetiria um reembolso `failed` (resposta de sucesso em cache, não
  erro) por 24 h, anulando a retentativa por saldo.
- **fronts N3:** `reset(config, { keepDirtyValues: true })` no react-hook-form 7.81.0 instalado mantém os valores
  mas zera o `isDirty` (`index.esm.mjs:2697-2704`) — o dono acharia que salvou.
- **fronts N1/N4:** a tela de retorno ficava sem oferta/modo depois do `cancel_url` e era guiada pelo parâmetro,
  não pela situação.
- Demais: trava não reentrante, no-local em dois passos, `encerrarSessao` abortando pelo lado da reserva, TTL da
  trava × orçamento, `refund.failed` depois de `reembolsada`, 1% não devolvido em reembolso adotado, aviso de
  reembolsos sem ação, respostas estritas quebrando com api nova, índice, formatos.

Todos entraram na revisão 3 (mapa em `plan.md` §Emendas rev. 3).

## Rodada 3 — revisão 3

Só os dois validadores que ainda tinham bloqueante (crítica da api e `invariantes-guard`; os leitores dos fronts e
do Stripe já estavam em GO com ajustes e seus achados entraram na revisão 3).

| Leitor | Veredito | Confiança | Bloqueantes |
|---|---|---|---|
| api + contracts | **GO com ajustes** | média-alta | 0 |

Ajustes da rodada (todos aplicados, `plan.md` §Ajustes da rodada 3): a prova de dono pelo hash precisava
re-travar com NX no prolongamento; o `no-local` na 1ª ida sem pagamento precisava de fallback para o
`/confirmar`; `confirmarNoLocal` e `/confirmar` sem o prazo no `where`; o 422 largo demais para
`invalid_request_error`; devolução do 1% sem trilha e sem retentativa; órfãos do job sem trava; `expire` "já
concluída" no cancelar do painel com motivo errado; `reembolsoId` mantido depois de falhar.

## Veredito consolidado

**GO com ajustes — confiança média-alta.** Os bloqueantes das três rodadas foram corrigidos e revalidados por
quem os achou. Os ajustes que restam são de implementação e estão nas tarefas. Duas decisões ficam para o gate
(G1 e G2, ver o resumo do kickoff) e as premissas ⚠️ do Stripe dependem da fumaça F1–F5.

## Dimensões (consolidado)

- **Produto:** resolve o problema da spec (cobrar na reserva com D1–D8) e fecha os requisitos herdados (a)–(e)
  da 0020. O que não cabe na fatia está nomeado para a 18c (e-mail de devolução, histórico de pagamentos,
  contestação).
- **Direção cross-app:** `contracts → api → agendar/painel` coerente; o core (`recebimentos`) não importa o
  módulo — o processador de pagamento entra por token DI.
- **As 3 invariantes:** ver `invariantes-guard.md`.
- **Padrões:** escritor único com gate (molde da 0020), job no molde da 0013, testes puros de `lib/` nos fronts
  (os apps não têm teste de componente), gates estruturais estendidos.
- **Escopo / tasks ↔ plano:** cada decisão T* tem tarefa; cada critério da spec tem tarefa (conferido pelos
  leitores dos fronts nas duas rodadas).
- **Riscos / rollback:** migration aditiva; modo `desligado` por padrão preserva o fluxo de hoje; premissas do
  Stripe não verificáveis pelo repositório vão para a fumaça F1–F5 (execução do Augusto).

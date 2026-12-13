# Invariantes-guard — [0039] Cancelar só antes do início

- Veredito: **GO com ajustes** nas três invariantes (nenhum NO-GO). Leitor independente sobre spec+plan+tasks e o código
  atual da `apps/api`, 2026-10-10. Nenhum achado de severidade média ou maior; os achados abaixo são baixos e vão como
  sugestão de "Riscos aceitos" (regra do congelamento) ou como ajuste de redação/teste nas tarefas existentes.

## 1. Isolamento por tenant — GO

A recusa não faz consulta nova: usa a reserva já lida com o tenant —
`CancelarReservaPainelService.ts:69-72` (`findFirst({ id: reservaId, tenantId }, include: { itens: true })`) e
`CancelarReservaPorTokenService.ts:55-58` (`findFirst({ tenantId, token }, include: { itens: true })`). O helper só lê
`reserva.itens` (vindos pela FK da reserva já filtrada). `jaComecou` nos montadores é calculado sobre o `r.itens` que o
chamador já leu por tenant (`montarReservaPublica.ts:19-31`); nenhuma leitura sem `tenantId` é introduzida.

Cenários tentados:
- **Oráculo de existência pela rota do token** (desconhecido × começado × não começado). Token inexistente, ou token de
  outro tenant sob o slug A ⇒ `404 RESERVA_NOT_FOUND` em `CancelarReservaPorTokenService.ts:59-61`, **antes** de qualquer
  conta de tempo. Só quem tem o token válido do próprio tenant chega ao `409 RESERVA_JA_COMECOU` — e essa pessoa já vê os
  horários dos itens pelo `GET …/token/:token` (`publicRoutes.ts:257-263`). O 409 não acrescenta bit nenhum. Não falsifica.
- **Painel com id de reserva de outro tenant** ⇒ `404` no `findFirst({ id, tenantId })` (`:73-75`) antes da recusa. Não
  falsifica.
- **`jaComecou` como vazamento**: booleano derivado de dados já expostos à mesma audiência (itens com `inicio` em ISO).
  Nada de tenant alheio.

## 2. Entitlement — GO

- **Painel**: rota `POST /reservas/:reservaId/cancelar` (`routes.ts:426-432`) segue sob
  `ensureAuthenticated → withTenant → ensureEntitlement("agendamento")` (`routes.ts:98-102`). O `ConflitosExpedienteSheet`
  e o `ReservaDetalheSheet` usam o mesmo `useReservaMutations().cancelar` (`ConflitosExpedienteSheet.tsx:47,102`) ⇒ a
  recusa do servidor cobre os dois fluxos; esconder o botão é só UX.
- **Carve-out do token** (`publicRoutes.ts:265-281`, `comCarveOut`): o `cobranca.gate.spec.ts` percorre o grafo de imports
  de valor a partir do serviço resolvido (`cobranca.gate.spec.ts:17-34`). O helper novo importa só `AppError`; o
  `montarReservaPublica` passa a importar o helper (mesma pasta, sem Stripe). O grafo da rota não ganha aresta para
  `StripeClient.ts` nem `situacaoCobranca.ts`. Sustenta-se — desde que o helper fique como no plano (ver G1).
- **Exceção declarada (job/webhook devolvendo)** (`invariantes.md:57-63`): os únicos escritores que criam
  `reembolso_pendente` por ação de pessoa são `solicitarReembolsoDoPago` (`EscritorPagamentoReserva.ts:462-499`, chamado só
  em `CancelarReservaPainelService.ts:139`) e `cancelarPeloCliente` (`:504-541`, chamado só em
  `CancelarReservaPorTokenService.ts:150`). Os dois ficam atrás da recusa (D4: antes da leitura de pagamento). O terceiro,
  `cancelarReserva` dentro do pedido de devolução do Finalizar (`:442-447`), só cancela `hold` cujo pagamento chegou
  depois do vencimento/cancelamento — não é acionável pelo cliente nem pelo lojista. A exceção não se alarga.

Cenários de bypass tentados (pagamento depois do início ainda gerar devolução):
- **Caminho do hold em pagamento** (`cancelarEmPagamento`, `:179-205`): a recusa vale para todo status não cancelado (D4),
  inclusive `hold`, e vem antes do `pagamentoReserva.findFirst` (`:78`). Bloqueado.
- **Job processando um pedido criado pouco antes do início**: o pedido nasceu num cancelamento legítimo (antes do início);
  o job só executa o que já foi decidido. Não é bypass.
- **Reagendar o primeiro item para depois, e então cancelar** — ver S1 (baixo, só o lojista, dinheiro dele).
- **Prévia do cliente com `prazoHoras = 0`**: `previaCancelamento.ts:31-32` é inclusiva (`agora <= inicio − 0` ⇒
  `com_devolucao` em `agora === inicio`), mas a recusa (`agora >= primeiroInicio`) vem antes e domina. Coerente; o teste do
  limite exato do T2 cobre — ver G3.

## 3. Superfície pública endurecida — GO

- A rota do token mantém `rateLimitPublicoLeitura(+Agregado)` do router (`publicRoutes.ts:84`),
  `rateLimitPublicoCriacao(+Agregado)` (`:267-268`), `TokenParam` e `CancelarReservaPorTokenInput` estrito (`:271-274`).
  O plano não toca nada disso.
- O 409 novo sai **mais cedo** e com **menos** consultas que hoje (sem `situacaoDoPagamento`, sem prévia, sem escrita, sem
  enfileirar aviso): não há alavanca de amplificação. Sem notificação ⇒ não vira canal de spam.
- Mudança de código observável: começada + pagamento em andamento passa de `RESERVA_PAGA` para `RESERVA_JA_COMECOU`.
  Ambos só para o portador do token; nenhum dado novo.
- `jaComecou` também sai nas respostas públicas de confirmar/pagar no local (`confirmarReservaDoHold`,
  `PagarNoLocalService`) e na leitura de Minhas reservas — sempre derivável dos `inicio` já expostos. Exposição mínima
  preservada.

## Correção (fora das invariantes, para o registro)

- **S1 — reagendar o item começado (baixo).** `ReagendarItemService.ts:106-133` exige `confirmada` e slot livre no futuro
  para o **destino**, mas não confere se o item **movido** já começou. Lojista: carrinho com item A às 10:00 (começado) e B
  às 14:00; reagenda A para amanhã ⇒ `primeiroInicio` = 14:00 ⇒ cancelar passa e reembolsa integralmente. Só o lojista
  autenticado, sobre o próprio dinheiro (cobrança direta, 0029), que pela D6 já pode devolver pelo Stripe; o cliente não
  tem reagendar público. Não fura invariante. A spec já põe "reagendar item que já começou" em **Fora** — sugiro citá-lo
  como **R-5 (aceito)**.
- **S2 — R-1 (corrida conferência × escrita), baixo.** Janela de milissegundos entre `relogio.agora()` e o `updateMany`;
  efeito: cancelamento no instante do início. Nenhuma alavanca externa estende a janela (o `agora` não vem da requisição).
  Aceite mantido.
- **S3 — fonte do relógio, baixo.** A premissa do plano ("quem tem `Relogio` passa `this.relogio.agora()`:
  `ListarReservasPainelService`, `ListarImpactoExpedienteService`…") está parcialmente errada: esses dois **não** injetam
  `Relogio` hoje (verificado: só `CancelarReservaPainel`, `CancelarReservaPorToken`, `ReagendarItem`, `PagarNoLocal` e
  `ListarMinhasReservas` injetam). Em produção `RelogioSistema` é `new Date()` (`motor/Relogio.ts:12-16`,
  `container.ts:27`) ⇒ mesma fonte; a divergência só aparece em teste com relógio falso (tela diz `jaComecou=false` e o
  cancelar responde 409, ou o contrário). O plano já diz "conferir na implementação"; ajuste de redação (G2).
- **S4 — hold começado com pagamento em andamento (baixo, = R-2).** O lojista deixa de poder encerrar a sessão do Stripe
  desse hold; se o cliente pagar dentro do teto de 75 min, a reserva confirma depois do início e fica não cancelável —
  devolução só pelo Stripe (D6). Consequência do R-2, já aceito; vale citar na redação do R-2.

## Ajustes

| # | Ajuste | Onde |
|---|--------|------|
| G1 | T2: o helper `inicioDaReserva.ts` importa **só** `AppError` (nada de `pagamentos/*`); o `cobranca.gate.spec.ts` verde é aceite explícito do T4 (já está) | T2/T4 |
| G2 | Plano: corrigir a lista de callers com `Relogio` (S3) — `ListarReservasPainelService` e `ListarImpactoExpedienteService` ficam no padrão `new Date()` ou passam a injetar `Relogio`; escolher e declarar | plan (montadores) |
| G3 | T4: testes HTTP também de (a) token desconhecido / de outro tenant em reserva começada ⇒ `404` (não `409`); (b) id de outro tenant no painel ⇒ `404`; (c) no 409, nenhuma leitura de `pagamentoReserva`/`sessaoPagamento`; (d) `prazoHoras = 0` com `agora === inicio` ⇒ `409`, sem `cancelarPeloCliente` | T4 |
| G4 | Spec: **R-5 (aceito)** — reagendar o item já começado pode deslocar o `primeiroInicio` e reabrir o cancelamento (S1); só o lojista, fora do escopo. Complementar R-2 com S4 | spec (riscos) |

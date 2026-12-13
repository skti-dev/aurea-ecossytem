# Tarefas — [0030] Reembolso pelo prazo do lojista, estado do pagamento e contestação

> Plano: [`plan.md`](./plan.md). Ordem: contracts → api → agendar → painel → docs. Cada tarefa cita o T do plano e a
> invariante que protege. Branch `feat/0030-reembolso-prazo-estado-pagamento` a partir de `staging`.

## contracts

- [x] **C1.** `pagamento.ts` (folha): `PRAZO_REEMBOLSO_HORAS`, `PrazoReembolsoHoras`, `DevolucaoPagamento` (+ na
  `OfertaPagamento`), situações novas do resumo, `SituacaoContestacao`, `ContestacaoResumo`, `PagamentoResumo` +
  `valorDevolvidoCentavos`/`contestacao`, `PreviaCancelamento`, `CancelarReservaPorTokenInput` (estrito, teto),
  `FiltroPagamentos`, `ListarPagamentosQuery` (estrito), `ItemPagamento`, `PaginaPagamentos`, `HistoricoPagamento`,
  `DefinirPagamentoOnlineInput`/`PagamentoOnlineDefinido` + prazo, `MotivoFalhaReembolso` + `contestada`. Spec: limites
  do prazo (−1, 0, 720, 721, 1.5), corpo do cancelar (extra ⇒ falha, negativo ⇒ falha), query (filtro inválido, página
  0/501). *(T4, T10; inv. 3)*
- [x] **C2.** `index.ts`: `AgendamentoConfig` + prazo (o `AgendamentoConfigInput` NÃO — teste: `parse` descarta);
  `ReservaPublica.cancelamento`; `TipoEventoNotificacao` + `reembolso`. Build + smoke de runtime; rebuildar antes dos
  apps (memória de dist velho).

## api

- [x] **A1.** Schema + 2 migrations (T1): `ADD VALUE cancelada_pelo_cliente` separado; colunas da sessão, config,
  `ContestacaoPagamento` (`@@map("agendamento_contestacoes_pagamento")`) com `tenantId` + índices; passo de dados
  `devolucaoAvisadaEm` em `agendamento_sessoes_pagamento` (nome real). Documentar aqui o SQL de remapeamento do rollback
  (risco 6). `PADRAO_SQL_CRU` do gate do escritor com a tabela nova. `migrate dev
  --create-only`, conferir SQL, aplicar no dev (memória de migrations). *(inv. 1)*
- [x] **A2.** Escritor (T2): `cancelarPeloCliente`, `cancelarPagoSemReembolso`, `registrarContestacao`,
  `carimbarContestacao`, `marcarDevolucaoAvisada`, `reabrirReembolso`; carimbos em `encerrarSessao`/`falharReembolso`; `novaSessao` +
  prazo; filtros novos em `pedirDevolucaoTarifa` e `solicitarReembolsoDoPago`. Specs: cada `where` com `tenantId` e
  estado de origem; `count 0` desfaz a transação; contestação aberta/perdida barra os dois pedidos; parcial nunca pede
  o complemento do 1%; `registrarContestacao` não toca disputa de outro tenant/sessão; filtros de relação com `tenantId`;
  `reembolsoExterno` com `amount_refunded ≥ total` zera o valor parcial. Gate `pagamentoWriters` cobre
  `contestacaoPagamento`. *(inv. 1)*
- [x] **A3.** `previaCancelamento.ts` (T3): tabela da função pura (fronteira ± 1 s, prazo 0, dois itens, sem carimbo ⇒
  config, contestação aberta/perdida/ganha/encerrada) e o leitor (tudo por `tenantId`; `null` fora de confirmada+paga).
  `montarReservaPublica` com `cancelamento` (não no e-mail).
- [x] **A4.** Config e oferta (T4): `configSelect`, default, `DefinirPagamentoOnlineService` (prazo sozinho com modo
  desligado, `create` completo), oferta com `devolucao`, carimbo no `novaSessao`. HTTP: `PUT /config` geral não altera o
  prazo; `PUT /config/pagamento-online` com prazo fora do intervalo ⇒ 400; não-dono ⇒ 403. *(inv. 2)*
- [x] **A5.** `CancelarReservaPorTokenService` (T5): os passos 0–7 (chave `CANCELAMENTO_PAGO_CLIENTE` em `env.ts` no molde
  `z.enum(["true","false"]).transform`, default `false`, `.env.example` de dev `true`; corpo `parse(req.body ?? {})`). Specs + HTTP (`reservas.http.spec.ts` ou novo
  `cancelarPago.http.spec.ts`): sem pagamento = hoje; em andamento ⇒ 409 `RESERVA_PAGA`; pago sem campo ⇒ 409
  `REEMBOLSO_NAO_CONFIRMADO` sem escrita; valor errado ⇒ 409 `CONDICAO_DE_REEMBOLSO_MUDOU` sem escrita; dentro do prazo ⇒
  reserva cancelada + sessão `reembolso_pendente` com valor = preço e tarifa = constante do Q1, **zero** chamadas ao
  Stripe; fora do prazo ⇒ só a reserva; contestado ⇒ só a reserva; dois cancelamentos concorrentes ⇒ um pedido e um
  `aoCancelar`; token de outro tenant ⇒ 404; corpo com campo extra ⇒ 400; rate-limit da criação vale; assinatura vencida
  dentro da carve-out ⇒ cancela e grava o pedido; fora da carve-out ⇒ 402 sem escrita; chave desligada ⇒ 409
  `RESERVA_PAGA`; sessão já `reembolsada` (devolução externa) ⇒ cancela como hoje; sem corpo numa reserva não paga ⇒ fluxo de
  hoje; o valor gravado vem da prévia, não do corpo. Atualizar `pagamento.http.spec.ts:420-439`. *(inv. 1, 2, 3)*
- [x] **A6.** `ReembolsarSessaoService` (T7): contestação aberta/perdida ⇒ `falharReembolso("contestada")` com **zero**
  chamadas ao Stripe (todos os motivos, G1 incluso) e o mesmo filtro no job; **ordem do `catch`** (disputa e saldo antes do
  ramo `invalid_request`; mock com `rawType`) — teste da recusa do Pix por saldo adiando; `failure_reason
  charge_for_pending_refund_disputed` (serviço e webhook); `amount` e `refund_application_fee` da sessão; adoção pelo alvo
  parcial; `ReembolsoManualService` e pendências pelo alvo parcial; integrais da 0029 sem mudança.
  Rodada 2 do guard: `consulta` bloqueia só pedido parcial; com `reembolsoId` presente só relê; `reabrirReembolso` com o
  `where` do plano e teste; falha `contestada` sem "já devolvi pelo Stripe".
- [x] **A7.** `CancelarReservaPainelService` (T5): contestação aberta/perdida ⇒ cancela sem reembolso, resposta com
  `contestado`; consulta (`warning_*`) ⇒ reembolsa (G1); `solicitarReembolsoDoPago` falso ⇒ relê e decide; sem
  contestação = 0029.
- [x] **A8.** Webhook de disputa (T6): tipos, prefixo `dp_`/`du_` antes do default, despacho antes do ramo de reembolso,
  pré-filtro do PI do corpo, processador
  (`sem_pagamento` sem chamada; PI relido diferente ⇒ `ignorado`; upsert pela releitura), `situacaoDaContestacao` (tabela
  com `warning_*` ⇒ `consulta`, desconhecido ⇒ `aberta`; ganha/perdida ⇒ reabrir/encerrar a falha `contestada`).
  Atualizar `ID_POR_TIPO` (`webhookConnect.http.spec.ts:435`). `webhookConnect.http.spec.ts`: disputa de cobrança do próprio lojista ⇒ zero chamadas;
  conta de outro tenant ⇒ não grava; prefixo errado ⇒ `ignorado`; `.env.example`. *(inv. 1)*
- [x] **A9.** Job (T6, T8): disputas abertas com prazo vencido ou `verificadoEm` > 24 h ⇒ relê (`{ id, tenantId }`
  no `findMany`); reembolsadas sem aviso ⇒ `marcarDevolucaoAvisada` + `agendar(job, 0, jobIdReembolso(id))` (`reembolso-<id>`, **sem `:`**; teste
  do formato contra a regra do BullMQ); disputas de conta desconectada são puladas; exclui motivo
  nulo e declaração manual. Spec do formato da varredura. *(inv. 1)*
- [x] **A10.** E-mail `reembolso` (T8): `NotificacaoJob.sessaoId?`, ramo do render (sessão amarrada ao `pagamentoId`; `TITULO`/`abertura`
  exaustivos; destino do pagamento; textos
  integral, parcial do cliente e E3; nenhum texto do cliente no corpo — teste com nome malicioso), freio/carve-out/tetos
  intocados. *(inv. 1, 3)*
- [x] **A11.** Lista e histórico (T9): serviços, `montarHistoricoPagamento` puro (ordem, tipos), rotas com
  `ensurePapel("owner")` e `no-store`. HTTP: 401 sem auth, 402 sem assinatura, 403 não-dono, filtros, paginação
  (`temMais`; `pagaEm` nulo por último, desempate por id), outro tenant ⇒ itens vazios / 404 no histórico, nenhum id do Stripe na resposta. *(inv. 1, 2)*
- [x] **A12.** Resumo (T10): situações novas na ordem do T10 (`contestado` antes de `sem_devolucao`),
  `valorDevolvidoCentavos` também em andamento/falha, contestação só no painel; testes de tabela; fixtures
  (`minhasReservas.spec.ts:68`, `minhasReservas.servicos.spec.ts:140`).
- [x] **A13.** Gate `cobranca.gate.spec.ts`: rotas novas do painel no portão do módulo;
  `previaCancelamento`, `ListarPagamentosService`, `HistoricoPagamentoService` na lista "não alcança o Stripe";
  `CancelarReservaPorTokenService` e `ConsultarReservaPorTokenService` continuam nela; `previaCancelamento` também não
  alcança a COBRANÇA (`situacaoCobranca`/oferta). *(inv. 2)*
- [x] **A14.** Fumaça F6/F7 no `scripts/pagamentos-fumaca.ts` (mesma recusa de produção).

## agendar

- [x] **G1.** `lib/pagamento.ts` + spec: `clientePodeCancelar(status, pagamento, cancelamento)`,
  `textoPreviaCancelamento` (três tipos, valores e prazo formatados), `textoPagamentoResumo`/`rotuloCurtoPagamento`/
  `textoSituacao` com os estados novos e o `valorDevolvidoCentavos`, linha da regra de devolução (oferta opcional); fixture
  `pagamento.spec.ts:282`.
- [x] **G2.** `lib/api/agendamento.ts` + spec: `cancelarReservaPorToken(slug, token, input: CancelarReservaPorTokenInput = {})`
  com `CancelarReservaPorTokenInput.parse(input)` (forma exata do gate); `submissoes.gate.spec.ts` (tabela G2); `useCancelarReserva` recebe o input.
- [x] **G3.** `ReservaTokenPage`: botão para pago com prévia; confirmação com o texto; 409 da condição ⇒ refetch +
  mensagem; estados novos; `pagamento.gate.spec.ts` reescrito para a regra nova; `format.ts` com os códigos novos.
- [x] **G4.** `AgendarPage` e `RetornoPagamentoPage`: regra de devolução na escolha do meio (só com `oferta.devolucao`).

## painel

- [x] **P1.** `lib/pagamentoOnline.ts` + spec: textos do prazo (card, exemplo de R$ 100), situações novas
  (`reembolsado_parcial`, `sem_devolucao`, `contestado`), selo e texto da contestação, `mensagemCancelamentoPago` com
  contestação, `textoMotivoFalha("contestada")`, valor da devolução (`valorDevolvidoCentavos`) na linha e no toast, rótulos dos
  filtros e dos eventos do histórico; fixture `pagamentoOnline.spec.ts:32`.
- [x] **P2.** `ConfigPage`: campo do prazo no card (mesmo salvar e modal, diff), cache mesclando os dois campos,
  `camposGerais` sem o prazo (com teste); fallback do prazo; linha só de leitura para não-dono; `DefinirPagamentoOnline` não
  confere `podeCobrar` quando o modo não muda. Aceite: editar o fuso e salvar o prazo ⇒ selo "Alterações não salvas" continua.
- [x] **P3.** `PagamentosPage` + rota + aba do dono **só no desktop** + link no topo da Agenda (mobile, dono) +
  "Anterior/Próxima" por `temMais` + `usePagamentos` (chave primitiva, `placeholderData`); cancelar e reembolso manual
  invalidam o prefixo `["agendamento","pagamentos"]`.
- [x] **P4.** `ReservaDetalheSheet` (selo, histórico do dono, aviso de contestação no cancelar) e `AgendaCalendario`
  (selo "Contestado" em âmbar; "avise o responsável" para não-dono); histórico sob `["agendamento","reservas",id,"pagamento"]`;
  invalidações com `queryKey`.

## docs de sistema

- [x] **D1.** `roadmap.md`: 18c e #18 fechados ao mergear; itens novos a partir do **#141** (conferir branches abertas):
  devolução de cortesia pelo painel, direito integral quando o lojista remarca, valor devolvido real pelo
  `charge.refunded` parcial externo.
- [x] **D2.** `glossario.md` (Prazo de devolução, Contestação), `context-map.md` §6 (eventos de disputa),
  `invariantes.md` §2 reescrito nomeando o gatilho novo da exceção (pedido gravado pela rota de token na carve-out) e a
  releitura de disputas pelo webhook/job sem reconferir assinatura.

## Validação final (Definition of Done)

- [x] `pnpm --filter @aurea/contracts test` e `build` + smoke; rebuild de contracts/ui antes dos apps
- [x] `pnpm typecheck` e `pnpm lint` sem erros novos nos pacotes
- [x] `pnpm --filter @aurea/api test` verde (com `R2_PUBLIC_URL`), suítes da 0029 sem mudança de expectativa fora das
  listadas
- [x] `pnpm --filter @aurea/painel test` / `@aurea/agendar test` e builds verdes
- [x] Fumaça F6/F7 (Augusto, modo de teste, 2026-10-05) — resultados em §Fumaça
- [ ] Roteiro de deploy (risco 7): migrations ⇒ nova instância com `CANCELAMENTO_PAGO_CLIENTE=false` ⇒ derrubar a antiga ⇒ ligar
- [x] Fluxo manual (Augusto, 2026-10-05, como cliente e como estabelecimento): mudar o prazo; pagar; cancelar pelo token dentro do prazo (ver prévia, devolução, e-mail);
  fora do prazo (sem devolução); lista com filtros; histórico; disputa de teste com selo; cancelar pelo lojista com
  disputa (sem reembolso).

## Notas de implementação (2026-10-05)

- Implementado na `feat/0030-reembolso-prazo-estado-pagamento` (contracts → api → agendar → painel → docs), em commits
  pequenos. Desvios de forma em `plan.md` §Notas de implementação.
- Números: contracts 439 testes (+9); api 1635 (+98; 96 arquivos — HTTP do cancelamento pago +16, do painel +21,
  webhook Connect +4, serviços novos e gates); agendar 231 (+8); painel 288 (+24). `tsc --noEmit` e `eslint` limpos em
  api, agendar e painel; builds do painel e do agendar verdes.
- Migrations `20261005123934_0030_motivo_cancelada_pelo_cliente` e `20261005123935_0030_reembolso_prazo_contestacao`
  **aplicadas no banco de dev** (`migrate deploy`) e o Prisma Client gerado; a api de dev foi reiniciada pelo filho do
  ts-node-dev (memória de migrations).

**Pendente com o Augusto:**
1. assinar no endpoint Connect de teste os cinco eventos `charge.dispute.*` (`.env.example`) — ou usar o `stripe listen
   --forward-connect-to`;
2. a fumaça F6 (`--reembolsar-parcial pi_... --valor 10000`, com e sem `--com-tarifa`) e F7 (`--disputa pi_...`, pagando
   antes com o cartão 4000 0000 0000 0259);
3. o fluxo manual da Definition of Done;
4. no deploy: o roteiro do risco 7 (subir com `CANCELAMENTO_PAGO_CLIENTE=false`, derrubar a antiga, ligar).

## Fumaça (2026-10-05, conta de teste `acct_1TESTE0000000001`)

- **F6** ✅ reembolso parcial de R$ 100,00 numa cobrança de R$ 105,61 (1% = R$ 1,00):
  - sem `refund_application_fee` (o que a 0030 faz, Q1): `amount_refunded=10000`, tarifa da plataforma devolvida **0**;
  - com `refund_application_fee: true`: `amount_refunded=10000`, devolvidos **95** centavos do 1% (proporcional:
    100 × 10000 / 10561 ≈ 94,7, arredondado para cima pelo Stripe). Confirma a conta da Q1 e a **P2**.
- **F7** ✅ pagamento com o cartão 4000 0000 0000 0259:
  - a disputa nasceu com id **`du_`** (não `dp_`) — o prefixo que a **P3** marcava ⚠️; o `objetoIdValido` aceita os dois;
  - `status=needs_response` (⇒ `aberta`), `reason=fraudulent`, `amount=10561`, `due_by` preenchido;
  - **`payment_intent` veio preenchido** na disputa (**P4**): o pré-filtro no banco funciona;
  - o reembolso da cobrança contestada foi recusado com **`code=charge_disputed`**, `StripeInvalidRequestError`
    (**P5**) — exatamente o caso que caía no ramo genérico antes da correção da ordem do `catch`.
- Ainda não verificados (sem Pix na conta, como a F4 da 0029): reembolso parcial de Pix (**P6**) e o formato da disputa
  de Pix/MED.

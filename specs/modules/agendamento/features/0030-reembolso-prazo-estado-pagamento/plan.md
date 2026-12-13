# Plano — [0030] Reembolso pelo prazo do lojista, estado do pagamento e contestação

> Spec: [`spec.md`](./spec.md). Fatia **18c** do épico #18. Depende da `agendamento/0029` e da `core/0020`
> (mergeadas). Fatos de código contra o HEAD `dc6183e` de `staging`, lidos pelo kickoff e por dois leitores
> independentes (api/contracts/agendar e painel).

## Design técnico

### Visão geral

```
agendar                       api (public/:slug)                               job (BullMQ, 5 min)          Stripe (conta do lojista)
───────                       ──────────────────                               ───────────────────          ─────────────────────────
GET  /reservas/token/:t ────► ConsultarReservaPorToken (carve-out)
◄── ReservaPublica + cancelamento: PreviaCancelamento   ← lerPreviaCancelamento (só banco, pura)
POST /reservas/token/:t/cancelar { reembolsoEsperadoCentavos } (carve-out, SEM Stripe)
                        ────► CancelarReservaPorTokenService
                                ├─ prévia recalculada ≠ esperado ⇒ 409 CONDICAO_DE_REEMBOLSO_MUDOU (nada gravado)
                                ├─ com devolução ⇒ Escritor.cancelarPeloCliente   (reserva ⇒ cancelada + sessão
                                │                    paga ⇒ reembolso_pendente(cancelada_pelo_cliente, valor, tarifa))
                                └─ sem devolução ⇒ reserva ⇒ cancelada (condicional), sessão fica `paga`
                                                                               ReconciliarPagamentos
                                                                               ├─ reembolso_pendente ⇒ Reembolsar ─► refunds.create(amount, fee?)
                                                                               ├─ disputas abertas vencidas ⇒ relê ─► disputes.retrieve
                                                                               └─ reembolsadas sem aviso ⇒ e-mail "reembolso" (fila 0006)

Stripe ── POST /webhooks/stripe-connect (0020) ── charge.dispute.* ⇒ ProcessadorPagamentoConnect
            └─ sessão ← { tenantId (event.account), stripeContaId, paymentIntentId (pré-filtro do corpo) } NO BANCO
               ⇒ disputes.retrieve(acct da sessão) ⇒ confere PI ⇒ Escritor.registrarContestacao

painel ── PUT /config/pagamento-online { modo, prazoReembolsoHoras } (owner)
       ── GET /pagamentos?filtro&pagina (owner) · GET /reservas/:id/pagamento/historico (owner)
       ── POST /reservas/:id/cancelar (0029; com contestação ⇒ sem reembolso)
```

### Decisões técnicas

**T1. Modelo de dados** (migration aditiva `…_0030_reembolso_prazo_contestacao`).

```prisma
model AgendamentoConfig { … prazoReembolsoHoras Int @default(24) }   // H1; o PUT /config geral não toca

enum MotivoReembolso { … cancelada_pelo_cliente }                   // novo valor (ALTER TYPE … ADD VALUE)

model SessaoPagamento {
  …
  prazoReembolsoHoras      Int?      // H2: o prazo que o cliente viu (gravado no novaSessao); null = sessões da 0029
  reembolsoValorCentavos   Int?      // valor pedido; null = INTEGRAL (todos os motivos da 0029)
  reembolsoDevolveTarifa   Boolean   @default(true)   // refund_application_fee do pedido (G1 e falhas = true; cliente = Q1)
  encerradaEm              DateTime? // histórico (T9): carimbado no encerrarSessao
  reembolsoFalhouEm        DateTime? // histórico: carimbado no falharReembolso
  devolucaoAvisadaEm       DateTime? // e-mail "reembolso" enfileirado (T8); a migration carimba as já reembolsadas
  contestacoes             ContestacaoPagamento[]
}

enum SituacaoContestacao { consulta aberta ganha perdida encerrada }   // rev. 2: consulta = warning_* (não bloqueia)

model ContestacaoPagamento {
  id               String   @id @default(uuid())
  tenantId         String
  sessaoId         String
  sessao           SessaoPagamento @relation(fields: [sessaoId], references: [id], onDelete: Restrict)
  stripeContaId    String                       // = sessao.stripeContaId (releitura no job)
  stripeDisputeId  String   @unique
  situacao         SituacaoContestacao
  statusStripe     String                       // cru, para o log e para o mapeamento (T6)
  motivo           String                       // `reason` do Stripe, traduzido só na tela (lista fechada + "outro")
  valorCentavos    Int
  prazoRespostaEm  DateTime?                    // evidence_details.due_by
  abertaEm         DateTime
  encerradaEm      DateTime?
  verificadoEm     DateTime?
  criadoEm         DateTime @default(now())
  atualizadoEm     DateTime @updatedAt
  @@index([tenantId])
  @@index([tenantId, situacao])
  @@index([sessaoId])
  @@index([situacao, prazoRespostaEm])
  @@map("agendamento_contestacoes_pagamento")
}
```

- Nomes reais (rev. 2, I5 da api): a sessão é `@@map("agendamento_sessoes_pagamento")` (`schema.prisma:1043`); a tabela
  nova segue a convenção, `@@map("agendamento_contestacoes_pagamento")`, e entra no `PADRAO_SQL_CRU` do
  `pagamentoWriters.gate.spec.ts:39`.
- Migration com passo de dados: `UPDATE agendamento_sessoes_pagamento SET "devolucaoAvisadaEm" = now() WHERE status = 'reembolsada'`
  (nenhum e-mail retroativo das devoluções da fumaça/teste da 0029).
- `ALTER TYPE "MotivoReembolso" ADD VALUE` não roda dentro de transação em versões antigas do Postgres: migration
  separada, gerada pelo `prisma migrate dev --create-only` e conferida (memória de migrations).

**T2. Escritor único** (`EscritorPagamentoReserva`) — métodos novos, mesmas regras (`tenantId` + estado de origem no
`where`; transições que tocam duas tabelas numa `$transaction`). O gate `pagamentoWriters.gate.spec.ts` passa a listar
`contestacaoPagamento` entre os modelos protegidos.

| método | efeito |
|---|---|
| `novaSessao` | + `prazoReembolsoHoras` (da oferta, T4) |
| `cancelarPeloCliente` | `$transaction`: reserva `{ id, tenantId, status: "confirmada" } ⇒ cancelada` **e** sessão `{ id, tenantId, status: "paga", contestacoes: { none: { tenantId, situacao: { in: ["aberta","perdida"] } } } } ⇒ reembolso_pendente` (+ `motivoReembolso: cancelada_pelo_cliente`, `reembolsoValorCentavos`, `reembolsoDevolveTarifa`, `reembolsoSolicitadoEm`, `proximaTentativaEm: null`). Qualquer `count 0` desfaz |
| `cancelarPagoSemReembolso` | reserva `{ id, tenantId, status: { not: "cancelada" } } ⇒ cancelada` — só reserva; usado fora do prazo e com contestação (cliente e lojista). A sessão continua `paga` |
| `encerrarSessao` / `falharReembolso` | + carimbo `encerradaEm` / `reembolsoFalhouEm` |
| `pedirDevolucaoTarifa` | `where` ganha `reembolsoValorCentavos: null` **e** `reembolsoDevolveTarifa: true`: o complemento do 1% (`DevolverTarifaPlataformaService.ts:60`, que devolve `fee.amount − amount_refunded`) **nunca** roda num reembolso parcial — senão devolveria a tarifa inteira (Q1-b já é proporcional pelo próprio Stripe; Q1-a não devolve nada) |
| `solicitarReembolsoDoPago` (lojista, 0029) | `where` da sessão ganha o mesmo `contestacoes: { none: aberta|perdida }`; o chamador decide antes (T5) e este filtro é a defesa na corrida |
| `registrarContestacao` | upsert por `{ stripeDisputeId }` **com** `tenantId`/`sessaoId` conferidos: `create` (P2002 ⇒ `update`); `update` via `updateMany({ where: { stripeDisputeId, tenantId, sessaoId } })` — a disputa de outra sessão/tenant nunca é tocada |
| `carimbarContestacao` | `verificadoEm` (rodízio do job) |
| `marcarDevolucaoAvisada` | `{ id, tenantId, status: "reembolsada", devolucaoAvisadaEm: null } ⇒ agora`; `count 1` = esta chamada enfileira o e-mail (exatamente uma vez) |

**T3. Prévia do cancelamento — função pura + leitor** (`services/pagamentos/previaCancelamento.ts`, **sem** import de
Stripe; entra na lista "não alcança o Stripe" do `cobranca.gate.spec.ts`).

```ts
type Previa =
  | { tipo: "com_devolucao"; reembolsoCentavos; taxaRetidaCentavos; prazoAte: Date }
  | { tipo: "fora_do_prazo"; reembolsoCentavos: 0; taxaRetidaCentavos: 0; prazoAte: Date }
  | { tipo: "contestado"; reembolsoCentavos: 0; taxaRetidaCentavos: 0; prazoAte: null };

calcularPreviaCancelamento({ valorServicosCentavos, totalCentavos, primeiroInicio, prazoHoras, contestado, agora })
//   contestado ⇒ "contestado";  agora ≤ primeiroInicio − prazoHoras·1h ⇒ com_devolucao(valorServicos, total − valorServicos)
//   senão ⇒ fora_do_prazo
lerPreviaCancelamento(prisma, tenantId, reservaId, agora): Promise<Previa | null>
//   null se a reserva não está `confirmada` ou não tem sessão `paga` (pagamento por { reservaId, tenantId },
//   sessão por { id: sessaoPagaId, tenantId }); prazo = sessao.prazoReembolsoHoras ?? config.prazoReembolsoHoras;
//   primeiroInicio = min(itens.inicio) por { tenantId, reservaId }; contestado = contestação aberta|perdida da sessão
```

- `montarReservaPublica` (visão cliente, `opcoes.pagamento !== false`) acrescenta `cancelamento` (contrato:
  `PreviaCancelamento | null`, datas em ISO no fuso do tenant via `instanteISO`). O e-mail (`{ pagamento: false }`) não
  lê.
- Fronteira inclusiva (`≤`), relógio injetado (`Relogio`), teste de tabela: 1 s antes/no/depois do limite, prazo 0,
  sessão sem carimbo (usa a config), reserva com dois itens (o mais cedo), contestação ganha (não bloqueia).

**T4. Prazo na configuração e na oferta.**

- Contrato: `PRAZO_REEMBOLSO_HORAS = { padrao: 24, min: 0, max: 720 }`; `AgendamentoConfig` (saída) ganha
  `prazoReembolsoHoras` (`AgendamentoConfigInput` **não**: o `PUT /config` o descarta por strip, como o
  `pagamentoOnline`, `index.ts:297,348`); `DefinirPagamentoOnlineInput = { modo, prazoReembolsoHoras?: int 0..720 }`
  estrito (ausente = mantém); resposta `PagamentoOnlineDefinido` + `prazoReembolsoHoras`.
- `DefinirPagamentoOnlineService`: grava os dois no mesmo `upsert` (o `create` completo da 0029 ganha o campo). ⚠️ Hoje o
  `podeCobrar` é conferido para **todo** modo ≠ desligado (`DefinirPagamentoOnlineService.ts:33-42`); passa a ser conferido
  **só quando o modo pedido é ligado e diferente do gravado** — senão o lojista com a conta suspensa (E4) não muda o prazo
  (rev. 2, 3 dos fronts / M6 da api). Teste HTTP: modo ligado gravado + conta suspensa + só o prazo ⇒ 200.
- `configSelect` (`selects.ts:111-121`) e o default do `ObterConfigService` acompanham.
- `OfertaPagamentoService` acrescenta `devolucao: { prazoHoras, valorCentavos: preço }` à `OfertaPagamento`; o
  `IniciarPagamentoService` passa `oferta.devolucao.prazoHoras` ao `novaSessao` (o carimbo de H2 sai do **mesmo**
  objeto que o cliente viu nesta ida ao pagamento).

**T5. Cancelamentos.**

- **Pelo cliente** (`CancelarReservaPorTokenService`, carve-out, sem Stripe):
  0. **chave de operação** `CANCELAMENTO_PAGO_CLIENTE` (env, default `false` — ver §Ajustes da rodada 2): `false` ⇒ o comportamento da 0029 (`409
     RESERVA_PAGA` para reserva paga). Serve ao roteiro de deploy (risco 7) e de freio (risco 6). Corpo lido com
     `CancelarReservaPorTokenInput.parse(req.body ?? {})` (a rota não usa `exigeJson`; um `<form>` de outro site chega com
     `{}` e cai no 409 seguro — guard 6);
  1. reserva por `{ tenantId, token }` (404); já `cancelada` ⇒ idempotente, como hoje (o corpo é ignorado);
  2. pagamento por `{ reservaId, tenantId }`: inexistente ou `encerrado` ⇒ fluxo de hoje (o campo do corpo é ignorado);
     `em_andamento` ⇒ `409 RESERVA_PAGA` (como hoje);
  3. `pago` com a sessão em `reembolsada`/`reembolso_*` (o lojista já devolveu pelo Stripe numa reserva ativa,
     `ProcessarEventoPagamentoService.ts:112-118`) ⇒ **fluxo de hoje**, corpo ignorado — é o que acontece hoje
     (`CancelarReservaPorTokenService.ts:92`; rev. 2, I1 da api). Com a sessão `paga`: `previa = lerPreviaCancelamento(...)`;
  4. `reembolsoEsperadoCentavos` ausente ⇒ `409 REEMBOLSO_NAO_CONFIRMADO`; diferente de `previa.reembolsoCentavos` ⇒
     `409 CONDICAO_DE_REEMBOLSO_MUDOU`. Nada é gravado. (O `AppError` não carrega payload, `AppError.ts:1-12`: o agendar
     relê a reserva e mostra a prévia nova.)
  5. `com_devolucao` (o valor gravado é **sempre** `previa.reembolsoCentavos`, nunca o do corpo — teste) ⇒ `cancelarPeloCliente({ valor: previa.reembolsoCentavos, devolveTarifa:
     DEVOLVE_TARIFA_NO_CANCELAMENTO_DO_CLIENTE })` (constante em `constantes.ts`, valor decidido no **Q1**). `false` ⇒
     relê: reserva já cancelada (outro clique, o lojista) ⇒ responde o estado atual, sem e-mail; contestação chegou no
     meio ⇒ recalcula a prévia ⇒ `409 CONDICAO_DE_REEMBOLSO_MUDOU`;
  6. `fora_do_prazo` / `contestado` ⇒ `cancelarPagoSemReembolso` (condicional);
  7. `aoCancelar` só na transição real (como hoje). O reembolso fica para o job (H6) — **nenhum** import novo que
     alcance o `StripeClient` (o gate prova).
- **Pelo lojista** (`CancelarReservaPainelService.ts:63-130`, 0029): antes do `solicitarReembolsoDoPago`, se a sessão
  paga tem contestação `aberta|perdida` ⇒ `cancelarPagoSemReembolso` e a resposta diz `pagamento.situacao =
  "contestado"`; o modal do painel avisa antes (critério 19). Sem contestação, nada muda (G1). `solicitarReembolsoDoPago`
  devolvendo `false` ⇒ **relê** (hoje `if (!ok) return`, `CancelarReservaPainelService.ts:132`, responderia 200 sem
  cancelar): contestação chegou na corrida ⇒ `cancelarPagoSemReembolso`; reserva já cancelada ⇒ responde o estado (rev. 2,
  I4 da api).

**T6. Contestação no webhook Connect.**

- `ProcessadorPagamentoConnect.ts`: `TipoEventoPagamento` e `TIPOS_EVENTO_PAGAMENTO` + os cinco
  `charge.dispute.*` (P1); `objetoIdValido`: disputa ⇒ prefixo `dp_` ou `du_` (P3); `ResultadoPagamentoConnect` +
  `"contestacao_registrada"`.
- `ProcessarEventoConnectService.eventoDePagamento` (`:107-128`): o `payment_intent` do corpo vira pré-filtro também
  para `charge.dispute.*` (mesma regex `^pi_`), **só** para procurar no banco.
- `ProcessarEventoPagamentoService.contestacao(e)`: sessão por `{ tenantId, stripeContaId, paymentIntentId:
  piDoCorpo }` em qualquer status com dinheiro; não achou ⇒ `sem_pagamento` (zero chamadas). Achou ⇒
  `disputes.retrieve(objetoId, {}, { stripeAccount: sessao.stripeContaId, timeout, maxNetworkRetries: 0 })`; `id`
  diferente ou `payment_intent` relido ≠ `sessao.paymentIntentId` ⇒ `ignorado` + log. Senão
  `Escritor.registrarContestacao` com os campos **relidos**.
- Despacho (rev. 2, M1 da api / guard 8): `processar` trata `charge.dispute.*` **antes** do ramo final (`:34-37` manda
  tudo o que não é checkout/`charge.refunded` para `reembolso()`), e `objetoIdValido` testa `dp_`/`du_` **antes** do
  `default` `re_`/`pyr_` (`ProcessadorPagamentoConnect.ts:58-62`).
- Mapeamento (`situacaoDaContestacao`, puro, teste de tabela): `warning_needs_response|warning_under_review` ⇒ `consulta`
  (pré-disputa: **não** bloqueia reembolso — o reembolso integral a encerra sem tarifa, docs.stripe.com/disputes/how-disputes-work;
  rev. 2, I3 do Stripe); `needs_response|under_review` ⇒ `aberta`; `won` ⇒ `ganha`; `lost` ⇒ `perdida`; `warning_closed|prevented` ⇒ `encerrada`;
  desconhecido ⇒ `aberta` + log (fail-safe: bloqueia reembolso automático, H7). `encerradaEm` = agora quando sai de
  `aberta`.
- `motivo`: o `reason` cru, só `[a-z_]{1,40}` (senão `"outro"`); a tela traduz uma lista fechada.
- Os `funds_*` não mudam nada além da releitura (o status relido decide); assiná-los evita perder a transição quando o
  `updated` não vem.
- `.env.example`: os cinco eventos na lista do endpoint de **contas conectadas**; ordem de deploy (assinar antes de
  publicar a 0030 não quebra nada: hoje caem em `ignorado`).

**T7. Reembolso parcial — `ReembolsarSessaoService`** (`:87-104`).

- `refunds.create({ payment_intent, amount: sessao.reembolsoValorCentavos ?? undefined, refund_application_fee:
  sessao.reembolsoDevolveTarifa, reason: "requested_by_customer" })`. Chave inalterada
  (`aurea-reembolso:${id}:${tentativa}`): os parâmetros são fixos por sessão (gravados no pedido).
- `reembolsoExistente` (`:183-193`): o alvo passa a ser `reembolsoValorCentavos ?? totalCentavos` (um reembolso parcial
  nosso que estourou o tempo é adotado; um reembolso **maior** feito pelo lojista também cobre).
- **Antes de qualquer chamada ao Stripe** (rev. 2, guard 1 — o bloqueante da 1ª rodada): contestação `aberta|perdida` da
  sessão (`contestacaoPagamento.count({ where: { tenantId, sessaoId, situacao: { in: ["aberta","perdida"] } } })`) ⇒
  `falharReembolso("contestada")`, **zero** chamadas, em **todos** os motivos (G1 incluso). Um reembolso adiado por saldo
  (até 85 dias) não pode sair depois de o cliente contestar: ele receberia duas vezes. O `findMany` de pendentes do job
  (`ReconciliarPagamentosService.ts:96-104`) ganha o mesmo filtro (com `tenantId` na relação).
- **Ordem do `catch`** (rev. 2, B1 do Stripe / I2 da api — defeito herdado da 0029): `charge_disputed`,
  `refund_disputed_payment` e os erros de saldo são `invalid_request_error` e hoje caem no ramo `:120-133` (lista, não acha,
  `falhaGenerica`, 24 tentativas ⇒ `sem_resposta`) — inclusive a recusa do **Pix** por saldo, que nunca chegava ao
  adiamento. Passam a ser testados **antes** daquele ramo; o mock do spec ganha `rawType: "invalid_request_error"`.
- `failure_reason: "charge_for_pending_refund_disputed"` (`Refunds.d.ts:93`) num reembolso relido (serviço e webhook
  `refund.*`) ⇒ `falharReembolso("contestada")`.
- Saída da falha `contestada` (rev. 2, I3 da api): disputa `ganha`/`encerrada` ⇒ escritor `reabrirReembolso`
  (`reembolso_falhou` com falha `contestada` ⇒ `reembolso_pendente`, tentativa nova); `perdida` ⇒ falha
  `contestacao_perdida`, fora das pendências (o cliente já recebeu pelo banco). `MotivoFalhaReembolso` + `contestada`,
  `contestacao_perdida`. Feito pelo `registrarContestacao`'s chamador (processador e job) depois da gravação.
- **Alvo parcial nas pendências e no reembolso manual** (rev. 2, I3 da api): `ReembolsoManualService.ts:65` e o item da
  pendência usam `reembolsoValorCentavos ?? totalCentavos` (contrato `ItemPendenciaPagamento` + `valorDevolverCentavos`).
- **Devolução integral externa sobre um parcial pendente** (M7 da api, guard 9): no `charge.refunded` relido com
  `amount_refunded ≥ totalCentavos`, `reembolsoExterno` grava `reembolsoValorCentavos = null` (resumo e e-mail: integral).
- `ProcessarEventoPagamentoService.reembolso` (`:71-72`) e `ReembolsarSessaoService` (`:143-150`) continuam chamando
  `pedirDevolucaoTarifa`; o filtro do T2 impede o complemento em parcial.

**T8. E-mail "pagamento devolvido" (#136).**

- `TipoEventoNotificacao` + `"reembolso"`; `NotificacaoJob` ganha `sessaoId?` (só neste tipo).
- **Disparo num lugar só, pelo job** (em vez de quatro chamadas espalhadas — `concluirReembolso` em
  `ReembolsarSessaoService:143`, `ProcessarEventoPagamentoService:71`, `reembolsoExterno` em `:115` e em
  `ReembolsoManualService:87`): passo novo da rodada, sessões `reembolsada` com `devolucaoAvisadaEm: null`,
  `reembolsoDeclaradoPor: null`, `motivoReembolso` **não nulo** (H8: devolução espontânea do lojista numa reserva
  ativa tem motivo nulo, `ProcessarEventoPagamentoService.ts:113`), até 50 ⇒ `marcarDevolucaoAvisada` ganha ⇒
  `fila.agendar(job, 0, jobIdReembolso(sessaoId))` = `reembolso-<sessaoId>` (jobId determinístico: dedupe no BullMQ).
  ⚠️ **Sem `:`**: o BullMQ 6.1 rejeita id com `:` que não tenha 3 partes (`bullmq/dist/cjs/classes/job.js:909-912`), e o
  e-mail se perderia sempre, com a marca já gravada; helper com teste do formato (rev. 2, B1 da api). Falha ao enfileirar ⇒
  log; a marca já foi feita (perder um aviso é melhor que mandar dois — declarado).
- `RenderizarNotificacaoService`: ramo `reembolso` lê `PagamentoReserva` por `{ reservaId, tenantId }` e a sessão por
  `{ id: sessaoId, tenantId, pagamentoId: pagamento.id, status: "reembolsada" }` (guard 5); destino = `pagamento.consumidorEmail`; corpo: valor devolvido
  (`reembolsoValorCentavos ?? totalCentavos`), meio, o que não volta (cliente: a taxa), prazo de aparecer, e para o E3
  ("não foi possível confirmar seu horário"). **Nada** digitado pelo cliente no corpo (0021). Sessão/pagamento
  ausente ⇒ `null` (descarta). O `ProcessarNotificacaoService` (freio do tenant, carve-out, tetos) vale igual.

**T9. Painel — lista e histórico (owner).**

- `GET /modules/agendamento/pagamentos` + `ensurePapel("owner")`, `ListarPagamentosQuery = { filtro: enum, pagina:
  int ≥ 1 (≤ 500), porPagina: 20 fixo }` estrito. `ListarPagamentosService`: `sessaoPagamento.findMany({ where: {
  tenantId, status: { in: COM_DINHEIRO }, ...filtro }, orderBy: [{ pagaEm: { sort: "desc", nulls: "last" } }, { id: "desc" }], skip, take: porPagina + 1 })` ⇒
  `temMais`; cada salto por `tenantId` (pagamento ⇒ reserva ⇒ itens), como `PendenciasPagamentoService.ts:39-53`.
  Filtros: `pago` (status `paga`), `devolvido` (`reembolsada`, valor nulo), `parcial` (`reembolsada`, valor não nulo),
  `em_andamento` (`reembolso_pendente|reembolso_falhou`), `contestado` (`contestacoes: { some: { tenantId } }`). Item: cliente,
  início do 1º atendimento, meio, total, devolvido, situação do resumo (T10), contestação resumida, `reservaId` (para
  abrir o detalhe). `Cache-Control: no-store`.
- `GET /modules/agendamento/reservas/:reservaId/pagamento/historico` + owner: `montarHistoricoPagamento` (pura) sobre
  as sessões (`criadoEm`, `pagaEm`, `encerradaEm`, `reembolsoSolicitadoEm` + motivo + valor, `reembolsadaEm`,
  `reembolsoFalhouEm` + motivo, `reembolsoDeclaradoEm`) e as contestações (`abertaEm`, `encerradaEm` + situação), em
  ordem; `{ eventos: [{ quando, tipo, meio?, valorCentavos?, motivo? }] }`. Reserva de outro tenant ⇒ 404.
- Os dois **não** importam o Stripe (lista "não alcança" do gate) e entram na lista "não alcança o Stripe" do gate (não existe "lista de leitura"; M9 da api).

**T10. Resumo do pagamento** (`montarPagamentoResumo.ts`, `situacaoDoResumo` `:19-35`).

- `SituacaoPagamentoResumo` + `"reembolsado_parcial"` e `"sem_devolucao"`; `PagamentoResumo` + `valorDevolvidoCentavos:
  int | null` e `contestacao: { situacao, prazoRespostaEm } | null` (só na visão `painel`; o cliente recebe `null`).
- `situacaoDoResumo(status, visao, { parcial, reservaCancelada, contestado })`, nesta ordem (rev. 2, 6 dos fronts / M10 da
  api): `paga` + reserva cancelada + contestação `aberta|perdida` ⇒ `contestado` (**as duas visões**; o agendar tem texto
  próprio); `paga` + reserva cancelada ⇒ `sem_devolucao`; `reembolsada` + parcial ⇒ `reembolsado_parcial`; o resto como na
  0029. `valorDevolvidoCentavos = reembolsoValorCentavos ?? totalCentavos` em `reembolso_pendente|reembolso_falhou|reembolsada`
  ("devolução em andamento · R$ 100,00", não R$ 105,61 — rev. 2, 7 dos fronts), `null` nos demais; os textos do agendar e do
  painel passam a usá-lo. Numa reserva **ativa** contestada a situação segue `pago` e o selo vem do campo `contestacao`. `lerPagamentoResumo` lê
  também `reserva.status` (por `{ id, tenantId }`) e a contestação mais recente da sessão (por `tenantId`).
- Leitura tolerante: o painel não faz parse da resposta (cast, `apps/painel/src/lib/api/agendamento.ts:26`); o agendar
  não faz parse da `ReservaPublica` no cancelar (`apps/agendar/src/lib/api/agendamento.ts:127-137`). Os enums novos
  exigem deploy conjunto (risco 2 da spec).

**T11. agendar.**

- `ReservaTokenPage`: `podeCancelar = clientePodeCancelar(r.status, pagamento, r.cancelamento)` (status ≠ cancelada e,
  se pago, com prévia); o `confirmar` mostra o texto da prévia (`textoPreviaCancelamento`, em `lib/pagamento.ts`) e chama
  `cancelar.mutate({ reembolsoEsperadoCentavos })` só com pagamento; `409 CONDICAO_DE_REEMBOLSO_MUDOU` ⇒ `refetch` +
  mensagem "As condições mudaram; confira de novo". A mensagem `MENSAGEM_CANCELAR_RESERVA_PAGA` sai (fica para
  pagamento em andamento).
- `lib/api/agendamento.ts:127`: `cancelarReservaPorToken(slug, token, input: CancelarReservaPorTokenInput = {})` com corpo
  `CancelarReservaPorTokenInput.parse(input)` — a forma exata que o `submissoes.gate.spec.ts` aceita (`:43-47`, `:86-88`),
  com a linha nova na tabela G2 (rev. 2, 1 dos fronts). A invalidação depois do 409 fica no `useCancelarReserva`; com
  `prazoAte` já vencido, a página relê antes de abrir o confirm.
- `pagamento.gate.spec.ts:77-82` é **reescrito** para a regra nova (o regex de hoje trava o comportamento antigo).
- `textoPagamentoResumo` (`lib/pagamento.ts:334`): estados novos; "devolvidos integralmente" só no integral.
- Escolha do meio (AgendarPage **e** `RetornoPagamentoPage.tsx:253-293`, que também oferece trocar de meio): uma linha com
  a regra de devolução quando `oferta.devolucao` vier. O campo é **opcional** no contrato: o agendar faz
  `SituacaoPagamento.parse` (`apps/agendar/src/lib/api/agendamento.ts:234`), e uma api sem o campo não pode quebrar a tela
  de retorno (rev. 2, 2 dos fronts / M5 da api). `rotuloCurtoPagamento` (`lib/pagamento.ts:348`, `MinhasReservasPage.tsx:237`),
  `textoSituacao("cancelada")` (`:144-148`) e `MENSAGENS.RESERVA_PAGA` revistos.
- `format.ts` (`MENSAGENS`, `:51`): `CONDICAO_DE_REEMBOLSO_MUDOU`, `REEMBOLSO_NAO_CONFIRMADO`.
- `minhasReservas.gate.spec.ts:83` (cancelar invalida a lista) continua.

**T12. painel.**

- `ConfigPage` (card "Pagamento online", `:493+`): campo "Devolução quando o cliente cancela" (`<select>` nativo com
  0, 2, 6, 12, 24, 48, 72, 168 h e o valor atual se for outro), no **mesmo** estado/salvar/modal do modo (`:196-205`,
  `:251`, `:627-645`), o diff ganha a linha; só o dono edita. `useDefinirPagamentoOnline` mescla `pagamentoOnline` **e**
  `prazoReembolsoHoras` no cache (`useAgendamentoConfig.ts:24-32`); `camposGerais` (`:136-140`) passa a tirar o prazo
  também, para não resetar o formulário geral (0029, N3 dos fronts).
- Página **Pagamentos** `agendamento/pagamentos` dentro de `<ExigeAssinatura>` (`routes.tsx:141-148`): com a assinatura
  vencida o dono a perde, como perde a Agenda (consequência já aceita na 0029, §Invariantes 2; declarada). Aba **só para o
  dono e só no menu desktop** (`AppLayout.tsx:114`); no mobile, cujo grid já está apertado (`AppLayout.tsx:57-58,141-146`), o
  acesso é um link "Pagamentos" no topo da Agenda, para o dono (rev. 2, 5 dos fronts). Não-dono que abre a URL lê "Peça ao
  responsável pela conta" (o servidor responde 403). Filtros em botões; paginação "Anterior / Próxima" por `temMais` (o
  `Paginacao` do admin exige `total`, `apps/admin/src/components/Paginacao.tsx:3-16`); chave **primitiva**
  `["agendamento","pagamentos","lista",filtro,pagina]` com `placeholderData` (`useReservas.ts:23-29`). Cancelar e o reembolso
  manual invalidam o prefixo `["agendamento","pagamentos"]`; o histórico fica sob `["agendamento","reservas",id,"pagamento"]`
  (o `invalidar` atual o alcança). Os filtros "Pagos" e "Contestados" se sobrepõem de propósito (declarado no rótulo).
- `ReservaDetalheSheet` (`:126-139`): selo "Contestado" (todos), histórico (dono, colapsável, `useHistoricoPagamento`
  habilitado só para o dono e com pagamento); `mensagemCancelamentoPago` (`lib/pagamentoOnline.ts:155`) cobre a
  contestação.
- `AgendaCalendario` (selo "Pago", 0029) ganha "Contestado" em **âmbar** (`primaria` é o tom de sucesso,
  `ReservaDetalheSheet.tsx:19-24`); para não-dono, "avise o responsável pela conta". `textoMotivoFalha` +
  `"contestada"`. Invalidações sempre com `queryKey` (`sessao.gate.spec.ts` G6); cancelar invalida também a lista de
  pagamentos.

## Mudanças no contrato (@aurea/contracts)

Na folha `modules/agendamento/pagamento.ts` (só `zod`, sem ciclo — `index.ts:955-961`):

```ts
export const PRAZO_REEMBOLSO_HORAS = { padrao: 24, min: 0, max: 720 } as const;
export const PrazoReembolsoHoras = z.number().int().min(0).max(720);
export const DevolucaoPagamento = z.object({ prazoHoras: PrazoReembolsoHoras, valorCentavos: z.number().int().nonnegative() });
// OfertaPagamento + devolucao: DevolucaoPagamento.optional()   (rev. 2: o agendar faz parse da SituacaoPagamento)
export const SituacaoPagamentoResumo = z.enum(["pago","reembolso_em_andamento","reembolsado","reembolsado_parcial",
  "reembolso_falhou","sem_devolucao","contestado"]);   // "contestado" só no painel (lojista cancelou com disputa)
export const SituacaoContestacao = z.enum(["consulta","aberta","ganha","perdida","encerrada"]);
// ItemPendenciaPagamento + valorDevolverCentavos (alvo parcial); MotivoFalhaReembolso + "contestada", "contestacao_perdida"
export const ContestacaoResumo = z.object({ situacao: SituacaoContestacao, prazoRespostaEm: z.string().nullable() });
// PagamentoResumo + valorDevolvidoCentavos: int.nullable(), contestacao: ContestacaoResumo.nullable()
export const PreviaCancelamento = z.object({
  tipo: z.enum(["com_devolucao","fora_do_prazo","contestado"]),
  reembolsoCentavos: z.number().int().nonnegative(), taxaRetidaCentavos: z.number().int().nonnegative(),
  prazoAte: z.string().nullable()
});
export const CancelarReservaPorTokenInput = z.object({
  reembolsoEsperadoCentavos: z.number().int().min(0).max(10_000_000).optional()
}).strict();
export const FiltroPagamentos = z.enum(["todos","pago","devolvido","parcial","em_andamento","contestado"]);
export const ListarPagamentosQuery = z.object({ filtro: FiltroPagamentos.default("todos"),
  pagina: z.coerce.number().int().min(1).max(500).default(1) }).strict();
export const ItemPagamento = z.object({ reservaId, consumidorNome: nullable, inicio: string, meio, totalCentavos,
  valorDevolvidoCentavos, situacao: SituacaoPagamentoResumo, contestacao: ContestacaoResumo.nullable() });
export const PaginaPagamentos = z.object({ itens: z.array(ItemPagamento), temMais: z.boolean() });
export const EventoHistoricoPagamento = z.object({ quando: z.string(), tipo: z.enum([
  "tentativa_criada","pago","tentativa_encerrada","devolucao_pedida","devolvido","devolucao_falhou",
  "devolucao_declarada","contestacao_aberta","contestacao_encerrada"]), meio: MeioPagamento.nullable(),
  valorCentavos: z.number().int().nullable(),
  motivo: z.union([MotivoReembolsoPublico, MotivoFalhaReembolso, MotivoContestacao]).nullable() });   // enums fechados (rev. 2)
export const HistoricoPagamento = z.object({ eventos: z.array(EventoHistoricoPagamento) });
// DefinirPagamentoOnlineInput + prazoReembolsoHoras: PrazoReembolsoHoras.optional(); PagamentoOnlineDefinido idem (obrigatório)
// MotivoFalhaReembolso + "contestada"
```

- `index.ts`: `AgendamentoConfig` (saída) + `prazoReembolsoHoras` (default 24); `ReservaPublica` + `cancelamento:
  PreviaCancelamento.nullable()`; `TipoEventoNotificacao` + `"reembolso"`. O `ReservaResumida` (`consumidor.ts:141`,
  `.strict()`) só muda pelo `PagamentoResumo`.
- Respostas não `.strict()` (0029, N8 dos fronts); entradas estritas. Smoke de runtime do pacote buildado.

## Verificação das invariantes (evidências)

| Invariante | Como é garantida nesta feature | Evidência (arquivo:linha / decisão) |
|-----------|-------------------------------|-------------------------------------|
| Isolamento por tenant | Cancelar por token: reserva por `{ tenantId, token }` (`CancelarReservaPorTokenService.ts:36-39`), pagamento/sessão/itens/contestação por `tenantId`, transição reserva+sessão numa `$transaction` condicional (T2). Webhook de disputa: tenant ← `ContaRecebimento` por `event.account` (`ProcessarEventoConnectService.ts:72-76`); sessão no banco por `{ tenantId, stripeContaId, paymentIntentId }` **antes** do Stripe; releitura com o `acct_` da sessão e PI conferido; `registrarContestacao` com `tenantId`+`sessaoId` no `where`. Lista/histórico: `withTenant` ← `req.user`, cada salto por `tenantId` (molde `PendenciasPagamentoService.ts:39-53`). E-mail: job `{ tenantId, reservaId, sessaoId }`, render relê por `tenantId`. Job: varredura de sistema (`{ id, tenantId }`). | T2, T3, T5, T6, T8, T9; `invariantes.md` §1 (0029) |
| Entitlement | Rotas novas do painel no router do módulo (`routes.ts:95` `use` com `ensureEntitlement`) + `ensurePapel("owner")`; teste HTTP 401/402/403. Cancelar/ler por token **seguem na carve-out e fora do grafo do Stripe**: o `cobranca.gate.spec.ts` (`:372-399`) ganha `previaCancelamento.ts`, `ListarPagamentosService`, `HistoricoPagamentoService` na lista "não alcança o Stripe" e continua provando que `CancelarReservaPorTokenService` não alcança. O reembolso do cliente é do **job** (exceção já declarada, `invariantes.md` §2). O webhook de disputa não reconfere a assinatura (só registra). | `cobranca.gate.spec.ts:228-399`; `publicRoutes.ts:85,246,255`; H6 |
| Superfície pública endurecida | Nenhuma rota pública nova; o cancelar mantém `rateLimitPublicoCriacao` e `TokenOpaco` (`publicRoutes.ts:254-265`); corpo estrito com teto; o valor do cliente só é **comparado**; devolução limitada ao `valorServicosCentavos` gravado; uma devolução por sessão (`paga ⇒ reembolso_pendente` condicional); a prévia só na leitura por token, sem id do Stripe; 404 indistinto mantido. | T3, T5; `AppError.ts`; critérios 24, 7–9 |

## Verificação de premissas

| # | Premissa | Status | Evidência |
|---|---|---|---|
| P1 | SDK tem os eventos `charge.dispute.{created,updated,closed,funds_withdrawn,funds_reinstated}` | ✅ | `stripe@22.5.0` `cjs/resources/Events.d.ts:78, 504-556` |
| P2 | `refunds.create` aceita `amount` (parcial) e devolve a `application_fee` **proporcionalmente** com `refund_application_fee` | ✅ + **F6** (0 sem a opção; 95 de 100 com ela) | `cjs/resources/Refunds.d.ts:428-429, 467-469` |
| P3 | `Dispute` tem `payment_intent`, `charge`, `amount`, `reason`, `status` (enum com `warning_*`, `won`, `lost`, `prevented`), `evidence_details.due_by`; ids `dp_` (e `du_` em alguns meios) | ✅ tipos + **F7** (id `du_` numa disputa de cartão) | `cjs/resources/Disputes.d.ts:30-93, 212, 237`; prefixo `du_` e disputa de Pix (MED) conferidos na **fumaça F7** — prefixo inesperado cai em `ignorado` + o job não acha; degradação: sem selo |
| P4 | O `payment_intent` vem no corpo do evento de disputa | ✅ **F7** (preenchido na disputa) | usado só como pré-filtro; `null` ⇒ `ignorado` (F7 registra) |
| P5 | O Stripe recusa reembolso de cobrança em disputa com `charge_disputed`/`refund_disputed_payment` | ✅ **F7** (`charge_disputed`, `StripeInvalidRequestError`) | `cjs/resources/PaymentIntents.d.ts:713` (`type Code`); o caminho normal nem tenta (H7) |
| P6 | Reembolso parcial de Pix | ⚠️ docs sustentam | sem Pix na conta de teste (F4/#139); a fumaça F6 roda no cartão |
| P7 | Não existe prazo de cancelamento no sistema | ✅ (achado) | `schema.prisma:310-331`; `CancelarReservaPorTokenService.ts:52-58` |
| P8 | O cancelamento por token é a única porta do cliente (Minhas reservas troca o id pelo token) | ✅ | `MinhasReservasPage.tsx:217`; `AbrirMinhaReservaService` devolve `{ token }`; `publicRoutes.ts:254` |
| P9 | O gate de cobrança proíbe Stripe no cancelar por token (carve-out) | ✅ (respeitado por H6) | `cobranca.gate.spec.ts:372-399` |
| P10 | O job da 0029 reembolsa qualquer sessão `reembolso_pendente` | ✅ | `ReconciliarPagamentosService.ts:95-111` |
| P11 | `DevolverTarifaPlataformaService` devolve `fee.amount − amount_refunded` (inteiro) | ✅ ⇒ T2 bloqueia em parcial | `DevolverTarifaPlataformaService.ts:60-62` |
| P12 | `NotificacaoJob` só carrega chaves; o render relê; jobId determinístico via `agendar(…, 0, id)` | ✅ | `FilaNotificacoes.ts:9-28` |
| P13 | O painel não faz parse das respostas; o agendar não parseia a resposta do cancelar | ✅ | `apps/painel/src/lib/api/agendamento.ts:26`; `apps/agendar/src/lib/api/agendamento.ts:127-137` |
| P14 | Não há rota owner-only no painel; o dono é checado inline | ✅ | `RecebimentosPage.tsx:46`, `AppLayout.tsx:72-74` |
| P15 | `ALTER TYPE … ADD VALUE` em migration Prisma | ⚠️ | migration própria e conferida no dev; teste no `migrate deploy` |

**Fumaça** (`scripts/pagamentos-fumaca.ts`, mesma CLI e recusa de produção da 0029): **F6** reembolso parcial de uma
sessão de cartão paga, uma vez com `refund_application_fee: false` e outra com `true`, imprimindo
`application_fee.amount_refunded` e o `balance_transaction` (confirma a conta do Q1); **F7** pagamento com o cartão de
teste que gera disputa (`4000000000000259`), registra o id, o `payment_intent` no corpo do evento e o status; e tenta
reembolsar a cobrança em disputa para registrar o código (P5). Execução do Augusto, com a conta de teste.

## Arquivos por app (criar/alterar)

### contracts
- **alterar** `modules/agendamento/pagamento.ts` (+ spec), `modules/agendamento/index.ts`

### api
- **alterar** `prisma/schema.prisma` + **criar** 2 migrations (`…_0030_motivo_cliente` com o `ADD VALUE`; `…_0030_reembolso_prazo_contestacao`)
- **alterar** `services/pagamentos/`: `EscritorPagamentoReserva.ts`, `pagamentoWriters.gate.spec.ts`, `ReembolsarSessaoService.ts`,
  `ProcessarEventoPagamentoService.ts`, `ReconciliarPagamentosService.ts`, `OfertaPagamentoService.ts`,
  `IniciarPagamentoService.ts`, `DefinirPagamentoOnlineService.ts`, `montarPagamentoResumo.ts`, `errosStripe.ts`, `constantes.ts`
- **criar** `services/pagamentos/previaCancelamento.ts`, `ListarPagamentosService.ts`, `HistoricoPagamentoService.ts`
  (+ `montarHistoricoPagamento`), `situacaoDaContestacao.ts`
- **alterar** `services/reservas/CancelarReservaPorTokenService.ts`, `CancelarReservaPainelService.ts`, `montarReservaPublica.ts`,
  `services/config/ObterConfigService.ts`, `services/selects.ts`, `services/notificacoes/{FilaNotificacoes,RenderizarNotificacaoService}.ts`,
  `publicRoutes.ts`, `routes.ts`, `cobranca.gate.spec.ts`
- **alterar** `core/recebimentos/ProcessadorPagamentoConnect.ts`, `services/ProcessarEventoConnectService.ts`,
  `webhookConnect.http.spec.ts`, comentário do ledger (`schema.prisma:895`)
- **alterar** `.env.example` (eventos), `scripts/pagamentos-fumaca.ts` (F6, F7)
- **testes** (tarefas A*)

### painel
- **criar** `pages/agendamento/PagamentosPage.tsx`, `components/Paginacao.tsx`, `hooks/usePagamentos.ts`
- **alterar** `routes.tsx`, `components/AppLayout.tsx`, `pages/agendamento/ConfigPage.tsx`, `hooks/useAgendamentoConfig.ts`,
  `hooks/useReservas.ts`, `lib/api/agendamento.ts`, `lib/pagamentoOnline.ts` (+ spec), `components/ReservaDetalheSheet.tsx`,
  `components/AgendaCalendario.tsx`, `pages/agendamento/AgendaPage.tsx`

### agendar
- **alterar** `pages/ReservaTokenPage.tsx`, `pages/AgendarPage.tsx`, `lib/pagamento.ts` (+ spec), `lib/api/agendamento.ts` (+ spec),
  `hooks/useAgendamento.ts`, `lib/format.ts`, `submissoes.gate.spec.ts`, `pagamento.gate.spec.ts`

### specs / system
- **alterar** `roadmap.md` (18c ▶/✅, itens novos a partir do **#141**), `glossario.md` (Prazo de devolução, Contestação),
  `context-map.md` §6 (eventos de disputa), `invariantes.md` §2 (o cancelar por token grava o pedido e o job devolve)

## Ordem de execução

contracts → api: schema/migrations → escritor + gate → prévia (pura + leitor) → config/oferta/carimbo →
cancelar por token → reembolso parcial → cancelar do lojista com contestação → webhook de disputa → job (disputas +
e-mail) → render do e-mail → lista + histórico + rotas → gates (cobrança, escritor) → fumaça → agendar → painel → docs.

## Riscos / rollback

1. **Mexer no cancelar por token.** Sem pagamento, o caminho é o de hoje (testes HTTP existentes sem mudança de
   expectativa); a mudança só alcança reserva com sessão `paga`.
2. **Reembolso parcial errado.** O valor sai do `valorServicosCentavos` gravado; a chave por sessão+tentativa e a lista
   antes de criar seguram duplicidade; o complemento do 1% é bloqueado em parcial (T2). F6 confere no Stripe.
3. **Enum novo em `MotivoReembolso`**: migration separada (P15).
4. **Deploy conjunto** api + painel + agendar (enums do resumo).
5. **E-mail perdido** se a fila cair entre a marca e o enfileiramento: aceito (melhor que duplicar); o estado está na
   página da reserva.
6. **Rollback** (rev. 2, I6 da api): um Prisma Client antigo **lança** ao ler uma linha com `cancelada_pelo_cliente` (todo
   `findFirst` de sessão sem `select`). Reverter só o código **não é seguro**: o caminho é correção à frente ou desligar
   `CANCELAMENTO_PAGO_CLIENTE` (volta o `409 RESERVA_PAGA`) mantendo o código novo. Rollback de código inevitável: esperar o job
   zerar os pendentes `cancelada_pelo_cliente` e rodar o SQL de remapeamento do `tasks.md` (só as **reembolsadas**, rótulo
   ⇒ `sessao_encerrada`).
7. **Deploy sem sobreposição** (guard 3): o worker roda no processo da api (`server.ts:9`), e a instância antiga reembolsaria
   **integralmente**, com o 1%, um pedido parcial. Roteiro: migrations ⇒ nova instância com `CANCELAMENTO_PAGO_CLIENTE=false`
   ⇒ derrubar a antiga ⇒ ligar. Eventos de disputa podem ser assinados antes (hoje caem em `ignorado`).
8. **1% numa contestação perdida fica com a plataforma** (rev. 2, I4 do Stripe): o Stripe tira do lojista o valor e a tarifa
   da disputa; a `application_fee` não volta sozinha (docs.stripe.com/connect/disputes). Coerente com D1; declarado.
9. **Pix e os 90 dias de reembolso** (I2 do Stripe): já cobertos pelo E5 da 0029 — Pix só com o último atendimento a ≤ 80
   dias (`OfertaPagamentoService.ts:76-84`), e todo cancelamento pelo cliente é antes do atendimento.
10. **Releituras de disputa concorrentes** (M2 da api): `create` + P2002 ⇒ `update`, fora de transação; duas releituras podem
   gravar fora de ordem. O estado sai sempre da releitura e o job relê em até 24 h; declarado.
11. **O carimbo do prazo** sai da oferta recalculada no `IniciarPagamento` (`:117-118`), não da oferta do hold que o cliente viu
   (M4 da api): a janela é de minutos; declarado em H2.

## Emendas (revisão 2, 2026-10-05 — resposta à 1ª rodada de validação)

Quatro validadores independentes: crítica da api **GO com ajustes** (1 bloqueante), crítica dos apps web **GO com
ajustes**, revisor do fluxo de dinheiro no Stripe **GO com ajustes** (1 bloqueante), `invariantes-guard` **GO com ajustes /
GO com ajustes / NO-GO** (superfície). Todos os achados foram conferidos na fonte antes de entrar.

| Achado | Origem | Onde entrou |
|---|---|---|
| reembolso pendente feito pelo job depois de uma contestação (o cliente recebe duas vezes) | guard 1 (**bloqueante**) | T7 (checagem no banco antes do Stripe, todos os motivos), job |
| `charge_disputed`/saldo caem no ramo `invalid_request` (herdado da 0029; Pix por saldo nunca adiava) | Stripe B1 (**bloqueante**) · api I2 | T7 (ordem do `catch`, mock com `rawType`) |
| jobId `reembolso:<id>` rejeitado pelo BullMQ | api B1 (**bloqueante**) | T8 (`reembolso-<id>`, teste do formato) |
| reserva com devolução externa ficava presa em `RESERVA_PAGA` | api I1 | T5.3 |
| falha parcial sem saída (manual e pendência pelo total; `contestada` eterna) | api I3 | T7 (alvo parcial, `reabrirReembolso`, `contestacao_perdida`) |
| `solicitarReembolsoDoPago` falso = 200 sem cancelar | api I4 | T5 (lojista) |
| nome da tabela no SQL; convenção `agendamento_*`; gate de SQL cru | api I5 | T1 |
| rollback com enum novo quebra o Prisma antigo | api I6 | risco 6, chave `CANCELAMENTO_PAGO_CLIENTE` |
| sobreposição de instâncias no deploy reembolsa integral | guard 3 | risco 7, T5.0 |
| exceção do §2 mais larga que o texto | guard 2 | D2 (texto novo do §2), teste fora da carve-out ⇒ 402 |
| `warning_*` bloqueava reembolso legítimo | Stripe I3 | T6 (`consulta`), T1 |
| `charge_for_pending_refund_disputed` | Stripe I1 | T7 |
| 1% em contestação perdida | Stripe I4 | risco 8 (declarado, D1) |
| Pix e os 90 dias | Stripe I2 | risco 9 (já coberto pelo E5) |
| corpo do cancelar fora da forma do gate G2 | fronts 1 | T11 |
| `devolucao` obrigatória quebrava a tela de retorno; regra de devolução faltava nela | fronts 2 · api M5 | contrato (opcional), T11 |
| prazo não salvava com a conta suspensa | fronts 3 · api M6 | T4 |
| `Paginacao` do admin exige `total`; aba no mobile; paywall | fronts 4, 5 | T12 |
| `contestado` sem regra; valor da devolução em andamento | fronts 6, 7 · api M10 | T10 |
| `tenantId` nas relações; sessão amarrada ao pagamento no render | guard 4, 5 | T2, T7, T8, T9 |
| despacho e prefixo da disputa antes do default | api M1 · guard 8 | T6 |
| `pagaEm` nulo na ordenação; carimbo do prazo da oferta recalculada; releituras concorrentes; externo integral sobre parcial | api M2, M3, M4, M7 · guard 9 | T9, riscos 10–11, T7 |
| testes que quebram (fixtures, `ID_POR_TIPO`, `RESERVA_PAGA`, `TITULO`) | api M8 | tarefas A5, A8, A10, G1, P1 |

## Ajustes da rodada 2 do `invariantes-guard` (2026-10-05)

Rodada 2: **GO / GO / GO com ajustes** — o bloqueante da rodada 1 foi dado como resolvido. Ajustes aplicados:

| Achado | Ajuste |
|---|---|
| devolução **parcial** durante uma `consulta` não fecha a consulta com garantia (o cliente poderia receber R$ 100 + R$ 105,61) | T7: `consulta` bloqueia pedidos **parciais** (cliente) como `aberta`; libera só o **integral** (G1 e E3). A prévia do cliente mostra `contestado` com consulta aberta. F7 registra |
| checagem prévia descartava um reembolso já em curso | T7: com `reembolsoId` presente, a checagem de contestação só **relê** (`retrieve`) e decide pelo reembolso lido; nunca zera o id nem cria outro |
| `reabrirReembolso` | `where`: `{ id, tenantId, status: "reembolso_falhou", reembolsoFalha: "contestada", contestacoes: { none: { tenantId, situacao: { in: ["aberta","perdida"] } } } }`, com teste. O texto da falha `contestada` no painel diz "aguarde o resultado da contestação" e **não** oferece "já devolvi pelo Stripe" (uma devolução manual menor não seria adotada e o reabrir devolveria de novo) |
| chave de operação | `CANCELAMENTO_PAGO_CLIENTE` no molde `z.enum(["true","false"]).transform` (`env.ts:20-22`; `z.coerce.boolean` leria `"false"` como verdadeiro), **default `false`** (o roteiro do risco 7 liga depois de a instância antiga cair); `.env.example` de dev com `true` |
| releitura de disputas pelo job | pula conta com `desconectadaEm` (senão `account_invalid` em laço), como o webhook (`ProcessarEventoConnectService.ts:75-77`) |

## Notas de implementação (2026-10-05)

Desvios de forma achados ao implementar, nenhum de comportamento prometido:

- **Contestação no job de reembolso:** em vez de filtrar o `findMany` de pendentes (o que deixaria a sessão contestada
  pendente para sempre), o job a pega como sempre e o `ReembolsarSessaoService` a fecha em `reembolso_falhou("contestada")`
  com **zero** chamadas ao Stripe — o mesmo efeito de segurança, com o estado resolvido (e o aviso da Agenda explica).
- **Releitura da disputa num serviço só** (`AtualizarContestacaoService`), usado pelo webhook e pelo job; ele também
  reabre a devolução travada (ganha/encerrada) e tira a falha das pendências (perdida).
- **`registrarContestacao` não move a data de encerramento** numa releitura de disputa já encerrada (carimba só quando
  está nula; reaberta, limpa).
- **Reembolso manual recusa a falha por contestação** (`409 REEMBOLSO_EM_CONTESTACAO`) no servidor, além de o painel não
  mostrar o botão; as **pendências** deixam de contar a falha `contestacao_perdida`.
- **Cancelar por token com a sessão já em `reembolso_*`** numa reserva ativa (devolução feita pelo lojista no Stripe)
  cancela como uma reserva sem pagamento — antes, `reembolso_pendente` contava como pago e dava `409 RESERVA_PAGA`.
- **Leitura defensiva de `reembolsoValorCentavos`** (`!= null`): uma linha sem o campo é tratada como integral, nunca
  como `amount: undefined`.
- **Histórico** é um componente só (`HistoricoPagamento` em `PagamentosPage.tsx`), usado também no detalhe da Agenda.
- **Dev local:** `CANCELAMENTO_PAGO_CLIENTE=true` foi acrescentado ao `.env` e ao `.env.dev` da api (não versionados);
  o default do código é `false`.

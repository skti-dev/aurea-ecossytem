# Plano — [0029] Cobrar o pagamento na reserva

> Spec: [`spec.md`](./spec.md). Fatia **18b** do épico #18. Depende da `core/0020` (mergeada).
> ⚠️ **Revisão 3** (2026-09-25). A revisão 1 levou **NO-GO dos quatro validadores**; a revisão 2 levou
> três "GO com ajustes" e um NO-GO na invariante 3 (ver `critique.md` e `invariantes-guard.md`). A
> revisão 3 corrige o texto no lugar e registra o mapa em §Emendas (rev. 2 e rev. 3), no fim. Os fatos de código vêm
> de quatro leitores independentes e dos quatro validadores, com `arquivo:linha`, contra o HEAD
> `2fab852` de `staging`.

## Design técnico

### Visão geral

```
agendar                         api (public/:slug, withTenant → ensureEntitlement)            Stripe (conta do lojista)
───────                         ──────────────────────────────────────────────────            ─────────────────────────
POST /reservas/hold ──────────► CriarHoldService (+ OfertaPagamentoService)
◄── HoldCriado + pagamento: { modo, valorServicos, opcoes:[{meio,taxa,total}] } | null
(etapa "dados": local | cartão | Pix)
  local ──► POST /confirmar (como hoje; recusa se obrigatório)
  agora ──► POST /reservas/:id/pagamento ─► IniciarPagamentoService   [trava Redis pagamento:<id>]
                                   ├─ confere hold (Redis) + recalcula a oferta
                                   ├─ encerra a sessão anterior no Stripe (se houver) — falhou ⇒ 503
                                   ├─ prazo absoluto (75 min) · teto de 3 sessões · tetos por IP e por tenant
                                   ├─ prolonga reserva + travas
                                   ├─ Escritor.novaSessao ("criando", chave aurea-sessao:<sessaoId>)
                                   ├─ checkout.sessions.create ─────────────────────────────────► sessão (31 min)
                                   └─ Escritor.registrarSessao ⇒ { url }
  navigate(retorno, replace) + window.location.assign(url) ──────────────────────────────────► Checkout
◄──────────── success_url / cancel_url: APP_AGENDAR_URL/:slug/pagamento/:reservaId?retorno=… ─
RetornoPagamentoPage ─► POST …/pagamento/situacao { segredoHold }   (limitador próprio)
                          └─ SituacaoPagamentoService ⇒ Finalizar (cooldown, fail-open) ⇒ { situacao, token? }
                     ─► POST …/pagamento/no-local { segredoHold }  (opcional ou oferta nula)
                          └─ PagarNoLocalService ⇒ encerra a sessão ⇒ confirma com os dados gravados

Stripe ── POST /webhooks/stripe-connect (0020) ── ProcessarEventoConnectService
            └─ checkout.session.* | refund.updated | refund.failed | charge.refunded
                 ⇒ ProcessadorPagamentoConnect (token DI; impl do agendamento)
                 ⇒ sessão ← { tenantId, stripeContaId: event.account, id do objeto } NO BANCO, antes do Stripe
                 ⇒ FinalizarPagamentoService | AtualizarReembolso

BullMQ "agendamento-reconciliacao-pagamentos" (5 min) ── ReconciliarPagamentosService
            ├─ sessões criando/aberta/processando vencidas ⇒ Finalizar (expira / cancela o PI do Pix)
            └─ sessões reembolso_pendente com próxima tentativa vencida ⇒ ReembolsarSessaoService

painel ── POST /reservas/:id/cancelar ⇒ CancelarReservaPainelService (reembolso gravado na mesma
                                         transação) ⇒ ReembolsarSessaoService (fail-open)
       ── PUT /config/pagamento-online (owner) · GET /pagamentos/pendencias
```

### Decisões técnicas

**T1. Modelo de dados** (migration aditiva `…_0029_pagamento_na_reserva`). **Duas tabelas**: o
pagamento **da reserva** (1:1) e as **sessões** de Checkout (1:N, no máximo 3). O dinheiro vive na
sessão: cada sessão tem o próprio meio, valores, `PaymentIntent` e reembolso. Assim, um pagamento que
cai numa sessão substituída ou encerrada **tem linha** e é devolvido (achado 5 da api / 2 do Stripe).

```prisma
enum ModoPagamentoOnline { desligado opcional obrigatorio }     // precedente ModoObservacao (schema:199-203)
enum MeioPagamento { cartao pix }
enum StatusPagamentoReserva { em_andamento pago encerrado }
enum MotivoEncerramentoPagamento { expirado falhou no_local conta_inacessivel reserva_cancelada limite }
enum StatusSessaoPagamento {
  criando             // linha gravada, chamada ao Stripe em curso ou sem resposta (sem URL entregue)
  aberta              // sessão criada, URL entregue
  processando         // Checkout concluído sem dinheiro (Pix: QR gerado, aguardando o app do banco)
  paga
  encerrada           // expirada, recusada, substituída, cancelada — sem dinheiro
  reembolso_pendente
  reembolsada
  reembolso_falhou    // o lojista reembolsa pelo painel do Stripe (aviso na Agenda)
}
enum MotivoReembolso {
  cancelada_pelo_estabelecimento horario_indisponivel valor_divergente sessao_encerrada
  estabelecimento_suspenso   // pagamento que chega com o tenant suspenso pelo admin (rev. 3, guard R2-9)
}

model AgendamentoConfig { … pagamentoOnline ModoPagamentoOnline @default(desligado) }

model Reserva { … pagamento PagamentoReserva? }                 // lado reverso (achado 18 da api)

model PagamentoReserva {
  id                    String   @id @default(uuid())
  tenantId              String
  reservaId             String   @unique
  reserva               Reserva  @relation(fields: [reservaId], references: [id], onDelete: Restrict)
  status                StatusPagamentoReserva @default(em_andamento)
  motivoEncerramento    MotivoEncerramentoPagamento?
  valorServicosCentavos Int
  segredoHash           String                   // sha256 do segredoHold (a situação confere)
  consumidorNome        String                   // os dados vão para a Reserva SÓ na confirmação
  consumidorTelefone    String
  consumidorEmail       String
  consumidorId          String?                  // sessão do consumidor (0023), para lembrar os dados
  prazoMaximo           DateTime                 // primeira ida ao pagamento + 75 min (E2)
  sessoesCriadas        Int      @default(0)     // teto 3 (E2)
  sessaoPagaId          String?  @unique
  verificadoEm          DateTime?                // cooldown da situação e ordem do job
  sessoes               SessaoPagamento[]
  criadoEm              DateTime @default(now())
  atualizadoEm          DateTime @updatedAt
  @@index([tenantId])
  @@index([tenantId, status])
  @@map("pagamento_reserva")
}

model SessaoPagamento {
  id                       String   @id @default(uuid())
  tenantId                 String
  pagamentoId              String
  pagamento                PagamentoReserva @relation(fields: [pagamentoId], references: [id], onDelete: Restrict)
  stripeContaId            String                    // SNAPSHOT do acct_ (reembolso na conta certa após reconexão)
  meio                     MeioPagamento
  status                   StatusSessaoPagamento @default(criando)
  taxaCentavos             Int
  totalCentavos            Int
  tarifaPlataformaCentavos Int
  tabelaTarifas            String
  expiraEm                 DateTime                  // expires_at da sessão (fixado ANTES da chamada)
  checkoutSessionId        String?  @unique
  checkoutUrl              String?
  paymentIntentId          String?  @unique
  pixExpiraEm              DateTime?
  pixInstrucoesUrl         String?
  pagaEm                   DateTime?
  motivoReembolso          MotivoReembolso?
  reembolsoId              String?  @unique
  reembolsoSolicitadoEm    DateTime?
  reembolsadaEm            DateTime?
  reembolsoExterno         Boolean  @default(false)  // feito pelo lojista no Stripe dele
  reembolsoDeclaradoPor    String?                   // userId do dono que declarou "já devolvi" sem prova no Stripe
  reembolsoDeclaradoEm     DateTime?
  tarifaPlataformaDevolvidaEm DateTime?             // applicationFees.createRefund concluído (chave aurea-taxa:<sessaoId>)
  tarifaPlataformaPendente Boolean  @default(false)  // devolver o 1% é devido e ainda não foi feito (o job retenta)
  reembolsoTentativas      Int      @default(0)
  proximaTentativaEm       DateTime?
  reembolsoFalha           String?                   // código curto ("saldo", "conta_inacessivel", "sem_resposta"…)
  verificadoEm             DateTime?
  criadoEm                 DateTime @default(now())
  atualizadoEm             DateTime @updatedAt
  @@index([tenantId])
  @@index([tenantId, status])                          // disjuntor e pendências (rev. 3)
  @@index([pagamentoId])
  @@index([status, expiraEm])
  @@index([status, proximaTentativaEm])
  @@map("sessao_pagamento")
}
```

- `onDelete: Restrict`: registro de dinheiro não some em cascata (nenhum código apaga `Reserva` hoje).
- **A reserva não ganha status novo.** Durante o pagamento ela continua `hold`, com `expiraEm`
  prolongado. Isso preserva a ocupação (`ReservasOcupadasProvider.ts:62-78`), o guard `AGENDAMENTO_AFETADO`
  (`VerificarAgendamentosAfetadosService.ts:94-95`) e os contratos `StatusReserva`/`StatusReservaPainel`.
- **Os dados do consumidor ficam no pagamento até a confirmação** (nota da api): gravá-los no hold faria
  um hold cancelado aparecer em "Minhas reservas" (`ListarMinhasReservasService.ts:86`), revelar token
  (`AbrirMinhaReservaService.ts:37`) e disparar `aoCancelar` para quem nunca confirmou.

**T2. Escritor único: `EscritorPagamentoReserva`** (um arquivo; gate `pagamentoWriters.gate.spec.ts` no
molde de `contaRecebimentoWriters.gate.spec.ts`, cobrindo **as duas** tabelas). Toda escrita leva
`tenantId` no `where` e **toda transição é condicional no status de origem** (`updateMany`; `count` decide).
Transições que tocam reserva **e** pagamento são **uma `$transaction`** (achado 17 da api).

| método | efeito |
|---|---|
| `abrirPagamento` | create do `PagamentoReserva` (`prazoMaximo = agora + 75 min`, dados, hash). `P2002` (clique duplo) ⇒ o chamador relê por `{ tenantId, reservaId }` |
| `novaSessao` | `$transaction`: `pagamento.updateMany({ id, tenantId, status: em_andamento, sessoesCriadas: { lt: 3 } }) ⇒ +1` e create da sessão `criando` com valores, meio, snapshot do `acct_` e `expiraEm`. `count 0` ⇒ `LIMITE_DE_TENTATIVAS` |
| `registrarSessao` | `criando ⇒ aberta` (+ `checkoutSessionId`, `checkoutUrl`) |
| `marcarProcessando` | `aberta ⇒ processando` (+ `paymentIntentId`, `pixExpiraEm`, `pixInstrucoesUrl`) |
| `encerrarSessao` | `criando|aberta|processando ⇒ encerrada`. Com `liberarReserva`, e se nenhuma outra sessão viva: `reserva.updateMany({ id, tenantId, status: "hold" }) ⇒ expiraEm: agora` — **não** usado em troca de meio nem no "no local" (achado 3 da api). ⚠️ O lado da reserva é **best-effort**: `count 0` (reserva já cancelada/confirmada) **não** aborta; só a transição da sessão decide (rev. 3, N5 da api) |
| `confirmarNoLocal` | `$transaction`: reserva `hold ⇒ confirmada` (condicional **com `expiraEm: { gt: agora }`**, com os dados do pagamento) **e** pagamento `em_andamento ⇒ encerrado(no_local)`. Qualquer `count 0` aborta (rev. 3, N4 da api; prazo no `where`, rodada 3 R3-3) |
| `atualizarDados` | dados do consumidor no pagamento `em_andamento`, só sem sessão `aberta`/`processando` (o cliente corrige um e-mail depois de um 503; rev. 3, N2 dos fronts) |
| `confirmarPago` | `$transaction`: sessão `aberta|processando ⇒ paga` (+ `paymentIntentId`, `pagaEm`); pagamento `em_andamento ⇒ pago` (+ `sessaoPagaId`); reserva `updateMany({ id, tenantId, status: "hold", expiraEm: { gt: agora } }) ⇒ confirmada` com os dados do pagamento. Variante `confirmarPagoSemReserva` para a reserva já confirmada no local (T7). Qualquer `count 0` aborta |
| `confirmarPagoTardio` | igual, com a reserva `hold` **sem** a condição de `expiraEm` — só chamado com as travas do horário tomadas (T7, E3) |
| `devolverSessao` | `$transaction`: sessão `aberta|processando|encerrada ⇒ reembolso_pendente` (+ PI, motivo); se pedida, reserva `hold ⇒ cancelada` e pagamento `em_andamento ⇒ encerrado`. **Nunca** a partir de `paga` (evita "reserva confirmada com o dinheiro devolvido", achado 6 da api) |
| `solicitarReembolsoDoPago` | `$transaction`: reserva `status ≠ cancelada ⇒ cancelada` e sessão `paga ⇒ reembolso_pendente(cancelada_pelo_estabelecimento)` — o cancelamento do lojista |
| `registrarReembolso` / `adiarReembolso` / `concluirReembolso` / `falharReembolso` | `reembolso_pendente` (+ id, tentativas, `proximaTentativaEm`) ⇒ `reembolsada` / `reembolso_falhou`. `adiarReembolso` incrementa `reembolsoTentativas` e **zera `reembolsoId`** quando o reembolso anterior falhou (a próxima criação usa chave nova, T12) |
| `reembolsoFalhouDepois` | `reembolsada ⇒ reembolso_pendente` (novo pedido, chave nova) — um reembolso `succeeded` pode falhar em até 30 dias (docs.stripe.com/refunds; rev. 3, N3 do Stripe) |
| `reembolsoExterno` | `paga|reembolso_pendente|reembolso_falhou ⇒ reembolsada` com `reembolsoExterno: true`, **só** com `reembolsoId` nulo e sem reembolso nosso na `refunds.list` (rev. 3, N9 da api). O `falharReembolso` **zera o `reembolsoId`**, para que o reembolso feito à mão pelo lojista depois de uma falha tire o aviso sozinho (rodada 3, R3-8 da api) |
| `reembolsoManual` | `reembolso_falhou ⇒ reembolsada` com `reembolsoExterno: true`, `reembolsoDeclaradoPor`, `reembolsoDeclaradoEm`. Regras no T14 (rodada 3): **nunca** marca `tarifaPlataformaPendente` — a declaração sem prova não devolve o 1% (guard R3-2) |
| `pedirDevolucaoTarifa` / `concluirDevolucaoTarifa` | marca/limpa `tarifaPlataformaPendente`; só chamados com um reembolso **lido** no Stripe (adotado, `charge.refunded` relido) num motivo que devolve o 1% (rodada 3, R3-5 da api) |
| `encerrarPagamento` | `em_andamento ⇒ encerrado` (+ motivo) |
| `reivindicarVerificacao` | cooldown (`verificadoEm`), molde da 0020 |

O docstring declara o desvio do "um `execute()` por serviço" (`apps/api/CLAUDE.md`), como o
`EscritorContaRecebimento`. O mesmo gate proíbe ler `.metadata` **e** `.client_reference_id` em
`modules/agendamento/services/pagamentos/` (achado 9 do guard).

**T3. Taxa — função pura em `@aurea/contracts`** (`modules/agendamento/pagamento.ts`, **folha**: não
importa nada do módulo, ver §Contrato):

```ts
export const TABELA_TARIFAS_PAGAMENTO_ONLINE = {
  versao: "stripe-br-2026-09",
  plataformaBp: 100,                                  // 1% sobre o PREÇO
  minimoCentavos: 50,                                 // cartão e Pix (achado 9 do Stripe)
  pixMaximoCentavos: 300000,
  meios: { cartao: { bp: 399, fixoCentavos: 39 }, pix: { bp: 119, fixoCentavos: 0 } }
} as const;

/** Menor total T com  T − (⌈T·bp/10⁴⌉ + fixo) − plataforma ≥ preço.  Aritmética inteira. */
export function calcularTaxaPagamentoOnline(precoCentavos, meio, tabela = …)
  : { tarifaPlataformaCentavos; taxaCentavos; totalCentavos }
```

- `plataforma = ⌈preço · 1%⌉`. A tarifa do Stripe estimada com **teto**: pela tabela o lojista recebe
  `preço` ou `preço + 1`, nunca menos. Conferido por script (1 a R$ 4.000, passo 7, dois meios) e por dois
  validadores. Exemplos que viram teste: R$ 100 ⇒ cartão **10561**, Pix **10222**; R$ 35 cartão ⇒ 3723.
- Em cobrança direta com `application_fee_amount` o lojista recebe `total − tarifa do Stripe − tarifa da
  plataforma`, sem tarifa sobre a tarifa (docs.stripe.com/connect/direct-charges). IOF não se aplica a
  conta BR (docs.stripe.com/payments/pix). Impostos sobre a tarifa, se houver, são E1 (fumaça F1 imprime
  `fee_details`).

**T4. Oferta — `OfertaPagamentoService`** (hold, iniciar, no-local, `/confirmar`):

1. `modo = config.pagamentoOnline`; `desligado` ⇒ `null`.
2. `situacaoCobranca(prisma, tenantId)` — helper **novo, só leitura**, em
   `core/recebimentos/services/situacaoCobranca.ts`: `findUnique({ where: { tenantId } })` + `estadoDaLinha`
   (`projetarContaRecebimento.ts:25-27`) ⇒ `{ podeCobrar, pixAtivo, stripeContaId }`. Sem Stripe.
   `!podeCobrar` ⇒ `null` (E4).
3. **Fail-closed de ambiente:** a chave é de **produção** quando **não** começa com `sk_test_` nem
   `rk_test_` (inclui chave restrita `rk_live_`, rev. 3, guard R2-2). Em produção, `APP_AGENDAR_URL`
   precisa ser `https:` com host diferente de `localhost`/`127.0.0.1`/`::1`; senão ⇒ `null` (e aviso no
   boot). O default `http://localhost:5174` (`env.ts:71`) mandaria o cliente pagante para localhost. A
   fumaça usa a mesma regra para recusar produção.
4. `preco = Σ itens.valorCentavos`; `preco === 0` ⇒ `null`.
5. Meios, com `total ≥ 50` para os dois: **cartão**; **Pix** se `pixAtivo`, `total ≤ 300000` e
   `max(itens.inicio) − agora ≤ 80 dias` (E5). Nenhum ⇒ `null`.

`null` = fluxo de hoje. Com `obrigatorio` e oferta `null`, o `/confirmar` aceita (E4).

**T5. Iniciar — `IniciarPagamentoService`** (`POST …/reservas/:reservaId/pagamento`).
Corpo `IniciarPagamentoInput = { segredoHold, meio, dados?: { nome, telefone, email } }` estrito,
**sem valor**. `dados` é obrigatório na primeira ida (quando não há `PagamentoReserva`) e **aceito**
enquanto não houver sessão `aberta`/`processando` (`atualizarDados`: o cliente corrige um e-mail depois
de um 503); fora disso é ignorado. O agendar não guarda dado pessoal (achado 12 dos fronts).

1. `reserva = findFirst({ id, tenantId, status: "hold" })`, `expiraEm > agora`, e **prova de dono**:
   todas as travas do carrinho com dono = `segredoHold` (`conferirDonoDoHold.ts`, extraído de
   `ConfirmarReservaService.ts:54-76`) **ou**, se já existe `PagamentoReserva`, o `segredoHash` confere
   (um Redis reiniciado sem persistência não derruba quem já está pagando; rev. 3, N8 da api).
2. **Oferta recalculada** (T4). `null` ⇒ `409 PAGAMENTO_INDISPONIVEL`; meio fora ⇒ `409 MEIO_INDISPONIVEL`.
   `null` é **estado do servidor** (conta, ambiente, preço), e só ele dispensa o modo obrigatório (T6).
3. `PagamentoReserva` da reserva: não existe ⇒ `dados` obrigatório (`400`), e `abrirPagamento` (com a
   sessão do consumidor, o e-mail provado vence — 0023 D8); `P2002` ⇒ relê. `pago` ⇒ `409
   PAGAMENTO_JA_CONFIRMADO`; `encerrado` ⇒ `409 PAGAMENTO_ENCERRADO` (recomeçar).
4. **Trava por pagamento**: `holds.tentarSegurar("pagamento:${id}", uuid, 60 s)`; ocupada ⇒ `409
   PAGAMENTO_EM_ANDAMENTO`. Liberada no `finally`. É a **mesma** trava do Finalizar (T7), que serializa
   iniciar × webhook × situação × job × painel sobre o mesmo pagamento (achado 6 da api). **Orçamento
   dentro da trava** (rev. 3, N6 da api): expire 4 s + create 8 s + retentativa do cache 8 s + releitura
   da 0020 3 s + expire do host inválido 4 s = 27 s < 60 s. Quem já segura a trava chama o **núcleo** do
   Finalizar (T7), nunca o Finalizar com trava (não é reentrante; rev. 3, N2 da api). Redis fora ⇒ `503`.
5. **Sessão viva anterior** (a mais recente não encerrada):
   - `aberta`, **mesmo meio**, `expiraEm > agora + 2 min` ⇒ devolve a mesma `checkoutUrl` (nenhum teto gasto,
     nem o disjuntor do passo 7);
   - `aberta` (outro meio ou perto de vencer) ⇒ `sessions.expire` (4 s). Encerrou ⇒ `encerrarSessao` (sem
     liberar a reserva). "Já concluída" ⇒ núcleo do Finalizar e `409` conforme o desfecho. **Qualquer outro
     erro ⇒ `503 PAGAMENTO_INDISPONIVEL` e nada novo é criado** (achado 5 da api);
   - `processando` (Pix com QR gerado) ⇒ `409 PAGAMENTO_EM_PROCESSAMENTO` com o tempo até `pixExpiraEm`,
     **qualquer que seja o meio pedido**. ⚠️ O Stripe **não** deixa cancelar o PaymentIntent de uma sessão de
     Checkout (só em `requires_capture`) nem expirar sessão `complete` (docs.stripe.com/api/payment_intents/cancel,
     …/checkout/sessions/expire): o QR só morre ao vencer, em até 10 min (rev. 3, N1 do Stripe / N3 da api);
   - `criando` (a chamada anterior não respondeu) ⇒ `encerrarSessao`: ninguém recebeu a URL dela, e se o
     Stripe a criou ela vence sozinha sem poder ser paga.
6. **Prazos** (E2, achado 1 do Stripe): `expiresAt = ⌊agora/1000⌋ + 31·60`;
   `prazoReserva = expiresAt + 12 min` (a sessão + os 10 min do QR do Pix gerado no último segundo + 2 de
   margem; conferido pelo revisor do Stripe). `prazoReserva > pagamento.prazoMaximo` ⇒ `409 LIMITE_DE_TENTATIVAS`.
7. **Disjuntor por estabelecimento** (rev. 3, guard R2-1): `holds.incrementarPorIp("pagamentotenant:${tenantId}",
   60 min) > 200` ⇒ `429 MUITOS_PAGAMENTOS` + log de **alerta**. É um disjuntor de volume no Stripe, não o
   limite do horário (esse é o prazo absoluto + o teto por IP). ⚠️ Ao estourar, o modo **obrigatório não é
   dispensado**: nenhuma rota confirma sem pagar (teste HTTP). O custo residual — um atacante com ~20 /64
   distintos por hora suspende o pagamento, e portanto as reservas, de um estabelecimento no modo obrigatório
   — é declarado no risco 2. A versão da revisão 2 (30 sessões **vivas**) caía com ~6 IPs.
8. **Teto por IP:** `holds.incrementarPorIp("pagamentoip:${tenantId}:${hashIpAgrupado(ip)}", 60 min,
   itens.length) > 10` ⇒ `429 MUITOS_PAGAMENTOS`. Conta **toda** sessão nova, **por horário**, numa
   janela maior que a vida do hold; `hashIpAgrupado` agrupa IPv6 por /64 (achado 2 do guard). **Devolvido**
   (`holds.devolver`, precedente 0023) quando nada chega a ser criado no Stripe — `HOLD_EXPIRADO`,
   `LIMITE_DE_TENTATIVAS`, erro antes da resposta do `create` que não seja timeout (rev. 3, guard R2-3). O
   disjuntor do passo 7 é devolvido nos mesmos casos.
9. **Prolonga:** `reserva.updateMany({ where: { id, tenantId, status: "hold", expiraEm: { gt: agora } },
   data: { expiraEm: prazoReserva } })`, `count 0` ⇒ `409 HOLD_EXPIRADO`; `holds.prolongar(chave, segredo,
   prazoReserva − agora)` em cada trava (T11); `false` ⇒ `409 HOLD_EXPIRADO`. **Com a prova de dono pelo
   hash** (Redis sem as travas), trava ausente ⇒ `holds.tentarSegurar(chave, segredo, ttl)` (NX); negado ⇒
   `409 HOLD_EXPIRADO` (outro pegou o horário). Seguro: o hold no banco continua ocupando e o `CriarHoldService`
   revalida no banco antes de travar (`CriarHoldService.ts:286-303`) (rodada 3, R3-1 da api / R3-3 do guard).
10. `Escritor.novaSessao` (valores da oferta do meio, `acct_` do `situacaoCobranca`, `expiraEm =
    expiresAt`). `LIMITE_DE_TENTATIVAS` ⇒ `409`.
11. `checkout.sessions.create` na conta conectada, com **chave `aurea-sessao:${sessao.id}`** — uma sessão
    = uma chave = parâmetros fixos (`expires_at` gravado antes). Uma nova tentativa é **outra** linha e
    outra chave; o `idempotency_error` por parâmetro diferente fica impossível (achado 4 da api / 4 do
    Stripe):

    ```ts
    {
      mode: "payment", locale: "pt-BR", expires_at: expiresAt,
      adaptive_pricing: { enabled: false },          // sessão determinística em BRL (nota 15 do Stripe)
      payment_method_types: [meio === "pix" ? "pix" : "card"],
      payment_method_options: meio === "pix"
        ? { pix: { expires_after_seconds: 600 } }     // 10 min a partir da GERAÇÃO do QR
        : { card: { installments: { enabled: false } } },
      line_items: [
        { quantity: 1, price_data: { currency: "brl", unit_amount: valorServicos,
          product_data: { name: nomesDosServicos /* do snapshot, ≤ 250 */ } } },
        { quantity: 1, price_data: { currency: "brl", unit_amount: taxa,
          product_data: { name: "Taxa de pagamento online" } } }
      ],
      payment_intent_data: { application_fee_amount: tarifaPlataforma, receipt_email: email },
      customer_email: email,
      client_reference_id: reservaId,                // NUNCA lido (gate)
      metadata: { reservaId, tenantId },             // NUNCA lido (gate)
      success_url: `${APP_AGENDAR_URL}/${tenant.slug}/pagamento/${reservaId}?retorno=concluido`,
      cancel_url:  `${APP_AGENDAR_URL}/${tenant.slug}/pagamento/${reservaId}?retorno=cancelado`
    }
    { stripeAccount: sessao.stripeContaId, idempotencyKey: `aurea-sessao:${sessao.id}`,
      timeout: 8000, maxNetworkRetries: 0 }
    ```

    Ramo do cache: erro com `idempotent-replayed: true` ⇒ **uma** nova tentativa com `${chave}:r${Date.now()}`
    (`erroRepetidoDoCache` sai de `IniciarCadastroRecebimentoService.ts:283-286` para
    `shared/infra/stripe/idempotencia.ts`; um erro em cache prova que nada foi criado com a chave).
12. **A URL é validada no servidor** (`https:` e host `checkout.stripe.com`) antes de `registrarSessao`.
    Outro host (domínio próprio de Checkout do lojista) ⇒ `expire` + `encerrarSessao` + `503` com log.
13. `registrarSessao` ⇒ `{ url }`.

**Erros do Stripe no create:** `account_invalid` ⇒ releitura da 0020 (`RelerContaStripeService`, 3 s,
fora do webhook) + `encerrarSessao` + `503 PAGAMENTO_INDISPONIVEL` (na próxima, oferta `null`, E4: o
no-local passa a aceitar); `StripeIdempotencyError` ⇒ `409 PAGAMENTO_EM_ANDAMENTO`; `invalid_request_error` **com `erro.param` em
`customer_email` ou `payment_intent_data.receipt_email`** (e-mail que o zod aceita e o Stripe recusa) ⇒
`encerrarSessao` + `422 DADOS_RECUSADOS_PELO_PAGAMENTO` (o cliente corrige, `atualizarDados`); **qualquer outro
`invalid_request_error`** (Pix desativado com `pixAtivo` defasado, tarifa inválida, mudança de versão da API) ⇒
`encerrarSessao` + `503` + log de **erro**, com o contador e o disjuntor devolvidos — não é culpa do cliente e não
pode gastar as 3 sessões dele (rodada 3, R3-4 da api); qualquer outro ⇒ `503`, detalhe só no log, a sessão fica
`criando` (o passo 5 ou o job a encerram). Em **nenhum** desses casos o `PagamentoReserva` é encerrado: ele
segue `em_andamento` para o cliente tentar de novo ou (se o servidor permitir, T6) pagar no local.

**T6. `/confirmar` e "pagar no local".**

- **`/confirmar`** (`ConfirmarReservaService`):
  1. a transição vira **condicional** — `updateMany({ where: { id, tenantId, status: "hold", expiraEm: { gt: agora } } })`
     (o prazo no `where`, rodada 3 R3-3: a checagem de leitura sozinha deixa uma janela),
     `count 0` ⇒ `409 HOLD_EXPIRADO` (hoje `update({ where: { id } })`, `ConfirmarReservaService.ts:78`);
     **commit próprio**;
  2. **antes de qualquer escrita ou liberação de trava**: `oferta.modo === "obrigatorio"` ⇒ `409
     PAGAMENTO_OBRIGATORIO`; existe `PagamentoReserva em_andamento` ⇒ `409 PAGAMENTO_EM_ANDAMENTO` (o
     caminho é o no-local). Sem pagamento, o `/confirmar` é o de hoje. **Regra do agendar** (rev. 3, N1 da
     api / N2 dos fronts): depois de **qualquer** chamada a `…/pagamento` que tenha passado da validação, a
     saída "pagar no local" é **sempre** o `no-local`; o `/confirmar` fica para quem nunca tentou pagar. Se o
     `no-local` responder `409 PAGAMENTO_INEXISTENTE` (a 1ª ida recusou pela oferta **antes** de criar o
     pagamento), a `AgendarPage` usa o `/confirmar` com os dados que ainda tem em memória (rodada 3, R3-2 da api).
- **`PagarNoLocalService`** (`POST …/pagamento/no-local`, `{ segredoHold }`): prova de dono (T5.1); **sem
  `PagamentoReserva` ⇒ `409 PAGAMENTO_INEXISTENTE`** ("use o confirmar", guard R2-12); a regra do modo é
  **só de estado do servidor** (rev. 3, guard R2-1): passa com modo `opcional` **ou** oferta `null` (conta sem
  poder cobrar, ambiente, preço); com `obrigatorio` e oferta não nula ⇒ `409 PAGAMENTO_OBRIGATORIO`,
  **mesmo** que o cliente tenha visto um 503, um 429 do disjuntor ou um erro do Stripe; trava do pagamento;
  sessão viva: `aberta` ⇒ expire (falhou ⇒ `503`; já concluída ⇒ núcleo do Finalizar e, se paga, responde a
  reserva paga), `processando` ⇒ `409 PAGAMENTO_EM_PROCESSAMENTO` (o QR não pode ser revogado), `criando` ⇒
  encerra; então `Escritor.confirmarNoLocal` (reserva `hold ⇒ confirmada` **e** pagamento `⇒ encerrado(no_local)`
  numa transação, rev. 3, N4 da api), liberação das travas e `aoConfirmar` depois do commit. A parte comum
  com o `/confirmar` (lembrar dados da sessão, montar a resposta) fica em `confirmarReservaDoHold.ts`.
  Resposta `ConfirmarReservaResponse`.

**T7. Finalizar — `FinalizarPagamentoService.execute({ tenantId, sessaoId, origem, timeoutMs })`**, o
único caminho de "o Stripe diz que pagou" até a reserva. Chamado pelo webhook, situação, job e T5/T6/T10.
Tem duas entradas: `execute` (toma a trava) e `nucleo` (exige a trava já tomada pelo chamador — T5, T6,
T10; a trava não é reentrante, rev. 3, N2 da api).

1. **Trava `pagamento:${pagamentoId}`** (a do T5.4, 60 s). Ocupada ⇒ `"ocupado"`: o webhook **propaga** (a
   rota devolve a reivindicação do ledger e o Stripe reentrega), a situação responde o banco, o job pula.
2. Sessão por `{ id, tenantId }`. `paga`/`reembolso_*` ⇒ nada (idempotente). Sem `checkoutSessionId`
   (`criando`) ⇒ só o job age: vencida ⇒ `encerrarSessao` (achado 10 do Stripe, 3 da api).
3. `sessions.retrieve(id, { expand: ["payment_intent"] }, { stripeAccount: sessao.stripeContaId, timeout,
   maxNetworkRetries: 0 })`; `id` diferente ⇒ log de erro, nada. `account_invalid` ⇒ log; o job, fora do
   webhook, chama a releitura da 0020 e encerra `conta_inacessivel` (orçamento do webhook, nota da api).
4. Pela sessão **relida**, na **ordem** da tabela (a primeira linha que casa decide; rev. 3, N10 da api):

   | Stripe | nossa sessão | ação |
   |---|---|---|
   | `complete` + `paid` | qualquer, mas valor/moeda/`application_fee_amount` ≠ gravado | `devolverSessao(valor_divergente)` + log de **erro** |
   | `complete` + `paid` | tenant **suspenso** (`Tenant.status ≠ ativo`) | `devolverSessao(estabelecimento_suspenso, cancelar reserva se hold)` — a suspensão é o freio de abuso da 0008, e não se confirma reserva nem se envia e-mail em nome de um tenant suspenso (rev. 3, guard R2-9) |
   | `complete` + `paid` | `encerrada`, ou pagamento `pago` por **outra** sessão, ou `encerrado` que não seja `no_local` | `devolverSessao(sessao_encerrada)` (E3: nunca retido) |
   | `complete` + `paid` | pagamento `encerrado(no_local)`, reserva `confirmada` | `confirmarPagoSemReserva` — transição condicional `encerrado(no_local) ⇒ pago` + sessão `⇒ paga` (o cliente pagou; honra-se o pago) |
   | `complete` + `paid` | reserva `hold` com `expiraEm > agora` | `confirmarPago` |
   | `complete` + `paid` | reserva `hold` vencida | E3: trava cada `(profissional, início)` com segredo novo (30 s), revalida no `CalcularSlotsService` com a `duracaoMin` congelada (como `ReagendarItemService.ts:175-186`). ⚠️ O motor aplica a antecedência mínima e recusa horário passado (`CalcularSlotsService.ts:155-233`): um pagamento tardio dentro da antecedência é **devolvido**, declarado na spec E3 (rev. 3, api 16) ⇒ livre: `confirmarPagoTardio`; ocupado ou trava negada: `devolverSessao(horario_indisponivel, cancelar reserva)`. Travas liberadas no `finally` |
   | `complete` + `paid` | reserva `cancelada` | `devolverSessao(cancelada_pelo_estabelecimento)` |
   | `complete` + `unpaid`, PI `requires_action`/`processing` | `aberta` | `marcarProcessando` (+ `pixExpiraEm` = `next_action.pix_display_qr_code.expires_at`, **opcional** no tipo (`PaymentIntents.d.ts:881-902`), senão conclusão + 600 s; `pixInstrucoesUrl` = `hosted_instructions_url` se `https:` e host na lista confirmada pela fumaça F2 — padrão `*.stripe.com`; fora dela, omitida) |
   | `complete` + `unpaid`, PI `canceled`/`requires_payment_method` | viva | `encerrarSessao(liberarReserva)` + `encerrarPagamento(falhou)` se não houver outra viva |
   | `expired` | viva | `encerrarSessao(liberarReserva)` + `encerrarPagamento(expirado)` se não houver outra viva |
   | `open` e `agora > expiraEm` (só o job) | `aberta` | `sessions.expire` e relê **uma** vez |
   | `open` | `aberta` | nada |

   `processando` é resolvido **só pela releitura**: com o QR vencido o PI vai sozinho para
   `requires_payment_method` e cai na linha "PI `canceled`/`requires_payment_method`". Nenhuma chamada a
   `paymentIntents.cancel` existe nesta spec (o Stripe não permite para PI de Checkout; rev. 3, N1 do Stripe).

   A reserva é conferida **dentro** da `$transaction` (T2). `count 0` ⇒ relê a linha **uma** vez e decide
   de novo; no segundo `count 0`, log e desfecho `"conflito"` (o job tenta na próxima rodada). Sem laço
   (achado 6 da api).
5. Depois de `paga`: `aoConfirmar` (fail-open) e, com a sessão do consumidor, lembra os dados (0023 D12).
   Depois de `reembolso_pendente`: `ReembolsarSessaoService` — **exceto no webhook**, que deixa para o job
   (orçamento de 8 s; o reembolso lista antes de criar).

Travas do segredo original: vencem sozinhas em ≤ `prazoReserva`; a situação, que tem o segredo, as
libera ao ver `confirmada`. Efeito aceito: se o lojista cancelar essa reserva antes, o horário só aceita
hold novo quando a trava vencer.

**T8. Webhook Connect** (`core/recebimentos`), sem inverter a dependência:

- `core/recebimentos/ProcessadorPagamentoConnect.ts`: interface + token DI `"ProcessadorPagamentoConnect"`.
  O `container.ts` registra a implementação do agendamento. O `webhookConnect.http.spec.ts` da 0020
  registra um processador falso (senão a suíte quebra, nota da api).
- No `switch` (`ProcessarEventoConnectService.ts:66-77`), tipo ⇒ prefixo aceito do id lido do objeto
  (**o único campo lido do corpo**, só para saber o que reler):
  - `checkout.session.{completed,async_payment_succeeded,async_payment_failed,expired}` ⇒ `cs_`;
  - `refund.updated`, `refund.failed` ⇒ `re_` ou `pyr_` (id de reembolso de meio local, docs.stripe.com/refunds);
  - `charge.refunded` ⇒ `ch_`/`py_`. O processador **relê a cobrança** pelo id do objeto (com o `acct_` da
    conta do evento) e tira o `payment_intent` **da releitura**, não do corpo; confere
    `charge.payment_intent === sessao.paymentIntentId` e `refunded === true` (parcial não marca externo;
    rev. 3, guard R2-7 / N9 da api). Para não abrir exceção à regra seguinte, o `payment_intent` do corpo é
    usado **só como pré-filtro** no banco (não achou ⇒ `sem_pagamento`, zero chamadas); achou ⇒ a releitura
    decide (rodada 3, R3-5 do guard).
  - Prefixo que não bate com o tipo ⇒ `ignorado` (achado 10 do guard).
- **O processador procura no banco antes de qualquer chamada ao Stripe**, em todos os tipos:
  sessão por `{ tenantId, stripeContaId: event.account, checkoutSessionId | reembolsoId | paymentIntentId }`. Não achou ⇒
  `sem_pagamento`, **nenhuma** escrita e **nenhuma** chamada — as sessões e reembolsos que o **próprio
  lojista** faz no dashboard dele chegam aqui (D1) e morrem nesse ponto.
- Achou ⇒ Finalizar (checkout), `AtualizarReembolsoService` (refund: relê o reembolso ⇒ concluir/falhar/
  adiar; `refund.failed` numa sessão `reembolsada` ⇒ `reembolsoFalhouDepois`) ou `reembolsoExterno`
  (charge.refunded relido, nas condições do T2).
- Resultados novos no union `ResultadoConnect` e no comentário do ledger (`schema.prisma:887`).
- O pré-filtro `desconectadaEm ⇒ ignorado` fica (risco 3).
- Orçamento: 4 s por chamada, no máximo 2 (releitura + expire) = 8 s, o teto da 0020. Timeout
  propaga ⇒ reivindicação devolvida (`webhookRoutes.ts:84-90`) ⇒ reentrega.
- **Limite do webhook Connect** sobe de 100 para **300/min por IP** (`rateLimitWebhookConnect.ts:12-15`):
  todos os eventos do dashboard do lojista passam a chegar ao mesmo endpoint, de poucos IPs do Stripe
  (nota 16 do Stripe / 14 do guard). A situação e o job cobrem um 429 eventual.
- `.env.example`: os sete eventos na lista do endpoint **de contas conectadas**, a nota do
  `stripe listen --forward-connect-to` e a **ordem de deploy** (eventos assinados antes de ligar o modo).

**T9. Situação — `SituacaoPagamentoService`** (`POST …/pagamento/situacao`, `{ segredoHold }`).

1. Pagamento por `{ tenantId, reservaId }`; `timingSafeEqual(sha256(segredo), segredoHash)`. Inexistente
   ⇒ compara contra um hash fixo (tempo uniforme) e responde **404 `RESERVA_NOT_FOUND`**, o mesmo do
   segredo errado.
2. `em_andamento` e `reivindicarVerificacao(10 s)` ganho ⇒ Finalizar da sessão viva, timeout 3 s,
   **fail-open** (`ocupado`/erro ⇒ estado do banco).
3. `SituacaoPagamento`: `situacao ∈ aguardando_pagamento | aguardando_pix | confirmada | nao_concluido |
   devolvido | cancelada`, mais `meio`, `totalCentavos`, e:
   - `token` **só** em `confirmada` (pago **ou** no local);
   - `modo` e `oferta` **sempre** que o pagamento estiver `em_andamento` sem sessão `processando` — a tela
     de retorno precisa deles para oferecer tentar/trocar/no local depois do `cancel_url` (rev. 3, N1 dos
     fronts); a oferta é **recalculada** (T4) e, se `null`, a tela oferece só o no-local;
   - `pixInstrucoesUrl` só em `aguardando_pix`;
   - `meio`/`totalCentavos` são `null` quando não há sessão (o cliente nunca chegou ao Stripe, ou pagou no
     local) — a tela não mostra linha de valor nesses casos (rev. 3, N9 dos fronts);
   - `devolvido` = sessão devolvida por `horario_indisponivel`/`valor_divergente`/`sessao_encerrada`/`estabelecimento_suspenso`;
     `cancelada` = reserva cancelada pelo estabelecimento (achado 14 da api).
4. Em `confirmada`, libera as travas do carrinho com o segredo (compare-and-delete).
5. **Limitador próprio** `rateLimitSituacaoPagamento`: 30/min por **IP + reservaId**, fora do balde de
   criação (achado 7 da api / 1 dos fronts / 3 do guard), + `semCache`. O de leitura do router (60/min)
   continua valendo e é o teto real por IP. O `keyGenerator` usa o helper de IP do express-rate-limit 7
   (`ipKeyGenerator`, que agrupa IPv6) e o `reservaId` **só se for uuid** — senão, só o IP (strings
   arbitrárias não viram chaves no MemoryStore; guard R2-5, N10 da api).

**T10. Cancelamentos.**

- **Pelo cliente** (`CancelarReservaPorTokenService`): sessão `paga` (ou pagamento `em_andamento`) ⇒
  `409 RESERVA_PAGA`, **antes** de qualquer escrita. A transição vira condicional (`status ≠ cancelada`)
  para o `aoCancelar` sair uma vez. Não chama o Stripe (fica no carve-out, como hoje).
- **Pelo lojista** (`CancelarReservaPainelService`, usado pelo detalhe **e** pela folha de conflitos,
  `ConflitosExpedienteSheet.tsx:48-91`):
  1. **reserva confirmada com sessão `paga`** ⇒ `solicitarReembolsoDoPago` (cancelamento **e** pedido de
     reembolso numa transação) ⇒ `ReembolsarSessaoService` com timeout de 5 s, fail-open;
  2. **reserva `hold` com pagamento `em_andamento`** (a folha de conflitos lista holds,
     `ListarImpactoExpedienteService.ts:49-60`) ⇒ trava do pagamento (**exige Redis**; fora ⇒ `503`), `sessions.expire`
     da sessão `aberta` (melhor esforço), `encerrarPagamento(reserva_cancelada)` e cancela a reserva. Uma
     sessão `processando` (QR do Pix gerado) **não pode ser revogada** e continua pagável por até 10 min: o
     modal avisa ("o cliente está pagando agora; se ele pagar, o valor volta e a tarifa do Stripe sai do seu
     recebimento"). Se o cliente pagar, o Finalizar devolve (tabela do T7, "reserva cancelada"). Se o `expire`
     responder "já concluída", o painel chama o **núcleo** do Finalizar **antes** de encerrar o pagamento, para
     o reembolso sair com o motivo certo (`cancelada_pelo_estabelecimento`, G1), e o toast diz "o cliente acabou
     de pagar; o valor será devolvido" (rodada 3, R3-7 da api);
  3. sem pagamento ⇒ como hoje, com a transição condicional;
  4. `aoCancelar` **só** se a reserva estava `confirmada`.
  - Resposta `ReservaPainel` com `pagamento` relido **depois** da transição.
  - Docstring desatualizado ("sem notificação", `:17`) corrigido.

**T11. `HoldStore.prolongar(chave, segredo, ttlMs): Promise<boolean>`** — compare-and-`PEXPIRE` atômico
(Lua no `RedisHoldStore`, como o `liberar`), no fake e no `contadores.spec.ts`. E `hashIpAgrupado` (IPv6
por /64) ao lado do `hashIp` (`publicRoutes.ts:81-83`), usado só pelo teto de pagamento.

**T12. Reembolso — `ReembolsarSessaoService.execute({ tenantId, sessaoId, timeoutMs })`.**

1. Sessão `reembolso_pendente` com `proximaTentativaEm ≤ agora` (ou nula).
2. Com `reembolsoId` ⇒ `refunds.retrieve`. Sem ⇒ **primeiro** `refunds.list({ payment_intent, limit: 10 },
   { stripeAccount })` e adota um reembolso não falho do valor total (achado 11 da api / 6 do Stripe);
   senão `refunds.create({ payment_intent, refund_application_fee, reason: "requested_by_customer" }, {
   stripeAccount: sessao.stripeContaId, idempotencyKey: `aurea-reembolso:${sessao.id}:${sessao.reembolsoTentativas}`,
   timeout })`, valor **omitido** = integral, com o ramo do cache. ⚠️ A tentativa **entra na chave** (rev. 3,
   N2 do Stripe): um reembolso que volta `failed` é **resposta de sucesso** em cache, não erro, e uma chave
   fixa o repetiria por 24 h — anulando a retentativa por saldo. A `refunds.list` antes de criar e o teto do
   Stripe (não se reembolsa mais que o cobrado) seguram a duplicidade.
   - Adotado um reembolso **feito pelo lojista** (ou marcado externo) num motivo que devolve o 1%, a tarifa da
     plataforma **não** volta sozinha (docs.stripe.com/connect/direct-charges): `pedirDevolucaoTarifa` e a api
     chama `applicationFees.createRefund(fee)` **na conta da plataforma**, com chave `aurea-taxa:${sessao.id}`;
     sucesso ⇒ `concluirDevolucaoTarifa`; falha ⇒ o job retenta (rev. 3, N4 do Stripe; rodada 3, R3-5 da api).
     Só com reembolso **lido** no Stripe — nunca pela declaração manual (guard R3-2).
   - `refund_application_fee`: `true` para `horario_indisponivel`, `valor_divergente`, `sessao_encerrada`;
     para `cancelada_pelo_estabelecimento`, **decisão G1 do gate** (recomendado `true`).
3. Desfecho:
   - `succeeded` ⇒ `concluirReembolso`;
   - `pending` ⇒ `registrarReembolso` (fecha pelo `refund.updated` ou pelo job em 30 min);
   - erro `charge_already_refunded` ou qualquer `invalid_request_error` do `create` ⇒ lista de novo e adota;
     sem nada ⇒ `reembolsoExterno` (N7 do Stripe);
   - **saldo indisponível** (`failure_reason: insufficient_funds` num reembolso de cartão, ou recusa do
     Pix por saldo, docs.stripe.com/refunds) ⇒ `adiarReembolso` com espera crescente (1 h, 6 h, 24 h, e
     depois diária) até `pagaEm + 85 dias`, e só então `falharReembolso("saldo")`. O cliente vê "em
     andamento" o tempo todo (achado 3 do Stripe);
   - `failed`/`canceled` por outro motivo ⇒ `falharReembolso("recusado_pelo_stripe")`;
   - a fumaça F5 registra se a recusa por saldo chega como **erro da API** ou como reembolso `failed`; o
     código trata os dois;
   - `account_invalid` ⇒ releitura da 0020 + `falharReembolso("conta_inacessivel")`;
   - outro erro ⇒ `reembolsoTentativas+1` e `proximaTentativaEm` em 5 min; na 24ª ⇒ `falharReembolso("sem_resposta")`.
4. `reembolso_falhou` entra no aviso da Agenda (T16); o lojista resolve reembolsando pelo Stripe dele, e
   o `charge.refunded` (T8) marca `reembolsoExterno`, o que tira o aviso.

**T13. Job — `ReconciliarPagamentosService`** + `worker.ts` no molde exato de
`core/subscriptions/services/reconciliacao/worker.ts:51-115` (fila `agendamento-reconciliacao-pagamentos`,
id fixo, `upsertJobScheduler`, `concurrency: 1`, espera do Redis, só com `cobrancaConfigurada()`, iniciado
em `server.ts`). Env `PAGAMENTOS_RECONCILIACAO_MIN` (default 5). Rodada:

- sessões `criando|aberta` com `expiraEm < agora − 2 min` e `processando` com `pixExpiraEm < agora − 2 min`,
  **ordenadas por `verificadoEm` (nulos primeiro)**, até 50, `verificadoEm` carimbado antes ⇒ Finalizar
  (timeout 8 s). Assim as mesmas 50 não voltam em toda rodada (achado 12 da api);
- sessões `reembolso_pendente` com `proximaTentativaEm ≤ agora`, até 50 ⇒ Reembolsar;
- **varredura de sistema**: o `findMany` seleciona **só** `{ id, tenantId }`, e todo o resto relê por
  `{ id, tenantId }` (teste do formato). Declarado no `invariantes.md` §1 (achado 8 do guard);
- **pagamentos `em_andamento` órfãos** (sem sessão viva e com a reserva já vencida ou não mais `hold`), até 50
  ⇒ `encerrarPagamento(expirado)` (rev. 3, N1 da api: senão o cancelar por token responderia `RESERVA_PAGA` e a
  situação "aguardando" para sempre), com a trava do pagamento e a condição "nenhuma sessão viva" **dentro** da
  transação (rodada 3, R3-6 da api);
- sessões com `tarifaPlataformaPendente`, até 50 ⇒ `applicationFees.createRefund` (mesma chave);
- uma linha de log por rodada, sem payload; erro de uma linha não para a rodada.

**T14. Modo de cobrança e pendências (painel → api).**

- `PUT /modules/agendamento/config/pagamento-online` no router do módulo (`routes.ts:89-93`) +
  `ensurePapel("owner")`. Corpo `DefinirPagamentoOnlineInput = { modo }` estrito.
- `DefinirPagamentoOnlineService`: `modo ≠ desligado` e `!podeCobrar` ⇒ `409 CONTA_RECEBIMENTO_INDISPONIVEL`.
  `upsert` com **`create` completo** (`AgendamentoConfigInput.parse({})` + o campo): um tenant que nunca
  salvou config não tem linha, e `lembretesMinutosAntes` é `INTEGER[] NOT NULL` sem default
  (`migrations/20260815212455_lembretes_em_minutos/migration.sql:9,16`; achado 15 da api). `update` só do campo.
- O `PUT /config` geral **não** mexe no campo: `AgendamentoConfigInput` o descarta (`index.ts:287`, strip)
  e o `AtualizarConfigService` espalha só o input (`:20-29`). Teste HTTP afirma.
- `AgendamentoConfig` (saída) = `AgendamentoConfigInput.extend({ pagamentoOnline })`; `configSelect`
  (`selects.ts:111-119`) e o default do `ObterConfigService` (`:15-19`) acompanham; mocks de config dos
  HTTP ganham o campo.
- `GET /modules/agendamento/pagamentos/pendencias` ⇒ `{ reembolsosComFalha, itens }`: `count` de sessões
  `reembolso_falhou` do tenant para todos os papéis; `itens` (nome do cliente, início do atendimento, total,
  meio, motivo da falha em linguagem leiga, id da sessão) **só para o dono**, `[]` para os outros — exposição
  mínima, como os `detalhes` da 0020 (rev. 3, N6 dos fronts). `itens` com `take: 50`, mais recentes primeiro;
  o total vem na contagem (rodada 3, R3-4 do guard).
- `POST /modules/agendamento/pagamentos/sessoes/:sessaoId/reembolso-manual` (`ensurePapel("owner")`, corpo
  vazio estrito). Sessão por `{ id, tenantId }` em `reembolso_falhou`; outra transição ⇒ `409`. Regras (rodada 3,
  R3-5 da api × R3-2 do guard):
  1. **conta acessível** ⇒ `refunds.list({ payment_intent })`: achou reembolso não falho do total ⇒ **adota**
     (`reembolsoExterno`, e o 1% volta pelo T12 se o motivo pedir, porque há prova); não achou ⇒ `409
     REEMBOLSO_NAO_ENCONTRADO` ("não achamos a devolução no seu Stripe; confira e tente de novo");
  2. **conta inacessível** (desconectada / `account_invalid`) ⇒ `Escritor.reembolsoManual`: registra quem declarou e
     quando, tira o aviso, e **não** devolve o 1% (declaração sem prova não move dinheiro da plataforma).
- Ambas no router do módulo (atrás do paywall): com a assinatura vencida, o aviso some junto com a Agenda —
  consequência aceita da spec §Invariantes 2 (guard R2-11).

**T15. agendar.**

- **Etapa "dados"** (`AgendarPage.tsx:609+`): `finalizar()` guarda `hold.pagamento` (`:239`). Com oferta,
  seção "Pagamento" com rádio nativo: "Pagar no local" (só `opcional`), "Cartão — R$ preço + R$ taxa =
  **R$ total**", "Pix — …"; nenhum pré-selecionado no opcional, o único pré-selecionado quando só houver
  um. O botão vira "Pagar R$ total".
- "Pagar agora" ⇒ `iniciarPagamento` com `dados` ⇒ `PagamentoIniciado.parse(data)` (o agendar hoje só
  valida entrada, `lib/api/agendamento.ts:23-33`; achado 4 do guard) ⇒ grava o pendente ⇒
  `navigate(\`/${slug}/pagamento/${reservaId}\`, { replace: true })` ⇒ `window.location.assign(url)`. O
  "voltar" do navegador cai na tela de retorno (achado 3 dos fronts).
- Erro na hora de pagar (rev. 3, N1 da api / N2 e N5 dos fronts / guard R2-1):
  - `409 PAGAMENTO_INDISPONIVEL` (oferta nula: estado do servidor) ⇒ "O pagamento online está indisponível
    agora" + **"Confirmar e pagar no local"** pelo **`no-local`** (há pagamento) ou pelo `/confirmar` (se a
    chamada falhou antes de criar o pagamento, `400`/zod);
  - `409 MEIO_INDISPONIVEL` ⇒ tira o meio da lista;
  - `503`/`429` ⇒ **só "tentar de novo"** no modo obrigatório; no opcional, também "pagar no local" pelo
    `no-local`. O servidor decide de qualquer forma (T6): o front não dispensa o obrigatório;
  - `422 DADOS_RECUSADOS_PELO_PAGAMENTO` ⇒ volta aos dados com a mensagem; o próximo envio leva `dados`.
- `lib/pagamentoPendente.ts`: `sessionStorage` com **só** `{ reservaId, segredoHold, criadoEm }` por slug,
  validade de 75 min, `try/catch` em tudo. A `AgendarPage`, ao montar, oferece "Você tem um pagamento em
  andamento" com link para o retorno.
- **Rota** `/:tenantSlug/pagamento/:reservaId` **dentro de `<TemaTenant>`** (`App.tsx:18-41`) ⇒
  `RetornoPagamentoPage`:
  - `reservaId` validado como uuid e igual ao do pendente; senão, "sem storage";
  - **a tela se guia pela `situacao`, não pelo parâmetro** (rev. 3, N4 dos fronts): consulta ao abrir;
    `aguardando_pagamento` ⇒ as opções tentar de novo (mesmo meio: a api devolve a mesma URL), trocar de meio
    (valores da `oferta` devolvida pela situação) e pagar no local (`no-local`, quando o `modo` é opcional ou a
    oferta veio nula) — com os dados já gravados no servidor. O `?retorno=concluido` só indica que vale
    consultar em intervalo; o "voltar" do navegador (sem parâmetro) cai nas opções, não num "aguardando";
  - `aguardando_pix` (e `aguardando_pagamento` com `retorno=concluido`) ⇒ situação como **query**: a cada 5 s
    com recuo até 15 s, `refetchIntervalInBackground: false`, `refetchInterval` devolvendo `false` em estado
    final e em 4xx; 3 min no cartão, 10 min no Pix; depois, "a confirmação chega no seu e-mail" + "verificar de
    novo";
  - `aguardando_pix` com `pixInstrucoesUrl` ⇒ link "ver o QR do Pix";
  - `confirmada` ⇒ `navigate` para o token com `replace`;
  - o pendente é apagado em **todo** estado final (`confirmada`, `nao_concluido`, `devolvido`, `cancelada`) e no
    sucesso do `no-local` (N7 dos fronts);
  - `402` ⇒ "a confirmação chega no seu e-mail" (achado 5 do guard);
  - sem storage ⇒ "Se você concluiu o pagamento, a confirmação chega no seu e-mail."
- Página do token e Minhas reservas: `pagamento` ⇒ "Pago online · cartão · R$ X (inclui a taxa de
  pagamento online)"; com `pago`, sem botão de cancelar e "Para cancelar, fale com o estabelecimento";
  `reembolso_em_andamento`/`reembolsado`.
- `format.ts` (`MENSAGENS`, `:51-83`): `PAGAMENTO_OBRIGATORIO`, `PAGAMENTO_INDISPONIVEL`, `MEIO_INDISPONIVEL`,
  `MUITOS_PAGAMENTOS`, `PAGAMENTO_JA_CONFIRMADO`, `PAGAMENTO_EM_PROCESSAMENTO`, `PAGAMENTO_EM_ANDAMENTO`,
  `PAGAMENTO_ENCERRADO`, `PAGAMENTO_INEXISTENTE`, `LIMITE_DE_TENTATIVAS`, `DADOS_RECUSADOS_PELO_PAGAMENTO`,
  `RESERVA_PAGA`.
- **Parse das respostas no agendar**: os schemas de **resposta** do contrato não são `.strict()` (o padrão
  `z.object` descarta chave nova): uma api publicada com um campo a mais não quebra a tela de retorno (N8 dos
  fronts). Os de **entrada** seguem estritos.
- `submissoes.gate.spec.ts:96-106` (lista explícita) ganha `iniciarPagamento`, `pagarNoLocal` e
  `consultarSituacaoPagamento`, com o 3º argumento `{ headers }` que o regex exige (`:45`).

**T16. painel.**

- **Card "Pagamento online"** (`ConfigPage.tsx:403-432`, fora do `<form>`): `<select>` nativo com
  "Desligado" **sempre** habilitado e "Opcional"/"Obrigatório" com `disabled` sem `podeCobrar`
  (achado 8 dos fronts); salvar próprio + `ConfirmarAlteracoesModal`; só o dono edita
  (`user?.role === "owner"`); simulação de R$ 100 e frase de E1; aviso E4. A resposta do `PUT` é
  `{ pagamentoOnline }`, e a mutation faz `setQueryData` mesclando **só** esse campo. O efeito do
  formulário (`ConfigPage.tsx:137-143`, que chama `reset(config)` e `setLinhas(...)`) passa a depender de
  uma **chave derivada da config sem o `pagamentoOnline`** (`useMemo` com o JSON dos campos gerais) e mantém
  o `reset(config)` puro. ⚠️ `reset(config, { keepDirtyValues: true })` **não** serve: no react-hook-form
  7.81.0 instalado ele mantém os valores mas zera o `isDirty` (`index.esm.mjs:2697-2704`), e o selo "Alterações
  não salvas" e o botão Salvar sumiriam (rev. 3, N3 dos fronts).
- `RecebimentosPage`: sem "em breve"; o aviso E4 **só com `podeCobrar`**, em forma condicional, **sem**
  consultar a config do módulo — a página é fora do paywall (`RecebimentosPage.tsx:30-35`) e um 402 da
  config a mandaria para `/assinatura` (`lib/api.ts:106-118`; achado 2 dos fronts).
- `lib/recebimentos.ts` (`textoCardPagamentoOnline`, `:201-211`) reescrito.
- **Agenda:** `AtendimentoBloco.pago` (`AgendaCalendario.tsx:7-15`) ⇒ selo "Pago" com `primaria-*`
  (white-label); **aviso de reembolsos com falha** no topo da `AgendaPage` quando `pendencias.reembolsosComFalha
  > 0` (achado 6 dos fronts). O dono abre a lista (`itens`) e, por item, "Já devolvi pelo Stripe" (com
  confirmação), que chama o `reembolso-manual`; os outros papéis leem "peça ao responsável pela conta".
- **Cancelar** (`ReservaDetalheSheet.tsx:42-59` **e** `ConflitosExpedienteSheet.tsx:48-91`, achado 7 dos
  fronts): a mensagem de reembolso e o toast por resultado vêm de `lib/pagamentoOnline.ts`, compartilhados.
- Invalidações com filtro (`sessao.gate.spec.ts`, G6).

## Mudanças no contrato (@aurea/contracts)

**Sem ciclo de import** (achado 2 da api / 5 dos fronts): o `index.ts:955-961` documenta que importar de
volta do `index` cria um ciclo avaliado antes da definição no bundle, e o build **não** pega.

- `modules/agendamento/pagamento.ts` — **folha**, só `zod`: `ModoPagamentoOnline`, `MeioPagamento`,
  `TABELA_TARIFAS_PAGAMENTO_ONLINE`, `calcularTaxaPagamentoOnline`, `OpcaoPagamento`, `OfertaPagamento`,
  `PagamentoResumo`, `DefinirPagamentoOnlineInput`, `PendenciasPagamento`. Reexportado por `index.ts`;
  importado por `consumidor.ts` (Minhas reservas) e por `index.ts`.
- Em `index.ts` (onde moram `TokenOpaco` e `ConfirmarReservaInput`, `:399` e `:554`), no molde do
  `AbrirMinhaReservaResponse`:

```ts
export const DadosConsumidor = ConfirmarReservaInput.omit({ segredoHold: true }).strict();
export const IniciarPagamentoInput = z.object({
  segredoHold: TokenOpaco, meio: MeioPagamento, dados: DadosConsumidor.optional()
}).strict();
// Respostas NÃO são .strict() (rev. 3, N8 dos fronts): api nova com campo a mais não quebra o agendar.
export const PagamentoIniciado = z.object({
  url: z.string().url().refine(u => { const x = new URL(u); return x.protocol === "https:" && x.hostname === "checkout.stripe.com"; })
});
export const SituacaoPagamentoInput = z.object({ segredoHold: TokenOpaco }).strict();
export const PagarNoLocalInput = z.object({ segredoHold: TokenOpaco }).strict();
export const SituacaoPagamento = z.object({
  situacao: z.enum(["aguardando_pagamento", "aguardando_pix", "confirmada", "nao_concluido", "devolvido", "cancelada"]),
  modo: z.enum(["opcional", "obrigatorio"]).nullable(),            // rev. 3, N1 dos fronts
  meio: MeioPagamento.nullable(), totalCentavos: z.number().int().nonnegative().nullable(),
  token: TokenOpaco.optional(), oferta: OfertaPagamento.nullable().optional(),
  pixInstrucoesUrl: z.string().url().refine(u => new URL(u).protocol === "https:"
    && HOSTS_INSTRUCOES_PIX.some(h => new URL(u).hostname === h || new URL(u).hostname.endsWith("." + h))).optional()
});   // HOSTS_INSTRUCOES_PIX = ["stripe.com"] na folha; a fumaça F2 confirma (guard R2-6, N5 do Stripe)
```

- `PagamentoResumo = { situacao: "pago" | "reembolso_em_andamento" | "reembolsado" | "reembolso_falhou",
  meio, valorServicosCentavos, taxaCentavos, totalCentavos }` — sai da sessão **paga** (ou da devolvida,
  para uma reserva cancelada pelo lojista). Para o **cliente** `reembolso_falhou` sai como
  `reembolso_em_andamento`; para o **painel**, como está. `null` sem sessão paga/devolvida. Mapeamento puro
  em `montarPagamentoResumo.ts`, com teste de tabela, e **leitura sempre por `{ reservaId, tenantId }`**
  (achado 7 do guard).
- `PendenciasPagamento = { reembolsosComFalha: int, itens: { sessaoId, consumidorNome, inicio, totalCentavos,
  meio, motivo }[] }` (itens vazios fora do dono); `ModoPagamentoOnlineDefinido = { pagamentoOnline }`.
- `HoldCriado.pagamento: OfertaPagamento.nullable()`; `AgendamentoConfig` com `pagamentoOnline`;
  `ReservaPublica`, `ReservaPainel` e o item de Minhas reservas com `pagamento: PagamentoResumo.nullable()`
  (leitura tolerante, como o e-mail da 0016).
- Aceite do contrato: além do `build`, um **smoke de runtime** (importar o pacote buildado no node e
  rodar as suítes do agendar e do painel).

## Verificação das invariantes (evidências)

| Invariante | Como é garantida nesta feature | Evidência (arquivo:linha / decisão) |
|-----------|-------------------------------|-------------------------------------|
| Isolamento por tenant | Público: tenant do slug; reserva por `{ id, tenantId, status }`; dono do hold (Redis) ou hash do segredo; 404 indistinto com tempo uniforme. Webhook: tenant ← `ContaRecebimento` por `event.account`; sessão achada **no banco** por `{ tenantId, stripeContaId, id }` **antes** do Stripe; relida com o `acct_` do **snapshot** e `id` conferido; só o id do objeto é lido, com prefixo amarrado ao tipo. Escritor único (duas tabelas) com `tenantId` no `where`; `metadata`/`client_reference_id` nunca lidos (gate). Resumo lido por `{ reservaId, tenantId }`. Job: varredura de sistema declarada, seleciona `{ id, tenantId }` e relê por eles. Painel: `withTenant` ← `req.user`. | `withTenant.ts:40-67`; `ProcessarEventoConnectService.ts:44-64`; `ConfirmarReservaService.ts:54-76`; `EscritorContaRecebimento.ts:49-61,138-141` (snapshot × reconexão); T2, T5, T7, T8, T9, T13 |
| Entitlement | Rotas públicas novas no portão padrão (`comEntitlement`, `publicRoutes.ts:75`); rotas privadas novas no router do módulo (`routes.ts:89-93`), a do modo com `ensurePapel("owner")`. `podeCobrar` conferido no servidor (T4.2, T14). **Gate `cobranca.gate.spec.ts`** com a **lista exata** das rotas cujo handler alcança, por **import transitivo**, o `StripeClient` (`/confirmar`, `/pagamento`, `/pagamento/situacao`, `/pagamento/no-local`, `PUT /config/pagamento-online`, `POST /reservas/:id/cancelar`, `POST /pagamentos/sessoes/:id/reembolso-manual`) — todas com `portaoEntitlement` — e a prova de que o cancelar e o GET por token (carve-out) **não** o alcançam; `montarPagamentoResumo` e `PendenciasPagamentoService` não importam o Stripe (guard R2-10). O `/confirmar` entra na lista porque o `OfertaPagamentoService` está no caminho, mesmo sem chamada de rede. **Teste HTTP** "conta `ativa` + assinatura vencida ⇒ 402" em cada uma, com **zero** chamadas ao Stripe. **Teste de comportamento** da exceção: webhook e job finalizam com a assinatura vencida. | `ensureEntitlement.ts:10-27`; `publicRoutes.gate.spec.ts:98-130`; `projetarContaRecebimento.ts:25-27`; spec §Invariantes 2 |
| Superfície pública endurecida | Criação 10/min/IP em pagar e no-local; **limitador próprio** da situação (30/min por IP+reserva); prazo absoluto (75 min) e 3 sessões por reserva; 10 horários por IP em 60 min (IPv6 /64), devolvidos quando nada é criado; disjuntor de 200 sessões/h por tenant **que nunca dispensa o modo obrigatório** (só estado do servidor dispensa; teste "disjuntor + obrigatório ⇒ nenhuma rota confirma sem pagar"); zod estrito sem valor; oferta recalculada e valor conferido na releitura; uma chave de idempotência por sessão com parâmetros fixos; URLs de env + slug do banco + uuid; chave de produção (tudo que não é `sk_test_`/`rk_test_`) sem `https` público ⇒ sem oferta; segredo só em corpo POST; `semCache` na situação; URL do Checkout validada no servidor **e** no agendar; token só em `confirmada`; nenhum id do Stripe exposto; `/confirmar` recusa o obrigatório antes de qualquer escrita. Webhook: camadas da 0020 + busca no banco antes do Stripe. | `rateLimitPublico.ts:10,23`; `HoldStore.ts:17-25`; `webhookRoutes.ts` (0020); `recebimentos.gate.spec.ts:80-105`; T4.3, T5, T6, T9 |

## Verificação de premissas

| # | Premissa | Status | Evidência |
|---|---|---|---|
| P1 | SDK: `expires_at` 30 min–24 h, `pix.expires_after_seconds`, `card.installments.enabled`, `adaptive_pricing`, `application_fee_amount`, `receipt_email`, `sessions.expire` | ✅ | `stripe@22.5.0` `cjs/resources/Checkout/Sessions.d.ts:2220-2222, 4028-4030, 4257-4263, 2118, 2612, 2634, 42` |
| P2 | `refunds.create` com `refund_application_fee`; `refunds.list` por `payment_intent` | ✅ | `cjs/resources/Refunds.d.ts:469, 512` |
| P3 | Tipos de evento `checkout.session.*`, `refund.updated`, `refund.failed`, `charge.refunded` | ✅ | `cjs/resources/Events.d.ts:78` |
| P4 | `RequestOptions.stripeAccount` | ✅ | `cjs/lib.d.ts:94` |
| P5 | `APP_AGENDAR_URL` na api | ✅ (com fail-closed T4.3) | `env.ts:70-71`; `RenderizarNotificacaoService.ts:94-97` |
| P6 | Conta de recebimento legível por `tenantId` sem Stripe | ✅ | `schema.prisma:834-870`; `projetarContaRecebimento.ts:15-27` |
| P7 | Padrão de job repetível idempotente | ✅ | `reconciliacao/worker.ts:51-115` |
| P8 | O hold pode ser prolongado | ❌ → **T11 cria** | `HoldStore.ts:8-31` |
| P9 | O `/confirmar` é seguro contra dupla confirmação | ❌ → **T6 corrige** | `ConfirmarReservaService.ts:78` |
| P10 | Webhook Connect verifica e resolve por `event.account` | ✅ | `core/recebimentos/webhookRoutes.ts:33-100`; `ProcessarEventoConnectService.ts:44-64` |
| P11 | O Billing ignora evento de conta conectada, antes do ledger | ✅ | `core/billing/webhookRoutes.ts:108-114` |
| P12 | Rotas novas não quebram a regra "exatamente 2 com hold/confirmar" | ✅ (o gate ganha regras próprias) | `publicRoutes.gate.spec.ts:119-130` |
| P13 | O painel cancela reserva de qualquer papel, **inclusive hold** (folha de conflitos) | ✅ (tratado no T10) | `routes.ts:360-366`; `CancelarReservaPainelService.ts:32-47`; `ListarImpactoExpedienteService.ts:49-60` |
| P14 | O agendar perde o estado ao sair para o Stripe | ✅ (T15) | `AgendarPage.tsx:99-113, 239` |
| P15 | O Stripe **não devolve a tarifa** num reembolso | ✅ docs | docs.stripe.com/refunds |
| P16 | Pix no Checkout: a sessão conclui ao gerar o QR (`unpaid`), o prazo do Pix conta daí, e o pagamento chega por `async_payment_*` | ✅ docs | docs.stripe.com/payments/pix/accept-a-payment?payment-ui=checkout; **fumaça F2** registra |
| P25 | O PaymentIntent de uma sessão de Checkout **não** pode ser cancelado (só em `requires_capture`), e sessão `complete` não pode ser expirada: o QR do Pix só morre ao vencer | ✅ docs | docs.stripe.com/api/payment_intents/cancel; docs.stripe.com/api/checkout/sessions/expire — por isso não há `paymentIntents.cancel` nesta spec; **F4** registra os dois erros |
| P26 | Reembolso adotado/externo não devolve a `application_fee`; a plataforma a devolve com `applicationFees.createRefund` | ✅ docs | docs.stripe.com/connect/direct-charges; SDK `cjs/resources/ApplicationFees.d.ts` |
| P17 | `application_fee_amount` em cobrança direta com Pix numa conta BR | ⚠️ docs sustentam | **fumaça F2**; se falhar, Pix sai da oferta (flag na tabela) |
| P18 | Reembolso logo depois do pagamento pode esbarrar em saldo indisponível (cartão fica pendente; Pix é recusado) | ✅ docs (tratado no T12) | docs.stripe.com/refunds; **fumaça F5** registra o código |
| P19 | Eventos `checkout.*`/`refund.*`/`charge.refunded` de conta conectada chegam ao endpoint Connect | ⚠️ docs (mecanismo do `account.updated` da 0020) | teste funcional; a situação e o job cobrem a ausência |
| P20 | Tarifas BR (cartão 3,99% + 0,39; Pix 1,19%) | ⚠️ conferidas pelo Augusto em 2026-09-25 | constante versionada; E1; F1 imprime `fee_details` |
| P21 | Plataforma brasileira | ✅ D8 + leitura da conta | `tasks.md` da 0020, ajuste 2 |
| P22 | Pix no Brasil é por convite | ✅ docs | stripe.com/br/pricing — degrada para só cartão (E5) |
| P23 | `next_action.pix_display_qr_code.expires_at` e `hosted_instructions_url` no PI do Pix | ✅ tipos (ambos **opcionais**) | `cjs/resources/PaymentIntents.d.ts:494, 881-902`; fallback conclusão + 600 s; host da URL conferido na F2 |
| P24 | O Stripe só manda recibo de **reembolso** para cobrança com Customer | ✅ docs | docs.stripe.com/refunds — por isso "Fora" |

**Script de fumaça** `scripts/pagamentos-fumaca.ts` (`pnpm --filter @aurea/api pagamentos:fumaca -- --conta acct_…`,
recusa `sk_live_`): **F1** sessão de cartão com `application_fee` e pagamento de teste, imprime
`balance_transaction.fee_details`; **F2** sessão Pix (se `pixAtivo`): registra `payment_status`, eventos e a
tarifa; **F3** reembolso integral de F1, imprime a tarifa antes/depois; **F4** expirar uma sessão com QR
gerado e tentar pagar; **F5** reembolsar logo depois do pagamento (cartão e Pix) e imprimir o código de
saldo. **F4 (rev. 3)**: gerar o QR de uma sessão Pix e registrar o erro de `sessions.expire` numa sessão
`complete`, o erro de `paymentIntents.cancel` no PI dela, e o `async_payment_failed` quando o QR vence. A
**execução** é do Augusto, com a conta de teste da 0020. A recusa de produção usa a regra do T4.3.

## Arquivos por app (criar/alterar)

### contracts
- **criar** `modules/agendamento/pagamento.ts` (folha) + `pagamento.spec.ts`
- **alterar** `modules/agendamento/index.ts` (schemas de rota, extensões, reexport) e `consumidor.ts`

### api
- **alterar** `prisma/schema.prisma` + **criar** migration `…_0029_pagamento_na_reserva`
- **alterar** `src/env.ts` (`PAGAMENTOS_RECONCILIACAO_MIN`), `.env.example`, `.env.*.example`, `package.json`
- **criar** `src/shared/infra/stripe/idempotencia.ts`; **alterar** `IniciarCadastroRecebimentoService.ts`
- **alterar** `src/shared/infra/contadores/{HoldStore,RedisHoldStore,HoldStoreMemoria}.ts` + `contadores.spec.ts`
- **criar** `src/core/recebimentos/services/situacaoCobranca.ts`, `src/core/recebimentos/ProcessadorPagamentoConnect.ts`
- **alterar** `ProcessarEventoConnectService.ts`, `http/rateLimitWebhookConnect.ts`, `webhookConnect.http.spec.ts`,
  comentário do ledger
- **criar** `src/modules/agendamento/services/pagamentos/`: `EscritorPagamentoReserva.ts`,
  `OfertaPagamentoService.ts`, `IniciarPagamentoService.ts`, `PagarNoLocalService.ts`,
  `FinalizarPagamentoService.ts`, `SituacaoPagamentoService.ts`, `ReembolsarSessaoService.ts`,
  `AtualizarReembolsoService.ts`, `ProcessarEventoPagamentoService.ts`, `ReconciliarPagamentosService.ts`,
  `worker.ts`, `montarPagamentoResumo.ts`, `DefinirPagamentoOnlineService.ts`, `PendenciasPagamentoService.ts`
- **criar** `services/reservas/conferirDonoDoHold.ts`, `services/reservas/confirmarReservaDoHold.ts`,
  `http/rateLimitSituacaoPagamento.ts`
- **alterar** `CriarHoldService.ts`, `ConfirmarReservaService.ts`, `CancelarReservaPorTokenService.ts`,
  `CancelarReservaPainelService.ts`, `montarReservaPublica.ts`, `montarReservaPainel.ts`, serviços de Minhas
  reservas, `config/ObterConfigService.ts`, `selects.ts`, `publicRoutes.ts`, `routes.ts`, `container.ts`, `server.ts`
- **testes** (lista nas tarefas A*)
- **criar** `scripts/pagamentos-fumaca.ts`

### painel
- **criar** `src/lib/pagamentoOnline.ts` + spec
- **alterar** `src/lib/api/agendamento.ts`, `src/hooks/useAgendamentoConfig.ts`, `src/pages/agendamento/ConfigPage.tsx`,
  `src/pages/RecebimentosPage.tsx`, `src/lib/recebimentos.ts` (+ spec), `src/pages/agendamento/AgendaPage.tsx`,
  `src/components/AgendaCalendario.tsx`, `src/components/ReservaDetalheSheet.tsx`,
  `src/components/ConflitosExpedienteSheet.tsx`

### agendar
- **criar** `src/pages/RetornoPagamentoPage.tsx`, `src/lib/pagamentoPendente.ts` + spec, `src/lib/pagamento.ts` + spec
- **alterar** `src/App.tsx`, `src/pages/AgendarPage.tsx`, `src/pages/ReservaTokenPage.tsx`,
  `src/pages/MinhasReservasPage.tsx`, `src/lib/api/agendamento.ts` (+ spec), `src/hooks/useAgendamento.ts`,
  `src/lib/format.ts`, `src/submissoes.gate.spec.ts`

### specs / system
- **alterar** `roadmap.md`, `glossario.md`, `context-map.md`, `invariantes.md` (§1 varredura de sistema dos jobs;
  §2 exceção de finalização/reembolso e o `cobranca.gate`)

## Ordem de execução

contracts (folha + extensões + smoke) → api: schema/migration → `idempotencia.ts` (0020 verde) →
`HoldStore.prolongar` + `hashIpAgrupado` → `situacaoCobranca` → escritor + gate → oferta + hold →
`/confirmar` condicional (commit próprio) → iniciar → finalizar → situação → no-local → reembolso →
cancelamentos → webhook Connect → job → modo + pendências → gates → fumaça → agendar → painel → docs.

## Riscos / rollback

1. **Mexer no `/confirmar` e nos cancelamentos.** T6.1 isolado, suíte atual verde; com o modo `desligado`
   (default) a oferta é `null` e o fluxo é o de hoje — teste HTTP afirma que o `HoldCriado` só ganha
   `pagamento: null`.
2. **Horário preso sem pagar:** ≤ 75 min por reserva, ≤ 3 sessões, 10 horários por IP (/64) por hora.
   **Disjuntor por tenant (200 sessões/h):** sob ataque com ~20 /64 distintos por hora, ele suspende o
   pagamento online do link. No modo **opcional** o cliente segue pelo "pagar no local"; no **obrigatório**
   as reservas daquele estabelecimento param enquanto durar o ataque — **DoS residual declarado** e aceito:
   dispensar o obrigatório nesse caso abriria um desvio de pagamento (guard R2-1), e o dano de hoje (segurar
   todos os horários) já exige mais. O log de alerta do disjuntor é o sinal para a SeabraTech agir (bloqueio
   por IP no túnel, suspender o link). A CGNAT móvel pode fazer um IP legítimo bater nos 10 horários/h: o
   cliente vê "tente em alguns minutos".
3. **Lojista desconecta no meio de um pagamento**: pré-filtro `desconectadaEm ⇒ ignorado`; o dinheiro, se
   pago, está na conta dele (D1), e o aviso da Agenda não o vê (a conta não é mais legível). 18c.
4. **Premissas ⚠️** (P17, P19, P20, P23) conferidas pela fumaça; cada uma com degradação declarada.
5. **Tarifa real ≠ tabela**: E1.
6. **Contestação**: 18c (registrar `charge.dispute.created` fica para lá).
7. **Rollback:** migration aditiva. Reverter com o modo `desligado` em todos os tenants volta ao fluxo de
   hoje; **antes**, esperar o job zerar sessões vivas e reembolsos pendentes.
8. **Deploy manual:** migration antes do código; eventos no endpoint Connect **antes** de ligar o modo.

## Notas de implementação (2026-09-25)

Desvios do texto acima achados ao implementar e testar, todos de forma, nenhum de comportamento prometido:

- **Gate de cobrança — duas listas, pelo grafo real de imports** (`cobranca.gate.spec.ts`). A lista de 7 rotas da
  tabela de invariantes misturava duas coisas. Pelo grafo, só 5 rotas alcançam o `StripeClient` (`/pagamento`,
  `/pagamento/situacao`, `/pagamento/no-local`, o cancelar do painel e o reembolso manual); `/confirmar` e o `PUT`
  do modo alcançam só a `situacaoCobranca` (a oferta), e o `POST /reservas/hold` também (a oferta do hold). O gate
  trava as duas: STRIPE (5) e COBRANÇA = STRIPE ∪ `situacaoCobranca` (as 7 do plano + o hold), todas no portão.
- **Ordem da tabela do T7:** a linha "`encerrado(no_local)` com reserva confirmada ⇒ honra o pago" vem ANTES de
  "sessão encerrada ⇒ devolve" — senão o caso do "no local" seria devolvido. O código segue esta ordem.
- **Reembolso** (achado dos testes unitários): só um erro do `create` pode significar "talvez já devolvido"; sem
  reembolso ENCONTRADO na lista nada é marcado e o 1% não volta; um 404 no `retrieve` do reembolso registrado
  esquece o id (chave nova depois); `pedirDevolucaoTarifa` só casa com a sessão `reembolsada`; `account_invalid`
  relê a conta (0020).
- **No-local** prova a posse ANTES de responder `PAGAMENTO_INEXISTENTE` (senão viraria oráculo de existência) e não
  confirma por cima de uma sessão ainda viva quando o núcleo do Finalizar não decide.
- **Cancelar do painel** com o Redis fora responde `503 PAGAMENTO_INDISPONIVEL`, não 500.
- **Reembolso manual** também considera inacessível a conta que o NOSSO banco já sabe desconectada, sem acesso
  ou trocada numa reconexão.
- **Iniciar** relê o pagamento dentro da trava (um webhook pode ter confirmado no intervalo).
- **Limitador da situação:** o express-rate-limit 7 instalado não tem `ipKeyGenerator`; o agrupamento /64 usa o
  `grupoDoIp` da casa (`http/ipAnonimo.ts`), com o mesmo efeito.
- **Resumo no e-mail:** o `RenderizarNotificacaoService` monta a reserva sem ler o pagamento (o e-mail não o
  mostra).

## Ajustes da rodada 3 (2026-09-25)

Terceira rodada, só com os dois validadores que tinham bloqueante: `invariantes-guard` **GO / GO / GO com
ajustes** (nenhuma rota ou sequência confirma sem pagar no obrigatório com oferta não nula) e crítica da api **GO
com ajustes** (confiança média-alta, sem bloqueante). Emendas aplicadas no texto acima:

| Achado | Onde |
|---|---|
| prova pelo hash não sobrevivia ao `prolongar` | T5.9 (re-trava com NX) |
| `PAGAMENTO_INEXISTENTE` na 1ª ida | T6 (fallback do agendar para o `/confirmar`) |
| `confirmarNoLocal` e `/confirmar` sem prazo no `where` | T2, T6.1 |
| 422 para todo `invalid_request_error` | T5 erros (só `param` de e-mail) |
| 1% em reembolso manual × abuso da declaração | T1, T2, T12, T13, T14 (prova no Stripe devolve; declaração sem prova não) |
| órfãos sem trava/condição | T13 |
| `expire` "já concluída" no cancelar do painel | T10.2 (núcleo antes, motivo certo) |
| `reembolsoId` mantido no `falharReembolso` | T2 |
| pendências sem teto | T14 (`take: 50`) |
| `charge.refunded` chamando o Stripe antes do banco | T8 (pré-filtro pelo PI do corpo) |
| DoS residual do disjuntor (guard R3-1) | **decisão G2 do gate** |

## Emendas (revisão 3, 2026-09-25: segunda rodada)

Segunda rodada: crítica da api **GO com ajustes** (1 bloqueante novo de coerência), crítica dos fronts **GO
com ajustes**, revisor do Stripe **GO com ajustes**, `invariantes-guard` **GO/GO/NO-GO** (superfície: o teto
por tenant). Todos os bloqueantes antigos da rodada 1 foram dados como resolvidos pelos quatro.

| Achado | Origem | Onde entrou |
|---|---|---|
| teto por tenant bloqueava a agenda no obrigatório ou furava o obrigatório | guard R2-1 (bloqueante) · api N7 · fronts N5 | T5.7 (disjuntor 200/h que nunca dispensa), T6 (só estado do servidor dispensa), T15 (503/429 no obrigatório ⇒ só tentar de novo), spec 11, risco 2, A20 |
| saída "pagar no local" pelo `/confirmar` recebia 409 | api N1 (bloqueante) · fronts N2 | T6 (regra do agendar), T15, job (órfãos), T5 (pagamento não é encerrado no erro) |
| `paymentIntents.cancel` impossível em PI de Checkout | Stripe N1 · api N3 | T5.5, T6, T7 (sem linha de cancel), T10, P25, F4 |
| chave de reembolso fixa repetia o falho | Stripe N2 | T12 (tentativa na chave), T2 `adiarReembolso` |
| `refund.failed` depois de `reembolsada` | Stripe N3 | T2 `reembolsoFalhouDepois`, T8 |
| reembolso adotado não devolvia o 1% | Stripe N4 | T12 (`applicationFees.createRefund`), P26 |
| trava não reentrante | api N2 | T7 (`execute` × `nucleo`), T5.4 |
| no-local em dois passos | api N4 | T2 `confirmarNoLocal`, T6 |
| `encerrarSessao` abortava pelo lado da reserva | api N5 | T2 |
| TTL da trava × orçamento | api N6 | T5.4 (60 s, orçamento de 27 s) |
| índice para o disjuntor/pendências | api N7 | T1 |
| dono do hold só pelo Redis | api N8 | T5.1 (hash como prova com pagamento existente) |
| `charge.refunded` lia o PI do corpo; externo marcava reembolso nosso | api N9 · guard R2-7 | T8, T2 `reembolsoExterno` |
| precedência da tabela; `confirmarPagoSemReserva` condicional; `ipKeyGenerator`; disjuntor antes do reuso da URL | api N10 | T7.4, T9.5, T5.5 |
| antecedência mínima no E3 | api 16 (parcial) | T7, spec E3 |
| tela de retorno sem oferta/modo | fronts N1 | T9.3, §Contrato (`modo`) |
| `reset({ keepDirtyValues })` zerava o `isDirty` | fronts N3 | T16 (chave derivada) |
| tela de retorno guiada pelo parâmetro | fronts N4 | T15 |
| aviso de reembolsos sem ação e sem saída | fronts N6 | T14 (itens + reembolso-manual), T16, T2 `reembolsoManual` |
| pendente não apagado nos finais | fronts N7 | T15 |
| respostas `.strict()` quebram com api nova | fronts N8 | §Contrato, T15 |
| formatos (PUT do modo, meio/total nulos) | fronts N9 | T16, T9.3, §Contrato |
| fail-closed só com `sk_live_` | guard R2-2 | T4.3, F* |
| contador por IP gasto em falha | guard R2-3 | T5.8 |
| `keyGenerator` com string arbitrária | guard R2-5 | T9.5 |
| `pixInstrucoesUrl` sem refine | guard R2-6 · Stripe N5 | §Contrato, T7 |
| FKs sem tenant; `DadosConsumidor` estrito | guard R2-8 | §Contrato; A6 (tenant em cada salto) |
| tenant suspenso na finalização | guard R2-9 | T7 (devolve), `MotivoReembolso` |
| definição do gate de cobrança | guard R2-10 | tabela de invariantes, A20 |
| no-local sem pagamento | guard R2-12 | T6 (`409 PAGAMENTO_INEXISTENTE`) |
| e-mail recusado pelo Stripe virava 503 | guard R2-1 (exemplo) | T5 erros (`422`), `atualizarDados` |

## Emendas (revisão 2, 2026-09-25: resposta aos quatro NO-GO)

| Achado | Origem | Onde entrou |
|---|---|---|
| horário preso para sempre trocando de meio | api B1 · guard 1 · Stripe 11 · fronts 15 | E2; T1 (`prazoMaximo`, `sessoesCriadas`); T5.3, T5.7, T5.8, T5.10 |
| ciclo de import no contrato | api B2 · fronts 5 | §Contrato (folha + `index.ts`), smoke de runtime |
| `abandonado` expirava a reserva; `aberto` sem sessão zumbi | api B3 · Stripe 10 | T2 (`encerrarSessao` sem liberar), status `criando`, T6, T7.2 |
| chave de idempotência com parâmetros variáveis | api B4 · Stripe 4 | T5.11 (uma sessão = uma chave, `expires_at` gravado antes) |
| pagamento em sessão substituída/encerrada retido | api B5 · Stripe 2 · guard 13 | T1 (duas tabelas), T7 (tabela), T5.6 (expire falhou ⇒ 503) |
| corrida no E3 e reserva `confirmada` sem tratamento | api B6 · guard 13 | T5.5/T7.1 (trava por pagamento), T2 (`devolverSessao` nunca de `paga`), T7 (uma releitura) |
| polling estoura o rate-limit | api B7 · fronts B1 · guard 3 | T9.5, T15 |
| janela do Pix ultrapassa a reserva | Stripe B1 | E2; T5.7 (10 min + 12 de margem), T7 (`processando`, cancel do PI) |
| aviso E4 na Recebimentos caía no paywall | fronts B2 | spec 5; T16 |
| voltar do navegador | fronts 3 | T15 (`replace` + aviso de pendente) |
| E4 prendia o cliente no obrigatório | fronts 4 | spec 11; T15 |
| sem superfície para reembolso com falha | fronts 6 | spec 22; T14 (pendências), T16 |
| folha de conflitos e hold em pagamento | fronts 7 · api 8 | spec 17, 19; T10 |
| select desabilitado impedia desligar | fronts 8 | T16 |
| salvar o modo apagava edição | fronts 9 | T16 |
| QR do Pix sem dado | fronts 10 | T7 (`pixInstrucoesUrl`), T9, T15 |
| validações do agendar | fronts 11 · guard 4 | T5.12, T15 |
| dados pessoais no storage | fronts 12 | T15 (só segredo), T5 (`dados` opcional) |
| gates do agendar | fronts 13 | T15 |
| `paymentIntentId` nunca gravado | api 10 · Stripe 5 | T2 (`marcarProcessando`, `confirmarPago`, `devolverSessao`) |
| reembolso por saldo, externo, `charge_already_refunded`, `pyr_` | Stripe 3, 6, 7 · api 11 | T8, T12 |
| recibo de reembolso não sai | Stripe 8 | spec "Fora" e Notificações |
| mínimo do Pix | Stripe 9 | T3, T4.5 |
| `confirmarPago` sem `expiraEm` no `where` | api 9 | T2 |
| job preso nas mesmas 50 | api 12 | T13 |
| `create` do modo sem linha de config | api 15 | T14 |
| E3 com duração congelada e antecedência | api 16 | T7 (tabela) |
| E3 cancelar + reembolso numa transação | api 17 | T2 (`devolverSessao`) |
| relação reversa no schema | api 18 | T1 |
| dados do consumidor no hold | api (nota) | T1, T5 (dados no pagamento até confirmar) |
| situação no carve-out × portão | guard 5 | spec §Invariantes 2 |
| gate de cobrança por caminho | guard 6 | tabela de invariantes, A19 |
| resumo sem `tenantId` | guard 7 | §Contrato |
| job cruza tenants sem declaração | guard 8 | T13, `invariantes.md` §1 |
| `client_reference_id`; prefixo por tipo; busca antes do Stripe | guard 9, 10 | T2, T8 |
| ordem do obrigatório no `/confirmar` | guard 11 | T6 |
| tempo uniforme na situação | guard 12 | T9.1 |
| limite do webhook Connect | guard 14 · Stripe 16 | T8 (300/min) |
| `APP_AGENDAR_URL` localhost em produção | api (nota) | T4.3 |
| domínio próprio de Checkout | api/fronts/guard (notas) | T5.12 |
| `adaptive_pricing` | Stripe 15 | T5.11 |
| Pix por convite | Stripe 13 | E5, P22 |

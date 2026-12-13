# Plano — [0050] Devolução de cortesia pelo painel

## Design técnico

**Reusar a devolução da 0030 inteira; acrescentar só a porta de entrada.** O estado de partida é o que a 0030 deixa no
cancelamento fora do prazo: reserva `cancelada`, `PagamentoReserva.status = pago` com `sessaoPagaId`, sessão `paga` sem
motivo nem valor (`CancelarReservaPorTokenService.ts:152-154` ⇒ `cancelarPagoSemReembolso`,
`EscritorPagamentoReserva.ts:546-552`). O painel já mostra esse estado como `sem_devolucao`
(`montarPagamentoResumo.ts:37-55`). Basta uma transição nova `paga ⇒ reembolso_pendente(cortesia)` com o valor
escolhido, e daí em diante tudo é o caminho do cancelamento do cliente dentro do prazo: o `ReembolsarSessaoService` manda
`amount` porque `reembolsoValorCentavos != null` (`ReembolsarSessaoService.ts:108-122`), usa
`refund_application_fee: sessao.reembolsoDevolveTarifa`, bloqueia pelo conjunto do parcial (`:212-219`), adia por saldo,
falha para o aviso; o resumo sai `reembolso_em_andamento` → `reembolsado_parcial` (parcial = valor não nulo, `:105`); o
job manda o e-mail `reembolso` para qualquer motivo não nulo (`ReconciliarPagamentosService.ts:184-201`); o
`pedirDevolucaoTarifa` não age (exige valor nulo, `EscritorPagamentoReserva.ts:691-707`).

Nenhuma das transições existentes serve: `solicitarReembolsoDoPago` e `cancelarPeloCliente` exigem a reserva não
cancelada (`:471`, `:515`) e `devolverSessao` não parte de `paga` (`:411-416`).

### contracts

1. `pagamento.ts` (folha, só `zod`): `MotivoReembolsoPagamento` (`:318-325`) + `"cortesia"`, com docstring (0050).
   `DevolverCortesiaInput = z.object({ valorCentavos: z.number().int().min(1).max(MAX_REEMBOLSO_ESPERADO_CENTAVOS) }).strict()`
   (o teto técnico de `:277`; o teto de verdade é do servidor).

### api

2. `schema.prisma`: `enum MotivoReembolso` (`:1119-1127`) + `cortesia`. Migration
   `20261112200000_0050_devolucao_cortesia/migration.sql`: `ALTER TYPE "MotivoReembolso" ADD VALUE 'cortesia';` (aditiva,
   fora de transação com uso do valor — não há uso na mesma migration). Gerar com `migrate diff`, como as anteriores.
3. `EscritorPagamentoReserva.devolverCortesia({ tenantId, reservaId, sessaoId, valorCentavos, agora })`, em
   `emTransacao`:
   - `exigir(tx.reserva.count({ where: { id: reservaId, tenantId, status: "cancelada" } }))` — leitura, não escrita
     (cancelada é estado final; não volta a confirmada). Se o `exigir` só aceita `{ count }` de `updateMany`, uma
     checagem local equivalente que lança `TransicaoRecusada`.
   - `exigir(tx.sessaoPagamento.updateMany({ where: { id: sessaoId, tenantId, status: "paga", reembolsoId: null,
     pagamento: { tenantId, reservaId, sessaoPagaId: sessaoId }, contestacoes: { none: { tenantId, situacao: { in:
     [...CONTESTACAO_BLOQUEIA_PARCIAL] } } } }, data: { status: "reembolso_pendente", motivoReembolso: "cortesia",
     reembolsoValorCentavos: valorCentavos, reembolsoDevolveTarifa: false, reembolsoSolicitadoEm: agora,
     proximaTentativaEm: null } }))`.
   - Recusa `tenantId` vazio antes de tudo (como `anonimizarConsumidor`, 0046). `false` = não casou.
   - A relação `pagamento` no `where` amarra a sessão à reserva **dentro** do tenant (se o nome da relação no schema
     for outro, o equivalente; ver premissa P3).
4. `services/pagamentos/DevolverCortesiaService.ts` (`@injectable`, Prisma, escritor, `ReembolsarSessaoService`, relógio):
   1. `pagamento = pagamentoReserva.findFirst({ where: { reservaId, tenantId }, select: { status, sessaoPagaId,
      valorServicosCentavos, reserva: { select: { status } } } })`. Sem pagamento ⇒ `404 RESERVA_NOT_FOUND` (o mesmo
      do cancelar, `CancelarReservaPainelService.ts:78`; reserva de outro tenant cai aqui).
   2. `pagamento.status !== "pago" || !sessaoPagaId || reserva.status !== "cancelada"` ⇒ `409 DEVOLUCAO_INDISPONIVEL`.
   3. `sessao = sessaoPagamento.findFirst({ where: { id: sessaoPagaId, tenantId }, select: { status, totalCentavos,
      reembolsoId } })`; `status !== "paga"` ⇒ `409 DEVOLUCAO_INDISPONIVEL`.
   4. Contestação (`contestacaoPagamento.count` com `tenantId`, `sessaoId`, `situacao in BLOQUEIA_PARCIAL`) > 0 ⇒
      `409 REEMBOLSO_EM_CONTESTACAO` (código já usado no `ReembolsoManualService.ts:49`).
   5. `teto = min(valorServicosCentavos, totalCentavos)`; `valorCentavos > teto` ⇒ `400 DEVOLUCAO_ACIMA_DO_PRECO`.
   6. `ok = escritor.devolverCortesia(...)`. `!ok` ⇒ reler a contestação: há ⇒ `409 REEMBOLSO_EM_CONTESTACAO`; senão
      `409 DEVOLUCAO_INDISPONIVEL` (o segundo clique cai aqui).
   7. `try { await reembolsar.execute({ tenantId, sessaoId, timeoutMs: TIMEOUT_REEMBOLSO_PAINEL_MS }) } catch { warn }`
      — o mesmo fail-open de `CancelarReservaPainelService.ts:165-175`; log com o id da sessão, sem valor nem pessoa.
   8. Devolve `lerPagamentoResumo(prisma, tenantId, reservaId, "painel", tz)` (`montarPagamentoResumo.ts:139`).
   Sem trava de Redis: a serialização é a transição condicional, como nos outros caminhos de reembolso (nenhum deles usa
   `comTravaDoPagamento`).
5. Rota em `routes.ts`, ao lado do reembolso manual (`:394-407`):
   `agendamentoRoutes.post("/reservas/:reservaId/pagamento/devolver", ensurePapel("owner"), handler)` — `reservaId` por
   `z.string().uuid()`, corpo por `DevolverCortesiaInput.parse(req.body ?? {})`, `tenantId: req.tenant!.id`,
   `res.json(resumo)`.
6. E-mail: `paragrafosReembolso` (`RenderizarNotificacaoService.ts:99-125`) ganha o ramo `cortesia`:
   "O estabelecimento devolveu {devolvido} do seu pagamento, mesmo fora do prazo de devolução." e, com `retida > 0`,
   "O restante ({retida}) não é devolvido.". (A primeira linha genérica "Devolvemos …" continua.)
7. Aviso ao dono (`paragrafoPagamentoAviso`, `RenderizarAvisoEstabelecimentoService.ts:77-93`): não muda. O aviso do
   cancelamento sai antes da cortesia; se o worker o renderizar depois, a sessão já não está `paga` e o parágrafo sai
   `null` (premissa P6) — aceitável, o dono acabou de devolver.

### painel

8. `lib/api/agendamento.ts`: `devolverCortesia(reservaId, valorCentavos) ⇒ PagamentoResumo` (`POST
   ${base}/reservas/:id/pagamento/devolver`).
9. `hooks/useReservas.ts`: `useDevolverCortesia()` no molde do `useReembolsoManual` (`:97-106`): `onSettled` invalida
   `PAGAMENTOS_KEY` e `RESERVAS_KEY` (o histórico mora sob `RESERVAS_KEY`, `:127`).
10. `lib/pagamentoOnline.ts`: `MOTIVO_REEMBOLSO.cortesia = "você devolveu por cortesia"` (o `Record` força);
    `podeDevolverCortesia(reserva, dono) = dono && reserva.status !== "confirmada" && reserva.pagamento?.situacao ===
    "sem_devolucao"`; `tetoCortesia(p) = Math.min(p.valorServicosCentavos, p.totalCentavos)`; textos do modal, dos
    toasts e das recusas (`DEVOLUCAO_INDISPONIVEL`, `REEMBOLSO_EM_CONTESTACAO`, `DEVOLUCAO_ACIMA_DO_PRECO`) como funções
    puras testáveis.
11. Conversão de reais: `textoParaCentavos` e `reaisParaTexto` de `lib/promocoes.ts:81-92` vão para um
    `lib/dinheiro.ts` (exportadas), e `promocoes.ts` passa a importar de lá (sem mudar comportamento; os testes de
    promoções seguem verdes).
12. `components/DevolverCortesiaModal.tsx` no molde do `JuntarClienteModal.tsx:53-86` (estado `enviando`, botão
    desabilitado, fecha no sucesso): campo `inputMode="decimal"` preenchido com o teto, validação local (vazio, ≤ 0,
    acima do teto, mais de duas casas — `NaN` do `textoParaCentavos`), botão "Devolver R$ X". No sucesso, toast pelo
    `situacao` do resumo devolvido (`reembolsado_parcial` ⇒ "Devolução feita…", senão "Devolução em andamento…"). No
    erro, toast pelo código e o `onSettled` já relê.
13. `ReservaDetalheSheet.tsx`: com `podeDevolverCortesia`, o `rodape` (`:160-180`, hoje vazio para cancelada) mostra
    "Devolver ao cliente", que abre o modal.

### agendar

Só o texto do AJ-8.

### Ajustes da validação (spec-critique + invariantes-guard, 2026-11-12)

Valem sobre os itens acima; onde divergem, vale isto. A primeira passada achou três premissas implícitas falsas
(NO-GO); estes ajustes as corrigem e a crítica fecha em GO com ajustes (`critique.md`, `invariantes-guard.md`).

- **AJ-1 (alta) — devolução feita antes pelo Stripe.** Uma devolução PARCIAL pelo painel do Stripe não é registrada
  (`ProcessarEventoPagamentoService.ts:138`): a sessão segue `paga`, o painel mostra `sem_devolucao`, e na execução o
  `reembolsoExistente` (`ReembolsarSessaoService.ts:224-235`) adotaria o refund antigo como se fosse a cortesia (o
  cliente recebe o e-mail sem dinheiro novo) ou somaria acima do teto. O serviço, **antes** da transição, relê a
  cobrança no Stripe com o `acct_` da sessão (`paymentIntents.retrieve(pi, { expand: ["latest_charge"] })`, tempo-limite
  do painel, sem retentativa): `amount_refunded > 0` ⇒ `409 DEVOLUCAO_JA_FEITA_NO_STRIPE` ("já houve devolução por fora;
  complete pelo Stripe"); PI nulo ⇒ `409 DEVOLUCAO_INDISPONIVEL`; conta inacessível ou Stripe fora ⇒
  `503 PAGAMENTO_INDISPONIVEL` (código existente) — nada gravado. A corrida restante (o lojista devolve pelo Stripe entre
  esta leitura e o job) é o R-1 da spec, aceito.
- **AJ-2 — sem contestação nenhuma.** A cortesia exige **zero** contestações na sessão, em qualquer situação (consulta,
  aberta, ganha, perdida, encerrada): `contestacoes: { none: { tenantId } }` no escritor e `count` > 0 ⇒
  `409 REEMBOLSO_EM_CONTESTACAO` no serviço. Fecha dois casos: consulta (o resumo diz `sem_devolucao`, mas o parcial
  bloqueia) e a reserva que o próprio lojista cancelou com contestação depois ganha/encerrada (o estado de partida é o
  mesmo, `cancelarPagoSemReembolso`, `CancelarReservaPainelService.ts:141-144`). No painel, `podeDevolverCortesia` exige
  `pagamento.contestacao === null`.
- **AJ-3 — escritor sem `count` avulso.** `exigir` só aceita `{ count }` (`EscritorPagamentoReserva.ts:916-919`). A
  reserva entra no filtro da relação, num único `updateMany`: `pagamento: { tenantId, reservaId, status: "pago",
  sessaoPagaId: sessaoId, valorServicosCentavos: { gte: valorCentavos }, reserva: { tenantId, status: "cancelada" } }`,
  mais `totalCentavos: { gte: valorCentavos }`, `paymentIntentId: { not: null }` e `reembolsoId: null` na sessão
  (o teto também no escritor, defesa em profundidade). P3 e P10 confirmados (relação em `schema.prisma:1177-1178`; o
  `ocupacao.gate` só casa escrita).
- **AJ-4 — 404 só para reserva.** Reserva por `{ id, tenantId }` ⇒ `404 RESERVA_NOT_FOUND`; reserva sem
  `PagamentoReserva` ⇒ `409 DEVOLUCAO_INDISPONIVEL`.
- **AJ-5 — e-mail sem repetir o valor.** O ramo `cortesia` de `paragrafosReembolso` diz só o contexto: "O
  estabelecimento fez esta devolução por cortesia." e, com `retida > 0`, "O restante ({retida}) não é devolvido." (a
  linha fixa "Devolvemos …" já dá o valor). Não fala em "fora do prazo".
- **AJ-6 (alta, painel) — onde está o botão.** A Agenda não lista canceladas (`AgendaPage.tsx:132-136`,
  `useReservas.ts:36`, `ListarReservasPainelService.ts:41`). O botão fica em **dois** lugares: na tela **Pagamentos**
  (`LinhaPagamento`, `PagamentosPage.tsx:114-152`, só do dono), ao lado de "Histórico", e no detalhe da reserva aberto
  pela **área de clientes** (`ClienteDetalheSheet.tsx:250`). Para a linha, `ItemPagamento` (`pagamento.ts:302`) ganha
  `valorServicosCentavos` (o `ListarPagamentosService` já lê o pagamento) — aditivo. O modal recebe `{ reservaId,
  meio, valorServicosCentavos, totalCentavos }`, comum às duas origens.
- **AJ-7 (painel) — Esc e modal irmão.** O modal é irmão do `BottomSheet` do detalhe (Fragment), com
  `fecharAoTocarFora={false}`, e o `onFechar` do detalhe não age com o modal aberto — o mesmo cuidado do
  `ClienteDetalheSheet.tsx:135-139`.
- **AJ-8 (painel + agendar) — "a taxa não volta" engana na cortesia menor.** Quando `valorDevolvidoCentavos <
  valorServicosCentavos`, o parêntese vira "({restante} não foi devolvido)", com `restante = total − devolvido`, no
  painel (`linhaPagamentoReserva`, `pagamentoOnline.ts:145-168`) e no agendar (`textoPagamentoResumo`,
  `agendar/src/lib/pagamento.ts:353-354`). **O agendar passa a ser afetado** (só texto, com teste).
- **AJ-9 (painel) — miudezas.** Botão escondido com teto < 1; mensagem do campo genérica ("Valor inválido") para
  qualquer `NaN`; `lib/promocoes.ts` reexporta `textoParaCentavos` (o `promocoes.spec.ts` importa de lá).
- **AJ-10 (gates e testes).** `cobranca.gate.spec.ts`: a rota em `STRIPE_PRIVADAS`, em `LISTA_DO_PLANO.privadas` e no
  array da checagem `["exigirPapel", handler]` (`:365`, o único ponto que o gate não pega sozinho); o comentário "as 7
  rotas" e o texto do §2 de `invariantes.md` acompanham. HTTP: dono de A com o `reservaId` de B ⇒ 404, a sessão de B
  segue `paga` e o Stripe não é chamado. Escritor: corrida `charge.refunded` integral antes do `reembolsoId` ⇒
  `tarifaPlataformaPendente` continua falso (C3).
- **AJ-11 — cortesia integral pelo webhook.** Com taxa 0 (teto = total), um `charge.refunded` integral que chegue antes
  do `reembolsoId` marca `reembolsoExterno` e zera o valor: o histórico diz "devolvido externamente". Sem dinheiro em
  dobro; a mesma corrida da 0030. Aceito (R-6).


## Mudanças no contrato (@aurea/contracts)

- `MotivoReembolsoPagamento` + `cortesia`; `DevolverCortesiaInput` exportado. Rebuild do contracts antes da api/painel.
- `PagamentoResumo` e `SituacaoPagamentoResumo` **não** mudam.

## Verificação das invariantes (evidências)

| Invariante | Como é garantida nesta feature | Evidência (arquivo:linha / decisão) |
|-----------|-------------------------------|-------------------------------------|
| Isolamento por tenant | Tenant de `req.user` (`withTenant` no roteador, `routes.ts:132-136`). Pagamento por `{ reservaId, tenantId }`, sessão por `{ id: sessaoPagaId, tenantId }`, contestação com `tenantId`; a escrita pelo escritor único, com `tenantId` no `where` da reserva, da sessão, da relação `pagamento` e das contestações, e `tenantId` vazio recusado. O Stripe é chamado com o `acct_` gravado na sessão (`ReembolsarSessaoService`, 0029). Reserva de outro tenant ⇒ `404`, sem escrita e sem chamada. | `pagamentoWriters.gate.spec.ts` (lista fechada de arquivos escritores continua a mesma); teste do serviço com reserva de B pelo dono de A; teste do escritor: sessão de outro tenant / de outra reserva ⇒ `false`. |
| Entitlement | Rota no roteador privado, atrás de `ensureEntitlement("agendamento")`, com `ensurePapel("owner")` antes do handler. Ela alcança o `StripeClient` (via `ReembolsarSessaoService`): entra em `STRIPE_PRIVADAS` e `COBRANCA_PRIVADAS` (`cobranca.gate.spec.ts:233-244`) e na checagem de `["exigirPapel", handler]` (`:364-369`). A conclusão pelo job segue a exceção já declarada (§2). Não é recurso de plano. | `cobranca.gate.spec.ts` atualizado; teste HTTP: assinatura vencida ⇒ `402` sem escrita; papel `staff` ⇒ `403` sem escrita. |
| Superfície pública endurecida | Nenhuma rota pública nova; nenhuma leitura pública muda de forma (situações já existentes). As leituras públicas continuam fora do grafo do Stripe (`cobranca.gate.spec.ts:372-437` sem mudança). | `publicRoutes.gate.spec.ts` sem mudança. |

## Verificação de premissas

| # | Premissa | Status | Evidência |
|---|---|---|---|
| P1 | Cancelado fora do prazo deixa sessão `paga`, sem motivo/valor, e pagamento `pago` com `sessaoPagaId` | ✅ | `CancelarReservaPorTokenService.ts:152-154`; `EscritorPagamentoReserva.ts:546-552` |
| P2 | Valor não nulo ⇒ o job manda `amount`, usa `reembolsoDevolveTarifa`, bloqueia pelo conjunto do parcial e o resumo sai parcial | ✅ | `ReembolsarSessaoService.ts:108-122, 212-219`; `montarPagamentoResumo.ts:105` |
| P3 | `SessaoPagamento` tem relação navegável com `PagamentoReserva` para o filtro no `updateMany` | ✅ | `schema.prisma:1177-1178` (AJ-3) — Conferir o nome da relação no `schema.prisma:1174-1232`; senão, ler o `PagamentoReserva` na transação por `{ reservaId, tenantId, sessaoPagaId: sessaoId }` com `count` antes do `updateMany` |
| P4 | O e-mail `reembolso` sai para todo motivo não nulo, uma vez por sessão | ✅ | `ReconciliarPagamentosService.ts:184-201, 230-247` |
| P5 | O agendar já trata `reembolso_em_andamento` e `reembolsado_parcial` com o valor devolvido | ⚠️ | Trata, mas o texto "(a taxa não volta)" engana na cortesia menor que o preço: AJ-8 — `agendar/src/lib/pagamento.ts:342-385` |
| P6 | O aviso ao dono não quebra com sessão em `reembolso_pendente(cortesia)` | ✅ | `RenderizarAvisoEstabelecimentoService.ts:83-89`: motivo ≠ `cancelada_pelo_cliente` e status ≠ `paga` ⇒ `null` |
| P7 | O histórico passa o motivo por `lerEnum(MotivoReembolsoPagamento)`: sem o valor no contrato viraria `null` | ✅ | `HistoricoPagamentoService.ts:124` — o contrato muda junto |
| P8 | `ReembolsarSessaoService.execute` aceita `timeoutMs` e não lança no caminho normal | ✅ | `CancelarReservaPainelService.ts:165-175` usa igual, dentro de `try` |
| P9 | `pedirDevolucaoTarifa` não age na cortesia | ✅ | `EscritorPagamentoReserva.ts:691-707` exige valor nulo e `devolveTarifa: true` |
| P10 | O `ocupacao.gate` não precisa classificar o método novo (não escreve `Reserva`) | ✅ | `ocupacao.gate.spec.ts:78` só casa escrita (AJ-3) — Conferir se o gate casa por `tx.reserva.` (leitura `count`); se casar, ajustar o regex para só escrita ou classificar como leitura |
| P11 | `ListarPagamentosService` (filtro "parcial") e `PendenciasPagamentoService` não dependem de motivo | ✅ | `ListarPagamentosService.ts:15-30` (status + valor) |

## Arquivos por app (criar/alterar)

### contracts
- `packages/contracts/src/modules/agendamento/pagamento.ts`.

### api
- `prisma/schema.prisma` + `prisma/migrations/20261112200000_0050_devolucao_cortesia/migration.sql`.
- `services/pagamentos/EscritorPagamentoReserva.ts` (+ `EscritorPagamentoReserva.spec.ts`).
- `services/pagamentos/DevolverCortesiaService.ts` (novo) + `services/pagamentos/DevolverCortesiaService.spec.ts`.
- `routes.ts`; `cobranca.gate.spec.ts`; `pagamentoPainel.http.spec.ts` (HTTP: dono, staff, 402, outro tenant, corpo).
- `services/notificacoes/RenderizarNotificacaoService.ts` (+ teste de `paragrafosReembolso`).
- `ReembolsarSessaoService.spec.ts`: um caso com motivo `cortesia` (amount, `refund_application_fee: false`).

### agendar
- `lib/pagamento.ts` (+ spec) — AJ-8.

### painel
- `pages/agendamento/PagamentosPage.tsx` (AJ-6), `lib/api/agendamento.ts`, `hooks/useReservas.ts`, `lib/pagamentoOnline.ts` (+ spec), `lib/dinheiro.ts` (novo, + spec),
  `lib/promocoes.ts`, `components/DevolverCortesiaModal.tsx` (novo), `components/ReservaDetalheSheet.tsx`.

### docs
- `specs/system/glossario.md` (Reembolso: a cortesia), `context-map.md` (uma linha), `invariantes.md` (§2, a rota nova
  na lista do `cobranca.gate`), `deploy.md` (migration + sem sobreposição), `roadmap.md` (#141 ▶ → ✅).

## Ordem de execução

contracts (+ build) → api (migration, escritor, serviço, rota, e-mail, gates, testes) → painel (dinheiro, api, hook,
textos, modal, sheet) → docs.

## Riscos / rollback

- Riscos de produto R-1 a R-5 da spec (aceitos).
- **Rollback:** `ADD VALUE` em enum do Postgres não se desfaz sem recriar o tipo; o valor órfão é inofensivo. Reverter
  só o código **depois** de gravar uma cortesia deixaria sessões com `motivoReembolso = cortesia` que o Prisma antigo
  não lê: não reverter só o código depois da primeira cortesia (como a 0030, risco 8). Antes disso, reverter é livre.
- **Deploy:** só a migration, sem env nem passo no Stripe. Sem sobreposição de instâncias. Linha no `deploy.md`.

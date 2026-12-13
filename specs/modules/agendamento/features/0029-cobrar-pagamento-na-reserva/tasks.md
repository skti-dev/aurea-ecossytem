# Tarefas — [0029] Cobrar o pagamento na reserva

> Branch: `feat/0029-cobrar-pagamento-na-reserva`, a partir de `staging` (não existe `sprint-NN`).
> Ordem: contracts → api → agendar → painel → docs. Revisão 3, alinhada ao `plan.md` pós-críticas (duas rodadas).
> Referências `T*`/`P*` são do [`plan.md`](./plan.md).
> ⚠️ A suíte da api **não toca banco real** (`vitest.config.ts`). Onde a garantia é do Postgres
> (transição condicional, unicidade, `$transaction`), o aceite afirma o **formato** do `where` e o
> tratamento de `count 0`/`P2002`, e diz isso.

## contracts (@aurea/contracts)

- [x] **C0.** Criar a branch `feat/0029-cobrar-pagamento-na-reserva` a partir de `staging`.
- [x] **C1.** `modules/agendamento/pagamento.ts` **folha** (só `zod`): enums, tabela, `calcularTaxaPagamentoOnline`,
  `OpcaoPagamento`, `OfertaPagamento`, `PagamentoResumo`, `DefinirPagamentoOnlineInput`, `PendenciasPagamento`.
  Em `index.ts`: `DadosConsumidor`, `IniciarPagamentoInput`, `PagamentoIniciado`, `SituacaoPagamentoInput`,
  `PagarNoLocalInput`, `SituacaoPagamento`; extensões de `HoldCriado`, `AgendamentoConfig`, `ReservaPublica`,
  `ReservaPainel`; `consumidor.ts` importa `PagamentoResumo` da folha. — aceite: `build` + **smoke de runtime**
  (importar o `dist` no node) + suítes de agendar e painel rodando.
- [x] **C2.** `pagamento.spec.ts`: R$ 100 ⇒ 10561/10222; R$ 35 cartão ⇒ 3723; propriedade "líquido pela tabela ∈
  {preço, preço+1}" de 1 a 400000 nos dois meios; `IniciarPagamentoInput` recusa campo de valor e `tenantId`;
  `PagamentoIniciado` recusa `http:` e outro host; `SituacaoPagamento.pixInstrucoesUrl` recusa host fora da
  lista; respostas aceitam campo a mais (não estritas); `DadosConsumidor` estrito;
  `AgendamentoConfigInput.parse` **descarta** `pagamentoOnline`.

## api

- [x] **A1.** Schema + migration aditiva (T1): enums, `AgendamentoConfig.pagamentoOnline`, `PagamentoReserva`,
  `SessaoPagamento`, lado reverso em `Reserva`, `onDelete: Restrict`, índices; comentário do ledger Connect.
  Parar o api dev antes (memória). — aceite: `prisma validate`, `migrate dev`, `generate`. — isolamento.
- [x] **A2.** Env `PAGAMENTOS_RECONCILIACAO_MIN`; `.env.example`/`.env.*.example` com os sete eventos Connect,
  nota do `stripe listen` e ordem de deploy; aviso de boot "chave de produção (não `sk_test_`/`rk_test_`) com
  `APP_AGENDAR_URL` sem https público ⇒ pagamento online desligado" (função pura com spec: `rk_live_`,
  `https://localhost`, `http://`); script `pagamentos:fumaca`. — aceite: sobe sem a env.
- [x] **A3.** `shared/infra/stripe/idempotencia.ts` e a 0020 passa a usá-lo. — aceite: suíte de `core/recebimentos`
  verde sem mudar teste; spec do helper (repetido ⇒ 2ª chamada com `:r`; erro novo ⇒ propaga sem 2ª).
- [x] **A4.** `HoldStore.prolongar` (Lua, fake, `contadores.spec.ts`: dono ⇒ `true`; outro ⇒ `false`; vencida ⇒
  `false`) e `hashIpAgrupado` (IPv4 inteiro; IPv6 por /64) com spec. Limite do webhook Connect para 300/min.
- [x] **A5.** `situacaoCobranca` (só leitura) + spec: sem linha, desconectada, sem acesso, ativa com/sem Pix.
- [x] **A6.** `EscritorPagamentoReserva` (T2) + `pagamentoWriters.gate.spec.ts` (allowlist de um arquivo para as
  **duas** tabelas; SQL cru; proibição de `.metadata` e `.client_reference_id` em `services/pagamentos/`) +
  spec (formato de cada `where` com `tenantId` e status de origem; `count 0` em cada método; as `$transaction`
  abortam se qualquer lado der `count 0`, **exceto** o lado da reserva do `encerrarSessao` (best-effort);
  `devolverSessao` nunca a partir de `paga`; `novaSessao` recusa a 4ª; `confirmarPago` exige `expiraEm > agora`,
  `confirmarPagoTardio` não; `confirmarNoLocal` numa transação; `adiarReembolso` zera o `reembolsoId` falho;
  `reembolsoFalhouDepois`; `reembolsoExterno` só sem reembolso nosso; `falharReembolso` zera o `reembolsoId`;
  `reembolsoManual` só de `reembolso_falhou` e **nunca** marca `tarifaPlataformaPendente`; `confirmarNoLocal` com
  `expiraEm > agora` no `where`;
  leituras encadeadas com `tenantId` em cada salto). — isolamento.
- [x] **A7.** `OfertaPagamentoService` (T4) + spec: desligado; sem conta; sem acesso; `sk_live_` + http; preço zero;
  total < 50 (cartão e Pix); Pix sem `pixAtivo`; Pix > R$ 3.000; Pix a 81 dias; obrigatório com oferta nula.
  `CriarHoldService` devolve `pagamento`; com `desligado` o resto do `HoldCriado` é idêntico ao de hoje.
- [x] **A8.** **Commit próprio:** `conferirDonoDoHold.ts` + `confirmarReservaDoHold.ts` extraídos, `/confirmar`
  condicional com `status: "hold"` **e** `expiraEm > agora` no `where` (T6). — aceite: suíte atual de
  hold/confirmar/carrinho/consumidor verde; "`count 0` ⇒ 409".
- [x] **A9.** `/confirmar` com pagamento: `409 PAGAMENTO_OBRIGATORIO` e `409 PAGAMENTO_EM_ANDAMENTO` **antes de
  qualquer escrita e de liberar travas** (teste: nenhuma escrita, travas intactas); obrigatório com oferta nula ⇒
  confirma. — superfície.
- [x] **A10.** `IniciarPagamentoService` (T5) + rota (`rateLimitPublicoCriacao → comEntitlement →
  comSessaoConsumidor`). Casos: parâmetros exatos da sessão (uma asserção por campo do T5.11, com `stripeAccount`
  do snapshot, chave `aurea-sessao:<id>`, `expires_at` igual ao gravado, `adaptive_pricing`, meio único, sem
  parcelamento, Pix 600 s, URLs de env + slug do banco); oferta recalculada; `dados` exigido só na 1ª; clique
  duplo (`P2002` ⇒ relê); trava do pagamento ocupada ⇒ 409; mesma URL devolvida sem gastar teto nem disjuntor;
  troca de meio (expire ok; expire "já concluída" ⇒ **núcleo** do Finalizar; expire com erro ⇒ 503 **sem** sessão
  nova); Pix `processando` ⇒ 409 com o tempo restante, **nenhuma** chamada a `paymentIntents.cancel`; `criando`
  anterior encerrada; **4ª sessão ⇒ 409 LIMITE_DE_TENTATIVAS**; **`prazoMaximo` estourado ⇒ 409**; teto por IP
  (por horário, 60 min) ⇒ 429, **devolvido** quando nada foi criado; disjuntor por tenant (200/h) ⇒ 429 + log;
  prova de dono pelo hash quando o Redis perdeu as travas **e re-trava com NX** no prolongamento (negado ⇒ 409); `dados` atualizados sem sessão viva; URL com outro
  host ⇒ expire + 503; `account_invalid` ⇒ releitura da 0020 + 503 e o pagamento **segue** `em_andamento`;
  `invalid_request_error` com `param` de e-mail ⇒ 422, outro ⇒ 503 + log de erro com contador e disjuntor
  devolvidos; ramo do cache; idempotency error ⇒ 409; timeout ⇒ sessão fica `criando` e a
  próxima tentativa usa **outra chave**. — isolamento, superfície.
- [x] **A11.** `FinalizarPagamentoService` (T7) + spec com **cada linha da tabela, na ordem** (inclui tenant
  suspenso ⇒ devolve; `processando` resolvido só por releitura), mais: `execute` × `nucleo` (quem segura a trava
  chama o núcleo); trava ocupada (webhook propaga; situação responde o banco; job pula); `criando` vencida ⇒ encerrada; `account_invalid` ⇒ só
  log; `count 0` ⇒ uma releitura e depois `conflito` (sem laço); E3 com duas finalizações concorrentes (a trava
  serializa: nunca "confirmada com reembolso"); `aoConfirmar` uma vez; `paymentIntentId` gravado; no webhook não
  chama o reembolso. Confere os campos de `PaymentIntents.d.ts` usados (P23).
- [x] **A12.** `SituacaoPagamentoService` (T9) + rota (`semCache → rateLimitSituacaoPagamento → comEntitlement`,
  além do de leitura do router): segredo errado e inexistente ⇒ o mesmo 404; token **só** em `confirmada`
  (pago e no local); `modo` e `oferta` com pagamento `em_andamento` sem sessão `processando` (inclusive com
  sessão `aberta`, o caso do `cancel_url`); `meio`/`total` nulos sem sessão; `pixInstrucoesUrl` só em
  `aguardando_pix`; `devolvido` × `cancelada`; `keyGenerator` com reservaId não-uuid ⇒ só IP; cooldown;
  Stripe fora ⇒ 200 com o banco; libera as travas; **20 consultas em 1 min não dão 429** e não gastam o balde de
  criação.
- [x] **A13.** `PagarNoLocalService` + rota `…/pagamento/no-local` (`rateLimitPublicoCriacao → comEntitlement`):
  sem pagamento ⇒ 409 `PAGAMENTO_INEXISTENTE`; obrigatório com oferta ⇒ 409 **mesmo depois de um 503/429**;
  **disjuntor estourado + obrigatório ⇒ 409** (nenhuma rota confirma sem pagar — teste HTTP percorrendo
  `/confirmar`, `no-local` e `pagamento`); opcional ⇒ encerra a sessão `aberta` e confirma com os dados do
  pagamento **numa transação** (`confirmarNoLocal`); oferta nula no obrigatório ⇒ confirma; sessão já paga ⇒
  resposta da reserva paga; `processando` ⇒ 409; expire falhou ⇒ 503; "503 no create ⇒ no-local conclui" (opcional).
- [x] **A14.** `ReembolsarSessaoService` + `AtualizarReembolsoService` (T12) + spec: lista antes de criar e adota;
  integral; `refund_application_fee` por motivo (G1); chave `aurea-reembolso:<id>:<tentativa>` (a 2ª tentativa
  depois de um `failed` usa chave **nova**); ramo do cache; `succeeded`, `pending`, `failed`;
  `charge_already_refunded`/`invalid_request_error` ⇒ lista e adota/externo; adotado em motivo que devolve o 1% ⇒
  `tarifaPlataformaPendente` ⇒ `applicationFees.createRefund` na conta da plataforma com chave `aurea-taxa:<id>`
  (falha ⇒ o job retenta; sucesso ⇒ `tarifaPlataformaDevolvidaEm`); **saldo** (como erro **e** como reembolso `failed`) ⇒ adia
  (1 h, 6 h, 24 h, diária) até 85 dias e só então `saldo`; `refund.failed` depois de `reembolsada` ⇒ volta a
  pendente; `account_invalid` ⇒ releitura + `conta_inacessivel`; 24ª falha ⇒ `sem_resposta`.
- [x] **A15.** Cancelamentos (T10): token ⇒ `409 RESERVA_PAGA` antes de qualquer escrita e sem importar serviços
  que chamam o Stripe; painel: confirmada paga ⇒ cancelamento + pedido de reembolso **numa** transação, depois o
  reembolso com 5 s fail-open, resposta com `pagamento`; hold com pagamento `em_andamento` ⇒ expira a sessão `aberta`
  ("já concluída" ⇒ núcleo do Finalizar antes, com o motivo `cancelada_pelo_estabelecimento`; `processando` não é
  revogável: a resposta avisa), cancela, sem `aoCancelar`; Redis fora ⇒ 503; duplo clique ⇒ um reembolso; sem pagamento ⇒ igual a hoje (suíte verde). Docstring.
- [x] **A16.** Webhook (T8): interface + token DI, impl no módulo, registro no `container.ts` (e processador falso
  na suíte da 0020); sete tipos; prefixo amarrado ao tipo; **busca no banco antes do Stripe**. Testes: cada tipo
  chega ao processador com o `tenantId` da conta; sessão/reembolso/cobrança desconhecidos (inclusive criados pelo
  lojista) ⇒ `sem_pagamento` com **zero** escritas e **zero** chamadas ao Stripe, em todos os tipos; prefixo trocado ⇒ `ignorado`; conta desconectada ⇒ `ignorado`; trava ocupada/timeout ⇒
  reivindicação devolvida; `charge.refunded` com o PI do corpo como **pré-filtro** no banco (não achou ⇒ zero
  chamadas) e relido pelo `ch_`, com `payment_intent` **da releitura** igual ao da
  sessão e `refunded: true` ⇒ `reembolsoExterno` (parcial ⇒ nada; com reembolso nosso ⇒ nada); `refund.failed`
  em sessão `reembolsada` ⇒ `reembolsoFalhouDepois`; evento de pagamento no endpoint do **Billing** ⇒ ignorado
  sem ledger; limite 300/min.
- [x] **A17.** Job (T13) + `worker.ts` + `server.ts`: ordem por `verificadoEm`, carimbo antes, lotes de 50, só
  vencidos, `processando` pelo `pixExpiraEm` **só relendo** (sem cancel), pagamentos `em_andamento` órfãos ⇒
  `encerrarPagamento(expirado)` (com a trava e "nenhuma sessão viva" na transação), `tarifaPlataformaPendente` ⇒
  devolução do 1%, `findMany` com `select: { id, tenantId }` (formato afirmado), um
  erro não para a rodada, uma linha de log; `account_invalid` ⇒ releitura da 0020 + encerra `conta_inacessivel`.
- [x] **A18.** Modo e pendências (T14): `PUT /config/pagamento-online` com `ensurePapel("owner")`; `admin` ⇒ 403;
  sem `podeCobrar` ⇒ 409; desligar sempre; **tenant sem linha de config** ⇒ cria com os defaults; `PUT /config`
  com o campo no corpo não muda; `GET /config` devolve; resposta do PUT `{ pagamentoOnline }`.
  `GET /pagamentos/pendencias` por tenant (`itens` só para o dono, `take: 50`; `[]` para admin/operador; nenhum
  dado além do listado). `POST /pagamentos/sessoes/:id/reembolso-manual`: dono; `admin` ⇒ 403; sessão de outro
  tenant ⇒ 404; fora de `reembolso_falhou` ⇒ 409; **conta acessível** ⇒ `refunds.list`: achou ⇒ adota (e o 1% volta
  se o motivo pedir), não achou ⇒ `409 REEMBOLSO_NAO_ENCONTRADO`; **conta inacessível** ⇒ declaração com
  `reembolsoDeclaradoPor/Em` e **sem** devolução do 1% (teste afirma zero chamadas a `applicationFees`). Mocks de config dos HTTP existentes ganham o campo.
- [x] **A19.** Resumo (`montarPagamentoResumo`, tabela pura cliente × painel) em `montarReservaPublica`,
  `montarReservaPainel` e Minhas reservas, **lido por `{ reservaId, tenantId }`** (formato afirmado);
  `publico.exposicao.spec.ts` atualizado (nenhum id do Stripe, nenhum `segredoHash`, nenhum dado do consumidor
  antes da confirmação).
- [x] **A20.** **Gates e portões (herdado a):**
  - `publicRoutes.gate.spec.ts`: lista exata das rotas de pagamento no portão **padrão**; limitadores antes do
    portão; `ROTAS_COM_SESSAO` (+ pagamento) e `ROTAS_SEM_CACHE` (+ situação); lista das rotas que **confirmam**
    (`/confirmar`, `no-local`) no portão padrão; a regra "exatamente 2 com hold/confirmar" intacta;
  - `cobranca.gate.spec.ts`: lista exata das rotas (públicas e privadas) cujo handler alcança o `StripeClient`
    por **import transitivo** (grafo de imports a partir do arquivo do serviço), todas com `portaoEntitlement`;
    o cancelar e o GET por token não o alcançam; `montarPagamentoResumo`/`PendenciasPagamentoService` não
    importam o Stripe; as rotas do modo e do reembolso manual com `exigirPapel`;
  - HTTP "conta `ativa` + assinatura vencida ⇒ 402" em cada rota da lista, com **zero** chamadas ao Stripe;
  - comportamento da exceção: webhook e job finalizam e reembolsam com a assinatura vencida.
  — entitlement.
- [x] **A21.** `scripts/pagamentos-fumaca.ts` (F1–F5, com a F4 da revisão 3), recusa chave de produção pela
  regra do T4.3. — aceite: compila e imprime o roteiro;
  a execução é do Augusto.

## agendar

- [x] **G1.** `lib/api/agendamento.ts` (+ spec): `iniciarPagamento`, `pagarNoLocal`, `consultarSituacaoPagamento`
  com `XInput.parse` na entrada **e** `PagamentoIniciado.parse`/`SituacaoPagamento.parse` na resposta (aceitam
  campo a mais); `format.ts` com os códigos novos; `submissoes.gate.spec.ts` com as três (3º argumento `{ headers }`).
- [x] **G2.** `lib/pagamentoPendente.ts` + spec: só `{ reservaId, segredoHold, criadoEm }`, validade 75 min,
  storage indisponível ⇒ `null` sem exceção.
- [x] **G3.** `lib/pagamento.ts` + spec: rótulos, "preço + taxa = total", pré-seleção, textos por situação (com
  `meio`/`total` nulos), a política do polling (intervalo, recuo, parada em estado final e 4xx, limites de 3/10
  min), 402 ⇒ texto do e-mail, e a **tabela de saídas por erro × modo** (T15): `PAGAMENTO_INDISPONIVEL` ⇒ local;
  `503`/`429` no obrigatório ⇒ só tentar de novo; no opcional ⇒ tentar ou local; qual rota usar (`no-local`
  depois de qualquer tentativa, `/confirmar` antes; `no-local` com `PAGAMENTO_INEXISTENTE` ⇒ `/confirmar` com os
  dados em memória).
- [x] **G4.** `AgendarPage`: seção "Pagamento"; pagar ⇒ parse da URL ⇒ pendente ⇒ `navigate(replace)` ⇒
  `assign`; saídas por erro pela tabela da G3; `422` volta aos dados; aviso de pagamento em andamento ao montar.
- [x] **G5.** `RetornoPagamentoPage` + rota **dentro de `<TemaTenant>`**: uuid e pendente conferidos; **guiada pela
  `situacao`** (consulta ao abrir; `aguardando_pagamento` ⇒ tentar/trocar com a `oferta`/no local conforme o
  `modo`, com ou sem `?retorno`); polling em `aguardando_pix` e após `retorno=concluido`; Pix com link de
  instruções; confirmada ⇒ token com `replace`; pendente apagado em todo estado final; sem storage; 402. Gates do
  agendar verdes.
- [x] **G6.** `ReservaTokenPage` e `MinhasReservasPage`: "Pago online … (inclui a taxa)"; sem cancelar com `pago`;
  reembolso em andamento/reembolsado.

## painel

- [x] **P1.** `lib/pagamentoOnline.ts` + spec: textos por modo × `podeCobrar` × papel, simulação de R$ 100, E1, E4,
  mensagem de cancelamento com reembolso e toast por resultado; `lib/recebimentos.ts` sem "em breve" (+ spec).
- [x] **P2.** `ConfigPage`: card com `<select>` ("Desligado" sempre habilitado), salvar + modal, só o dono,
  `setQueryData` mesclando só o campo; o efeito do formulário passa a depender de uma chave **sem** o
  `pagamentoOnline` (`reset(config)` puro — **não** `keepDirtyValues`, que zera o `isDirty` no RHF 7.81). Aceite:
  editar o fuso, salvar o modo ⇒ o selo "Alterações não salvas" e o botão Salvar continuam; as linhas de lembrete
  não voltam ao valor do servidor.
- [x] **P3.** `RecebimentosPage`: sem "em breve"; aviso E4 condicional **sem** consultar a config do módulo.
- [x] **P4.** Agenda: selo "Pago" (`primaria-*`); aviso de reembolsos com falha (pendências): lista e "Já devolvi
  pelo Stripe" (com confirmação) para o dono; "peça ao responsável" para os outros.
- [x] **P5.** `ReservaDetalheSheet` e `ConflitosExpedienteSheet`: mensagem de reembolso antes (e, no hold com Pix em
  processamento, o aviso de que o QR não pode ser revogado), toast depois.

## docs de sistema

- [x] **D1.** `roadmap.md`: 18b ▶, itens novos a partir do **#136** (conferir branches abertas — memória): e-mail de
  pagamento devolvido, estado completo do pagamento/contestação (18c), `charge.dispute.created`.
- [x] **D2.** `glossario.md`: **Modo de cobrança**, **Sessão de pagamento**, **Reembolso**.
- [x] **D3.** `context-map.md` §6 e `invariantes.md` §1 (varredura de sistema dos jobs de pagamento e da 0013) e §2
  (exceção da finalização/reembolso por webhook e job; `cobranca.gate.spec.ts`).

## Validação final (Definition of Done)

- [x] `pnpm --filter @aurea/contracts test` e `build` verdes + smoke de runtime; rebuildar contracts/ui antes dos apps
- [x] `pnpm typecheck` e `pnpm lint` sem erros novos em api, painel, agendar e contracts
- [x] `pnpm --filter @aurea/api test` verde, com as suítes da 0003/0009/0017/0020/0023/0024 sem mudança de
  expectativa fora das listadas
- [x] `pnpm --filter @aurea/painel test` / `@aurea/agendar test` e `build` verdes
- [x] Fumaça F1–F5 (Augusto, modo de teste, 2026-09-25) — F1, F2, F3 e F5 rodadas; **F4 não rodada** (sem Pix na
  conta), fica com o **#139**. Resultados em §Fumaça.
- [x] Fluxo manual (Augusto, 2026-10-05, cartão): ligar opcional; pagar com cartão de teste; voltar pelo navegador; trocar de meio;
  pagar no local depois de desistir; cancelar pelo painel e ver o reembolso; tentar cancelar pelo token;
  obrigatório recusa o `/confirmar`; conta suspensa ⇒ "pagar no local"; editar o fuso e salvar o modo sem perder a
  edição.

## Notas de implementação (2026-09-25)

- Implementado na `feat/0029-cobrar-pagamento-na-reserva` (contracts → api → agendar → painel → docs). Desvios de
  forma e as correções achadas pelos testes estão em `plan.md` §Notas de implementação.
- Números: contracts 430 testes; api 1500 (95 arquivos; novos: serviços de pagamento 313, gates de cobrança e do
  escritor, HTTP público e do painel, webhook Connect +14); painel 264; agendar 224; ui 89; admin 35. `pnpm
  typecheck` e `pnpm lint` verdes nos 8 pacotes; builds do painel e do agendar verdes.
- ⚠️ A suíte da api precisa de `R2_PUBLIC_URL` para o `personalizacao.spec` (conhecido, não é regressão).
- Migration `20260925210000_0029_pagamento_na_reserva` (aditiva) **não** foi aplicada no banco de dev: aplicar com
  `migrate deploy` antes do teste funcional (memória de migrations no dev).

**Pendente com o Augusto:**
1. aplicar a migration no dev e reiniciar a api;
2. assinar no endpoint Connect de teste os sete eventos novos (`.env.example`) — ou usar o `stripe listen
   --forward-connect-to`;
3. rodar a fumaça F1–F5 (`pnpm --filter @aurea/api pagamentos:fumaca -- --conta acct_...`) com a conta de teste
   conectada na 0020;
4. o fluxo manual da Definition of Done.

## Fumaça (2026-09-25, conta de teste `acct_1TESTE0000000001`)

- **F1** ✅ sessão de cartão aceita com os parâmetros de produção. Tarifa real: `stripe_fee` 460 +
  `application_fee` 100; o lojista recebeu **10001** (preço + 1, como a tabela previa); sem linha de imposto.
- **F2** ⚠️ Pix recusado (`invalid_request_error` em `payment_method_types`) porque o Pix não está ativo na conta.
- **F3** ✅ `refund_application_fee` devolveu o 1% (`amount_refunded=100`); a tarifa do Stripe **não** voltou
  (reembolso com `fee=0`) — confirma a **P15**.
- **F4** ☐ não rodada (sem Pix) — fica com o **#139**.
- **F5** ✅ reembolso de cartão logo depois do pagamento aprovado mesmo com saldo disponível 0 (modo de teste).

**Fluxo manual** (Augusto, 2026-10-05): pagamento com cartão de teste funcionou.

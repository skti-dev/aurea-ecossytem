# Tarefas — [0013] Ressincronização da assinatura com o Stripe

> **Estado em 2026-09-24:** as três fatias **mergeadas em `staging`** (`merge(0013)`), com
> `pnpm typecheck` e `pnpm lint` limpos no monorepo, **530 testes** verdes em `@aurea/api`
> (eram 446) e 183 em `@aurea/contracts`. Teste funcional validado pelo Augusto.
>
> ⚠️ **Continua aberto, e é ação humana:** cadastrar o endpoint permanente de webhook na
> conta do Stripe. É a **causa raiz** do incidente — nenhum código a conserta, só a
> denuncia (`pnpm --filter @aurea/api ressincronizar diagnostico`). Enquanto ele não
> existir, a dessincronia volta; a diferença é que agora ela se corrige sozinha e aparece
> no log em vez de cortar um pagante em silêncio.

> **Branch:** `feat/0013-ressincronizacao-assinatura-stripe`, a partir de **`staging`**.
> ⚠️ Não existe `sprint-NN` neste repositório (só `main` e `staging`) — o `CLAUDE.md` e o
> `context-map.md` ainda descrevem `sprint-NN`; corrigir os dois é item à parte, não daqui.
>
> **Três fatias, três Definitions of Done.** C e A são mergeáveis sozinhas; B depende de A.
> Ordem recomendada: **C → A → B**.
>
> ⚠️ **2ª redação**, após o `critique.md`. As tarefas que existem *por causa* de um achado
> trazem a marca (**B1**, **A5**, …).

---

# FATIA C — a tela conta a história certa

*Não depende de A nem de B. É bug de UI + um campo de contrato.*

## contracts

- [x] **c-1** `OrigemDoPrazo` (`z.enum(["teste","periodo_pago"])`) em
  `src/core/assinatura.ts`, com docstring dizendo **por que** existe: a regra de graça é a mesma
  nas duas origens (decisão da 0005), a história contada ao lojista não é. E dizendo o que ele
  **não** é: nenhum comportamento depende dele (**B1**).
  — *aceite:* enum exportado e tipado.

- [x] **c-2** `SituacaoAssinatura.origemDoPrazo` devolvido por `graca()` a partir do
  `estadoDentro` que ela **já recebe**. ⚠️ **`encerrada ⇒ null`** (**A2**): `fimDoPeriodo` é
  gravado incondicionalmente pelo webhook, então um checkout abandonado deixa âncora sem nunca
  ter pago — e `suspensa` cai no mesmo ramo. A âncora de `encerrada` é de carve-out, não prazo
  corrente.
  — *aceite:* nenhum `if` novo sobre datas; a origem sai de quem já sabia.

- [x] **c-3** Testes em `src/core/assinatura.spec.ts`. ⚠️ **Inclui atualizar as 6 asserções
  `toEqual` existentes** (`:20, :100, :164, :176, :222, :243`) — o campo novo as quebra
  (`tsc` passa, `vitest` não) (**A3**). Casos novos: graça de teste ⇒ `"teste"`; `ativa` com
  `fimDoPeriodo` vencido ⇒ `"periodo_pago"`; `vencida` pelas duas origens; `encerrada` ⇒ `null`
  nos **três** sabores (cancelada com âncora, suspensa, checkout abandonado); `ativa` em dia e
  `trial` sem prazo ⇒ `null`; e a borda `estado ∈ {em_graca,vencida} ⇒ origemDoPrazo ≠ null`.
  — *aceite:* `pnpm --filter @aurea/contracts test` **verde** (não "tsc verde" — o `tsc` não pega
  essas quebras). ⚪ A borda é regressão por enumeração, não property-based: o pacote não tem
  `fast-check` e introduzi-lo não é escopo desta spec.

- [x] **c-4** `AssinaturaPainel.origemDoPrazo` em `src/core/index.ts`, anulável, com a nota de
  que a tela poderia comparar as datas e **não deve** — isso duplicaria `graca()` no app mais
  longe da fonte (é a emenda da premissa **P7**).
  — *aceite:* `pnpm build` verde; nenhum identificador do Stripe no contrato.

## api (fatia C)

- [x] **c-5** `ObterAssinaturaService` repassa `origemDoPrazo`. ⚠️ **No mesmo passo do
  contrato**, não seis depois: o literal tipado `AssinaturaPainel` (`:47-62`) não compila sem
  ele e a api ficaria vermelha entre as etapas (**A3**).
  — *aceite:* `pnpm --filter @aurea/api typecheck` verde ao fim deste commit.

- [x] **c-6** `assinatura.http.spec.ts:144-158` — acrescentar `origemDoPrazo` à **lista fechada**
  de chaves, **com justificativa no comentário**, como no precedente do `planoPretendido`
  (**B2**). ⚠️ Esse teste é a guarda de exposição mínima: ele quebrou **de propósito**, e a
  tarefa é decidir por escrito, não silenciar.
  — *aceite:* o comentário explica por que o campo atravessa a borda.

- [x] **c-7** Alvos novos em `scripts/assinatura.ts` (**B10**): `em_graca_pago` e `vencida_pago`
  (`status:"ativa"`, `trialEndsAt:null`, `fimDoPeriodo` = `daqui(-1)` /
  `daqui(-(DIAS_GRACA+1))`); e o alvo `encerrada` passa a preencher um `stripeCustomerId`
  fictício — hoje ele produz paywall com `podeGerenciarCobranca:false`, ou seja, **sem saída
  nenhuma** além do WhatsApp.
  ⚠️ Os alvos novos preenchem `stripeCustomerId` também: `(status:"ativa", stripeSubscriptionId:
  null, stripeCustomerId: null)` é justamente o estado que a fatia B trata como suspeito e que,
  sem o passo 0 da a-4, faria a varredura listar a conta inteira do Stripe (**V1.1**). Os alvos
  não devem ser mais uma fábrica dele.
  — *aceite:* `assinatura demo em_graca_pago` produz estado derivado `em_graca` com
  `origemDoPrazo: "periodo_pago"`. **Sem esta tarefa, p-1 e p-2 são inverificáveis.**

## painel (fatia C)

- [x] **p-1** Os quatro textos da tabela do plano (§C.3), com `APARENCIA` mantendo a
  **exaustividade** por estado: `Record<EstadoAssinatura, Aparencia | Record<OrigemDoPrazo,
  Aparencia>>` (**A13**) — um `if`/`switch` compilaria com combinação faltando e explodiria em
  `aparencia.tom`, na única tela alcançável com acesso vencido. Linguagem leiga: nada de
  "graça", "entitlement" ou "período pago" na tela. ⚠️ Os textos dizem **"atualizar o cartão"**,
  não "reativar" — **P9** não foi verificada.
  — *aceite:* `em_graca`+`periodo_pago` não contém a palavra "teste"; `em_graca`+`teste` fica
  idêntico ao de hoje; acrescentar um 6º `EstadoAssinatura` continua **não compilando**.

- [x] **p-2** `mostrarPlanos = assinatura.status !== "ativa"` (**B1**).
  ⚠️ **Não** `origemDoPrazo !== "periodo_pago"`: `encerrada` também é período pago, e para ela o
  checkout **funciona** — há teste afirmando (*"assinatura já cancelada no Stripe não impede um
  novo checkout"* ⇒ 200, `cobranca.http.spec.ts:450-464`). A regra da 1ª redação trocaria um 409
  por um beco sem saída em quem já provou que paga.
  — *aceite:* vitrine **visível** em `encerrada` e em `vencida` sem assinatura viva; **escondida**
  em `em_graca` de período pago (onde o 409 é certo); o botão do portal aparece nos dois casos.

- [x] **p-3** `FaixaAssinatura` — ⚠️ **muda** (**A12**). A conferência da 1ª redação olhou um ramo
  de três: `cobrancaFalhou` tem **precedência sobre a contagem** (`:40-44`), então em `em_graca` +
  `pagamentoPendente` a faixa omite que o acesso cai em N dias enquanto a página diz "mais N
  dias". Passa a dizer as duas coisas. ⚪ E o ramo `dias === null` interpola `null` no texto
  ("termina em null dias") — hoje inalcançável, vira guarda explícita.
  — *aceite:* com `em_graca` + `pagamentoPendente`, faixa e página contam a **mesma** urgência.

## Definition of Done — fatia C

- [x] `pnpm --filter @aurea/contracts test` e `pnpm --filter @aurea/api test` verdes
- [x] `pnpm typecheck` / `pnpm lint` sem novos erros em `contracts`, `api`, `painel`
- [ ] Fluxo manual (Augusto): os **quatro** estados da tabela §C.3, montados por
  `scripts/assinatura.ts` — incluindo os dois alvos novos da c-7

---

# FATIA A — a verdade sob demanda

*Fecha o incidente real. Não é fundação para nada.*

- [x] **a-1** ⚠️ **ANTES da extração** (**B3**): três casos novos em `webhook.http.spec.ts` —
  (i) linha `Subscription` inexistente ⇒ `sem_tenant`; (ii) `stripeSubscriptionId` gravado;
  (iii) `sincronizadoEm === new Date(event.created * 1000)`. Hoje nenhum dos três tem cobertura,
  e sem eles "a suíte continua verde" **não prova nada**.
  — *aceite:* os três passam contra o código atual, **sem tocar na produção**.

- [x] **a-2** Extrair `AplicarAssinaturaStripeService` (`core/billing/services/`): recebe
  `{ tenantId, moduleKey, linha, assinatura, carimbo }` e devolve **`ResultadoAplicacao`** —
  tipo novo, não `DesfechoEvento` (**A18**): aquele está documentado como rastro do **ledger**, e
  uma ressincronização devolvendo `"sem_tenant"` usaria um nome que mente. O serviço de evento
  delega e traduz; `resolverAlvo` e o caminho de fatura **ficam onde estão**. ⚠️ `carimbo` é
  **segundos unix** (mesma unidade de `foraDeOrdem`), e `aplicar` recebe a **linha já lida**,
  para a ressincronização não fazer dois `findUnique`.
  — *aceite:* `webhook.http.spec.ts` (já reforçado pela a-1) **não é editado** e continua verde.
  — invariante: isolamento (escrita só pela PK composta).

- [x] **a-3** `StripeClient.ts`: mover `STATUS_VIVOS` para cá (hoje é `const` **não exportada** em
  `CriarCheckoutSessionService.ts:25` — **B6**), e acrescentar `escolherAssinatura(lista,
  moduleKey)` e o leitor do header `date` da resposta.
  `escolherAssinatura`: (1) descarta `incomplete|incomplete_expired`; (2) ⚠️ **descarta
  `canceled|unpaid`** (**V2.3**); (3) com `metadata.moduleKey` filtra por ele, ⚠️ **sem metadata
  só aceita se houver candidata única — mais de uma, recusa** (**V1.3**); (4) prioridade
  `active|trialing` > `past_due`; (5) empate pelo maior `created`; (6) nenhuma sobrar ⇒ não
  escreve.
  ⚠️ O descarte (2) é **invariante 3 por tabela**: `fimDoPeriodo` é a âncora da carve-out, então
  escolher assinatura morta reabre (ou fecha) as rotas **anônimas** de self-service a partir de um
  `GET` privado. O ramo `list` procura uma assinatura **viva** que o webhook perdeu; morta não é
  o que ele procura.
  — *aceite:* `active` + checkout abandonado ⇒ escolhe a `active`; duas de módulos diferentes ⇒
  escolhe a do módulo pedido; **duas sem metadata ⇒ recusa**; **só uma `canceled` ⇒ não escreve**
  (teste explícito de que a carve-out não se mexe); `CriarCheckoutSessionService` importa a
  constante e seus testes seguem verdes.

- [x] **a-4** `RessincronizarAssinaturaService` (`core/billing/services/`).
  ⚠️ **Passo 0 (invariante 1, não conveniência — V1.1):** `tenant.stripeCustomerId` nulo ⇒ **para
  antes do `list`**. Sem isso, `subscriptions.list({ customer: undefined })` volta **sem filtro
  nenhum** — até 100 assinaturas de *todos os tenants da conta* — e esse estado é produzido pelo
  `seed.ts:83-99`, pelo alvo `ativa` do script e pelos **dois alvos novos da c-7**. Molde:
  `CriarPortalSessionService.ts:29-33`.
  Depois: `retrieve` pelo `stripeSubscriptionId`, ou `list` + `escolherAssinatura` → **confere o
  dono** → `aplicar` → `reconciliadoEm`.
  ⚠️ A conferência de dono usa **não-nulidade explícita** (**V1.2**): `idDoCustomer` e
  `stripeCustomerId` são ambos `string | null`, e `null === null` é `true` — escrita como
  comparação simples, a guarda *aprova* o par desconhecido.
  ⚠️ `P2002` do `@unique` **global** (`schema.prisma:362`) é **recusa explícita e logada**.
  — *aceite:* tenant sem `stripeCustomerId` **não chama o Stripe** (teste com o mock afirmando
  zero chamadas); customer divergente **e** customer nulo recusam **sem escrever**; colisão de
  `@unique` recusa e loga. — invariante: isolamento.

- [x] **a-5** Carimbo (**B4**): `floor(header "date" da resposta / 1000)`, com fallback
  `floor(instante do ENVIO / 1000)`. Docstring com as três armadilhas: resolução de segundos
  (a 0005 defende o empate não-estrito por escrito), corrida **durante a viagem** do `retrieve`
  (cancelamento no portal a 0,2 s vira evento descartado **e blindado contra reentrega**), e
  relógios diferentes (hoje a guarda compara Stripe-contra-Stripe).
  — *aceite:* teste provando que um evento criado no **mesmo segundo** do carimbo ainda aplica.

- [x] **a-6** `pagamentoPendente` na ressincronização (**B5**): `past_due ⇒ true`;
  `unpaid ⇒ false` (o status já vira `cancelada`, não há o que avisar); demais ⇒ `false`
  **somente se** `cobrancaSincronizadaEm` for nulo ou mais velho que `MARGEM_FATURA`. ⚠️ **Nunca
  avança `cobrancaSincronizadaEm`** — senão um `invoice.payment_failed` de proração ainda na fila
  é apagado *e* blindado contra reentrega. A borda da proração **é** desta casa
  (`webhook.http.spec.ts`, "upgrade no portal muda o plano").
  — *aceite:* teste do `payment_failed` atrasado que **ainda** aplica depois de uma
  ressincronização.

- [x] **a-6b** `P2002` no lado do **webhook** (**V1.3**, dano 3). Hoje `daAssinatura` não trata
  a colisão: ela sobe para `webhookRoutes.ts:118-133`, que devolve a reivindicação do ledger e
  **rethrow** ⇒ 500 ⇒ o Stripe reentrega ⇒ 500 **em laço**, e a linha fica permanentemente
  inssincronizável. Vira desfecho nomeado (`"sub_de_outra_linha"`) que **vai para o ledger** e
  responde 200 — reentregar não resolveria.
  — *aceite:* teste HTTP do webhook com `P2002` ⇒ **200**, ledger com o desfecho, sem 500.

- [x] **a-7** `scripts/ressincronizar.ts` — **novo e separado** (**A8**). ⚠️ Usa
  `TenantAtivoService` (**V1.4**): está **fora do HTTP**, onde não há `withTenant`, e
  `TenantAtivoService.ts:11-14` é a decisão já registrada da casa para exatamente isso — sem ele,
  tenant suspenso por fraude segue consumindo chamada ao Stripe e tendo a `Subscription`
  reescrita. `scripts/assinatura.ts`
  se autodeclara *"ferramenta de DESENVOLVIMENTO"*, é **posicional (slug primeiro)** e
  `exigirBancoLocal()` bloqueia banco não-local; enfiar operação de produção ali é reintroduzir o
  `psql` da operação que a 0008 aboliu. Subcomandos: `ressincronizar <slug>`,
  `ressincronizar --todos`, `diagnostico`. **Sem** `exigirBancoLocal` — ele não inventa estado, só
  escreve o que o Stripe disser. ⚠️ O `diagnostico` **distingue** "chave sem permissão de
  `webhook_endpoint:read`" de "nenhum endpoint cadastrado" — confundir os dois torna a DoD
  infalsificável (**A12 do critique**).
  — *aceite:* `ressincronizar demo` corrige a linha do caso real; `diagnostico` mostra
  `fimDoPeriodo` 2026-10-18 e o `max(recebidoEm)` do ledger.

- [x] **a-8** `.env*.example`: **runbook do endpoint permanente** — o que cadastrar, quais
  eventos assinar, e o aviso de que o `whsec_` do `stripe listen` é **outro** (armadilha já
  documentada na 0005). Registrar que a causa raiz é **configuração**: nenhum código a conserta,
  só a denuncia — e que o Stripe **não reentrega retroativamente**, então cadastrar o endpoint
  hoje não conserta o `demo`.
  — *aceite:* quem só ler o `.env.example` consegue cadastrar o endpoint.

- [x] **a-9** `subscriptionWriters.gate.spec.ts` — allowlist nomeada de **quem escreve em
  `Subscription`**, na 3ª forma da casa (varredura de fonte + `semComentarios`), sobre
  `RAIZ_SRC` **e `RAIZ_SCRIPTS`**. Regex
  `\.subscription\.(update|create|upsert|delete|updateMany|deleteMany)` + `$executeRaw`/
  `$queryRaw` sobre `subscriptions`. Lista: `ProcessarEventoStripeService`,
  `AplicarAssinaturaStripeService`, `CriarEstabelecimentoService`, `seed.ts`,
  `scripts/assinatura.ts`, `scripts/ressincronizar.ts`.
  ⚠️ **O vão já existia antes desta spec** (ajustes 3.A/3.B do `invariantes-guard`): a asserção
  do admin roda só sobre `src/core/admin/` (`routes.gate.spec.ts:24`), e o escopo largo
  (`RAIZ_SRC + RAIZ_SCRIPTS`) serve **exclusivamente** ao append-only de `auditoriaAdmin`. O
  comentário de `:34` é a profecia literal: *"um script … nasceria fora de `src/`, onde nenhuma
  asserção olharia"*. A 0013 acrescenta três escritores, dois **fora do HTTP** — então entra
  deixando o sistema com **um gate a mais** do que encontrou.
  — *aceite:* acrescentar um `prisma.subscription.update` num arquivo fora da lista **quebra** a
  suíte, inclusive quando o arquivo está em `scripts/`.

## Definition of Done — fatia A

- [x] `pnpm --filter @aurea/api test` verde, **sem editar** `webhook.http.spec.ts` depois da a-1,
  nem `webhookRoutes.gate.spec.ts`, nem `core/admin/routes.gate.spec.ts`
- [x] `subscriptionWriters.gate.spec.ts` verde, e provado que ele **quebra** com um escritor novo
  fora da lista (inclusive em `scripts/`)
- [x] **Prova contra o caso real:** saída do `diagnostico` mostrando o `demo` com `fimDoPeriodo`
  2026-10-18 e estado derivado `ativa` — **colada no PR**
- [ ] ⚠️ **Nenhum `cus_…` nem `sub_…` no corpo do PR** (ajuste 3.C do `invariantes-guard`). O
  `diagnostico` já não os imprime; a conferência é sobre o que se cola à mão
- [ ] ⚠️ **Pré-condição de merge (ação humana):** endpoint permanente cadastrado na conta do
  Stripe, com a saída do `diagnostico` confirmando. Está **antes** da lista de propósito: item
  humano sem artefato é item infalsificável

---

# FATIA B — a verdade sozinha

*Depende de A. É o #31 de verdade — e é a fatia que precisa se defender sozinha contra
"bastava cadastrar o endpoint" (ver `spec.md` §objeção).*

- [x] **b-1** Migration `Subscription.reconciliadoEm DateTime?`, com o docstring separando
  **"quando perguntamos"** (este, carimbado mesmo quando a pergunta **falha**) de **"carimbo de
  ordem"** (`sincronizadoEm`).
  — *aceite:* migration aplica; linhas existentes ficam `null`.

- [x] **b-2** `src/env.ts` — ⚠️ estava faltando na 1ª redação (**A10**):
  `RECONCILIACAO_INTERVALO_MIN`, `RECONCILIACAO_TETO`, `RECONCILIACAO_COOLDOWN_MIN`,
  `RECONCILIACAO_DIAS_C`, `WEBHOOK_SILENCIO_DIAS` e o kill-switch da oportunista. Ler
  `process.env` direto passaria em silêncio (o schema não é `strict`) e furaria o padrão da casa.
  — *aceite:* todas com default; a api sobe sem nenhuma delas definida.

- [x] **b-3** `rateLimitAssinatura` no `GET /assinatura` (**B7**), na ordem
  **`ensureAuthenticated → withTenant → rateLimitAssinatura`**, com
  `keyGenerator: (req) => req.tenant!.id`.
  ⚠️ **Deliberadamente diferente do precedente** (`routes.ts:65,90` montam o limiter *antes* do
  `ensureAuthenticated`) — **V2.1**: a conta é por **IP** (nenhum limiter da casa define
  `keyGenerator`), `TRUST_PROXY` tem default `"false"` e a api roda atrás de túnel ⇒ um **balde
  global** para todos os lojistas; e esta é a **única tela alcançável com acesso vencido**, então
  um 429 ali refaz o beco que a 0004 matou — desta vez fechando a porta do **pagamento**.
  — *aceite:* teste de que estourar o limite de um tenant **não** afeta outro; teste de que um
  401 (sessão inválida) **não** debita balde nenhum; `assinatura.http.spec.ts` continua provando
  que a rota responde com assinatura **vencida**.

- [x] **b-4** `ReconciliarAssinaturasService`: predicado `suspeita` com os **três** ramos —
  A (`ativa` + período vencido), B (**`trial`** + `stripeCustomerId`; estreitado de `≠ ativa`
  para não arrastar todo o churn e o `suspensa`, que é freio de plataforma) e ⚠️ **C**
  (`ativa` + `reconciliadoEm` velho) — o ramo que enxerga os eventos que **cortam** acesso
  (**B9**). Varredura por **rodízio**, não por predicado:
  `orderBy: { reconciliadoEm: { sort: "asc", nulls: "first" } }` ⚠️ (sintaxe corrigida — **B8**:
  em `@prisma/client@5.22.0` o tipo é `SortOrderInput`, e sem o `nulls` o Postgres põe NULL por
  último, invertendo a ordem pretendida). Teto por rodada, fail-open **por linha**, e log
  `visitadas/corrigidas/suspeitas/erros/silencioDeWebhookDias/intervaloDeVisitaDias`.
  ⚠️ Passa por `TenantAtivoService` (**V1.4**) — está fora do HTTP, e é a decisão registrada em
  `TenantAtivoService.ts:11-14`. ⚠️ E a leitura `findMany` sem `tenantId` é **exceção cross-tenant
  declarada** (a terceira do sistema, depois de `StripeWebhookEvent` e do admin): declarada no
  plano §B.2 e travada pelo gate da a-9.
  — *aceite:* teste do cenário "cancelamento perdido" (banco `ativa`, `fimDoPeriodo` no futuro,
  Stripe `canceled`) sendo corrigido **pelo ramo C** — A e B são falsos nele; teste do teto;
  teste de que um erro numa linha não aborta a rodada; teste de que tenant **suspenso** é pulado.

- [x] **b-5** Fila + worker do repetível: `Queue` própria, **nome sem `:`** (o BullMQ 6 rejeita),
  token de DI + fake de memória (é o que mantém os testes sem Redis), registro **idempotente**, e
  decisão por escrito entre `repeat` e `upsertJobScheduler`. ⚠️ Envolver o registro em
  `try/catch`: `BullMqFilaNotificacoes.enfileirar` **propaga** o erro — o fail-open é do
  **chamador** (**A4**), então sem o `catch` o arranque cai sem Redis.
  — *aceite:* a api sobe **sem** Redis e os testes não o exigem.

- [x] **b-6** Aviso de boot: cobrança configurada **sem** `STRIPE_WEBHOOK_SECRET` **ou com Redis
  inalcançável** — ⚠️ a condição do Redis estava no plano e **sumiu** nas tarefas da 1ª redação
  (**A5**), e é a mitigação nº 1 do risco nº 3. Extrair `avisarConfiguracaoCobranca(deps)` como
  módulo **puro** e chamá-lo de `server.ts` (importar `server.ts` num teste abre porta e Redis).
  ⚠️ **Nenhuma chamada ao Stripe no arranque**, e o silêncio do ledger **não** é medido aqui:
  ele vai para a rodada (b-4), porque um processo que fica dias no ar avaliaria o boot uma vez só
  (**A6**).
  — *aceite:* o aviso aparece nos dois cenários e não aparece no saudável, **em teste unitário**.

- [x] **b-7** `scripts/reconciliar.ts` — mesma varredura fora do processo; escape manual e entrada
  para cron externo onde não houver Redis. ⚠️ Herda o `TenantAtivoService` da b-4 e entra na
  allowlist da a-9 se escrever direto.
  — *aceite:* roda sem subir o servidor e imprime o mesmo resumo da rodada.

- [x] **b-8** Disparada oportunista em `ObterAssinaturaService`: só sob `suspeita`, só fora do
  cooldown, teto de tempo, **fail-open**. ⚠️ **`reconciliadoEm` é carimbado ANTES da chamada**
  (**B7**) — com o carimbo no fim, um 429/timeout volta sem cooldown e o próximo GET tenta de
  novo, martelando o Stripe justamente quando ele já recusa.
  — *aceite:* teste de que erro do Stripe **não** quebra o `GET`; teste de que duas chamadas
  seguidas provocam **uma** ida ao Stripe. — invariante: entitlement + isolamento.

- [x] **b-8b** `EntitlementsService.gate.spec.ts` — gate **comportamental** de que
  `assertAtiva` não vai à rede (**V2.4**): `vi.mock` de `shared/infra/stripe/StripeClient` e
  `globalThis.fetch` que **lançam**, e então `assertAtiva` nos 5 `EstadoAssinatura` sem nenhum
  lançar.
  ⚠️ **Nenhuma das três formas de gate da casa serve aqui**: não há router (as duas formas de
  stack) e uma regex sobre o arquivo (a 3ª forma) perderia qualquer coisa **injetada** —
  `this.reconciliador.execute(...)` passaria verde. A forma comportamental cobre o grafo
  **transitivo**, que é onde a erosão aconteceria.
  — *aceite:* injetar uma chamada ao Stripe em qualquer serviço do grafo de `assertAtiva`
  **quebra** a suíte.

- [x] **b-9** `specs/system/roadmap.md` (**A17**): fechar o **#31**; acrescentar ao **#30** que
  `max(recebidoEm)` do ledger virou **sinal de saúde** e a purga não pode esvaziar a tabela;
  nota no **#29** (o rodízio encolhe a cauda do chargeback); e **dois itens novos** — agir sobre
  assinatura pela área administrativa (a dívida que o script de operação deixa) e avisar a
  SeabraTech quando um pagante está prestes a ser cortado.
  — *aceite:* nenhuma das quatro anotações fica só em prosa nesta spec.

## Definition of Done — fatia B

- [x] `pnpm --filter @aurea/api test` verde
- [x] `pnpm typecheck` / `pnpm lint` sem novos erros
- [x] A api sobe **sem** Redis, com o aviso alto aparecendo
- [x] Uma rodada real de reconciliação no dev, com o log completo colado no PR — incluindo
  `intervaloDeVisitaDias`, que é o número que o critério 7 da spec exige e que a 1ª redação
  deixava implícito
- [x] O cenário "cancelamento perdido" corrigido pelo ramo C, demonstrado
- [x] `EntitlementsService.gate.spec.ts` verde, e provado que ele quebra com uma chamada de rede
  injetada no grafo
- [x] Tenant **suspenso** pulado pela varredura, demonstrado

---

## agendar

Nada. A carve-out e o gate continuam lendo a mesma regra, agora com dado verdadeiro.

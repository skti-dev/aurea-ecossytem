# Plano — [0013] Ressincronização da assinatura com o Stripe

> ⚠️ **2ª redação (2026-09-24)**, depois do `critique.md` (NO-GO). O que mudou de fundo:
> o conserto da vitrine deixou de depender de `origemDoPrazo` (**B1**), o carimbo ganhou uma
> definição que não descarta evento legítimo (**B4**), a trilha da fatura parou de ser
> carimbada (**B5**), o ramo `list` ganhou desempate (**B6**), o predicado ganhou o ramo que
> enxerga os eventos que **cortam** acesso (**B9**), e o trabalho foi **fatiado em A/B/C**.

## Design técnico

### A ideia em uma frase

Hoje o Stripe **empurra** a verdade e nós a recebemos (ou não). Esta feature acrescenta o
outro sentido: nós **puxamos** a verdade quando desconfiamos — e desconfiar tem regra escrita.

### 0. As três fatias, e o que cada uma pode mergear sozinha

| fatia | conteúdo | independente? |
|---|---|---|
| **C — a tela** | `origemDoPrazo` no contrato, cópia por origem, vitrine pelo discriminador certo, alvos de teste manual | **sim**, não depende de A nem de B |
| **A — sob demanda** | extração do caminho de escrita, `RessincronizarAssinaturaService`, script de operação, endpoint no Stripe | **sim** |
| **B — sozinha** | predicado, varredura, worker, disparada oportunista, observabilidade | depende de **A** |

---

## FATIA A — a verdade sob demanda

### A.1 Um caminho de escrita, duas disparadas

`ProcessarEventoStripeService.daAssinatura` hoje faz duas coisas coladas: (a) descobre de qual
tenant o evento fala, a partir do `customer`; (b) aplica um `Stripe.Subscription` na nossa
linha. A ressincronização precisa só de (b), com o alvo vindo de outro lugar.

Extrair (b) para **`AplicarAssinaturaStripeService`** (`core/billing/services/`):

```ts
aplicar({
  tenantId, moduleKey,
  linha,            // ⚠️ a linha JÁ LIDA (com sincronizadoEm) — ver A.6
  assinatura,       // Stripe.Subscription
  carimbo           // segundos unix — MESMA unidade de `event.created` (ver A.3)
}): Promise<ResultadoAplicacao>
```

| disparada | quem resolve o alvo | carimbo |
|---|---|---|
| webhook (0005) | `resolverAlvo(customer, metadata)` — **fica onde está** | `event.created` |
| ressincronização | a **nossa linha** `Subscription` | ver A.3 |

⚠️ **É extração, não segunda implementação** — mesmo argumento que criou `situacaoDaLinha` em
`EntitlementsService` (0008).

⚠️ **`ResultadoAplicacao` é tipo NOVO, não `DesfechoEvento`** (achado A18). `DesfechoEvento`
está documentado como *"vai para o ledger — é o rastro de auditoria"*, e o ledger só existe no
router do webhook. Uma ressincronização devolvendo `"sem_tenant"`/`"fora_de_ordem"` usa nomes
que mentem: não há evento. O serviço de evento traduz `ResultadoAplicacao → DesfechoEvento`.

### A.2 ⚠️ Cobrir `daAssinatura` ANTES de extrair

O dispositivo *"`webhook.http.spec.ts` continua verde sem edição"* é bom, **mas hoje não prova
nada**: três comportamentos de `daAssinatura` não têm teste algum, e sumiriam na extração com a
suíte verde (achado **B3**).

| comportamento | onde | cobertura hoje |
|---|---|---|
| linha `Subscription` inexistente ⇒ `sem_tenant` | `ProcessarEventoStripeService.ts:116-122` | **nenhuma** — não existe `subscription.findUnique.mockResolvedValue(null)` no arquivo |
| `stripeSubscriptionId: assinatura.id` gravado | `:153` | **nenhuma** — e é o campo de que a fatia A depende |
| **valor** de `sincronizadoEm` | `:161` | só o ramo `fora_de_ordem`; o valor nunca é afirmado |

Os três viram casos novos em `webhook.http.spec.ts` **antes** do commit da extração. Só então
"inalterado e verde" significa alguma coisa.

### A.3 O carimbo — três armadilhas, uma definição

`foraDeOrdem(ultimo: Date|null, criadoEm: number)` recebe **segundos unix** e compara
`criadoEm*1000 < ultimo.getTime()`, com empate **não-estrito** defendido por escrito na 0005
porque `event.created` tem resolução de segundos.

As três armadilhas de usar `new Date()` (achado **B4**):

1. **Resolução.** Carimbo com milissegundos (`…437`) contra evento do mesmo segundo (`…000`)
   ⇒ `fora_de_ordem` ⇒ a tolerância de empate da 0005 é anulada para toda a janela.
2. **Corrida durante a própria viagem.** O `retrieve` reflete o estado do servidor em `T_srv`,
   não o que acontece **enquanto a resposta volta**. Cancelamento no portal em `T_srv+0,2 s` ⇒
   evento com `created = T_srv` ⇒ carimbo `T_resp` ⇒ evento descartado, **e a reentrega bate na
   mesma guarda**. Cancelamento perdido para sempre.
3. **Relógios diferentes.** Hoje a guarda compara Stripe-contra-Stripe (`sincronizadoEm` sempre
   nasceu de `event.created`). Pôr o **nosso** relógio de um lado: 2 min adiantado mata 2 min de
   eventos legítimos em silêncio.

**Definição:**

```
carimbo = floor( Date(header "date" da RESPOSTA do Stripe) / 1000 )     // segundos unix
fallback = floor( instante em que a requisição foi ENVIADA / 1000 )      // nosso relógio
```

O header vem em `Stripe.Response<T>.lastResponse.headers`. Ele é a **mesma base de tempo** de
`event.created` (mata a armadilha 3) e é `≤ T_srv` na prática (mata a 2). O `floor` mata a 1.
O fallback usa o instante do **envio**, não o da resposta, porque `T_req ≤ T_srv` — ainda sujeito
a skew, mas errando para o lado seguro na direção que importa (carimbo menor ⇒ nada de legítimo
é descartado; no máximo um evento já refletido é reaplicado, que é inofensivo e idêntico ao
comportamento de empate que a 0005 já aceita).

### A.4 `RessincronizarAssinaturaService` (`core/billing/services/`)

```
0. ⚠️ tenant.stripeCustomerId é null ⇒ PARA ("não há o que ressincronizar")      (V1.1)
1. lê a nossa linha (PK composta) + tenant.stripeCustomerId
2. tem stripeSubscriptionId?
     sim → retrieve(id)
     não → list({ customer, status:"all", limit:100 }) → escolherAssinatura(...)   (A.5)
3. ⚠️ dono = idDoCustomer(assinatura.customer)
      dono === null            ⇒ RECUSA          (não é "igual a null")           (V1.2)
      dono !== tenant.stripe…  ⇒ RECUSA
4. aplicar({ …, linha, carimbo })            (A.1, A.3)
5. pagamentoPendente                          (A.7)
6. reconciliadoEm ← agora
```

⚠️ **O passo 0 é invariante 1, não conveniência** (achado **V1.1** do `invariantes-guard`).
`Tenant.stripeCustomerId` é `String?`, e o estado `(status: "ativa", stripeSubscriptionId: null,
stripeCustomerId: null)` é **produzido pelas ferramentas da casa** — `prisma/seed.ts:83-99`, o
alvo `ativa` de `scripts/assinatura.ts`, e os dois alvos novos da c-7. Sem o passo 0, o ramo
`list` roda com `customer: undefined` e **`subscriptions.list` não filtra nada**: volta até 100
assinaturas de *todos os tenants da conta*. Uma listagem sem escopo é exatamente a consulta que
a invariante 1 proíbe — só que no gateway em vez de no Postgres. A casa já tem a guarda escrita:
`CriarPortalSessionService.ts:29-33`.

⚠️ **E o passo 3 precisa de não-nulidade explícita** (**V1.2**): `idDoCustomer` devolve
`string | null` e `tenant.stripeCustomerId` é `string | null`, então `null === null` é **`true`**
e o TypeScript não reclama. Escrito como comparação simples, a única guarda de isolamento do
caminho novo *aprova* o par (customer desconhecido, tenant sem customer).

O ramo `list` é o que resolve o **"paguei e continuo no paywall"**: nesse caso nunca soubemos o
`sub_…`, porque saber dele dependia do webhook que se perdeu. O único fio é o
`stripeCustomerId`, gravado **antes** da sessão de checkout (ordem deliberada da 0005).

⚠️ O passo 3 não é redundante: o `stripeSubscriptionId` é dado nosso, mas foi escrito a partir de
um objeto externo. **Recusar, nunca "corrigir"** — análogo exato da conferência de
`metadata.tenantId` no webhook.

⚠️ **`stripeSubscriptionId` é `@unique` GLOBAL** (`schema.prisma:362`). Escolha errada no passo 2
⇒ `P2002` no `update`. Tratar como **recusa explícita e logada**, nunca engolir — no caminho
oportunista o fail-open a esconderia (achado B6).

### A.5 `escolherAssinatura` — o desempate que faltava

⚠️ *"a mais recente viva"* estava errado (achado **B6**): `STATUS_VIVOS` inclui `incomplete`, e
`STATUS_STRIPE.incomplete = null` (*"checkout começado e não concluído — nunca houve acesso por
esta via"*). Lojista com uma `active` e um checkout abandonado há 10 min ⇒ escolheríamos a
fantasma, gravaríamos o `sub_…` dela, e **o ramo `retrieve` seguiria a assinatura errada para
sempre** — produzindo o corte que a feature veio evitar.

```
escolherAssinatura(lista, moduleKey):
  1. descarta  incomplete | incomplete_expired
  2. descarta  canceled | unpaid                                          ⚠️ (V2.3)
  3. com metadata.moduleKey  ⇒ filtra por === moduleKey
     sem metadata            ⇒ só é aceita se a lista tiver EXATAMENTE UMA candidata;
                                mais de uma ⇒ RECUSA (não escolhe no escuro)   ⚠️ (V1.3)
  4. prioridade  active|trialing  >  past_due
  5. empate ⇒ maior `created`
  6. nenhuma sobrar ⇒ não escreve (não é erro: é "não há o que ressincronizar")
```

O filtro por módulo existe por causa do 2º módulo: `Tenant.stripeCustomerId` é um por tenant,
então o mesmo customer terá N assinaturas vivas, e a conferência de dono (por *customer*)
passaria em todas. O `metadata.moduleKey` é gravado no checkout desde a 0005.

⚠️ **A cláusula "quando o metadata existir" anulava o propósito do filtro** (achado **V1.3**).
Uma assinatura criada **fora** do nosso checkout — Dashboard, migração, ou anterior à 0005 — não
tem metadata, sobrevive ao filtro e, sendo a mais recente, é escolhida. Gravaríamos o `sub_` do
**outro módulo** na linha de `agendamento`, e o `P2002` não salva porque a população-alvo desta
feature é justamente a das linhas que ainda **não têm** `sub_`. Daí a regra do passo 3: sem
metadata só se não houver ambiguidade. É "recusar, nunca corrigir" aplicado ao desempate.

⚠️ **O passo 2 é o que impede a 0013 de mexer numa superfície ANÔNIMA** (achado **V2.3**).
`canceled`/`unpaid` estavam em "resto" e eram escolhíveis; escolher uma assinatura morta grava
`status: cancelada` + `fimDoPeriodo` antigo, e `fimDoPeriodo` é a **âncora da carve-out**
(`carveOutAtiva`, teto de `DIAS_CARVE_OUT`). Consequência real, nas duas direções: um tenant cuja
carve-out já expirou pode ter as rotas anônimas de self-service **reabertas** por 80 dias; e um
tenant com carve-out valendo pode tê-la **fechada na hora**, derrubando os links que os
clientes-finais já receberam por e-mail — que é o compromisso que
`ensureCarveOutOuEntitlement` existe para honrar. Em ambos os casos: **um `GET` privado mudando
o que uma superfície anônima responde.** O ramo `list` só existe para achar uma assinatura
VIVA que o webhook perdeu; assinatura morta não é o que ele procura.

⚠️ `STATUS_VIVOS` hoje é `const` **não exportada** em `CriarCheckoutSessionService.ts:25`.
**Move para `shared/infra/stripe/StripeClient.ts`**, junto dos outros tradutores de forma do
gateway, e o checkout passa a importá-la — "reusar, não copiar" com o arquivo na lista.

### A.6 `aplicar` recebe a linha já lida

O `RessincronizarAssinaturaService` já lê a linha no passo 1; uma extração literal faria um
segundo `findUnique` só para o `select: { sincronizadoEm: true }` (achado B3). A assinatura de
`aplicar` recebe a linha. No webhook, quem lê continua sendo o serviço de evento.

### A.7 `pagamentoPendente`: pode LIGAR, quase nunca DESLIGAR

Ele vive na trilha `cobrancaSincronizadaEm`, alimentada por `invoice.paid` /
`invoice.payment_failed`. O objetivo era consertar o `invoice.paid` perdido, que deixa a faixa
"não conseguimos fazer a cobrança" acesa num cliente adimplente.

⚠️ Mas a defesa do A.3 (*"o estado lido já reflete o anterior"*) vale para o objeto
`Subscription` e **não** para faturas (achado **B5**): uma `invoice.payment_failed` de proração
nascida há 30 s e ainda na fila seria apagada **e blindada contra reentrega**. E a borda existe
nesta casa — upgrade pelo portal é decisão registrada, com teste (`webhook.http.spec.ts`).

```
past_due                    ⇒ pendente = true
unpaid                      ⇒ pendente = false      (o status já vira `cancelada`; não há o que avisar)
demais                      ⇒ pendente = false  SOMENTE SE
                              cobrancaSincronizadaEm é null ou mais velho que MARGEM_FATURA (1h)
em qualquer caso            ⇒ cobrancaSincronizadaEm NÃO é avançado
```

Não avançar o carimbo é o ponto: um evento de fatura legítimo que chegar depois **ainda aplica**,
e reacende o aviso. A regra erra para "mostrar o aviso", que é barulho — nunca para "esconder
uma cobrança que falhou", que é dinheiro.

⚠️ Sai da defesa a frase *"bordas que não temos"*: a borda da proração **é** desta casa.

### A.8 `P2002` — e por que ele também tem de ser tratado no WEBHOOK

`stripeSubscriptionId` é `@unique` **global** (`schema.prisma:362`). Na ressincronização, uma
colisão vira recusa logada (A.4). ⚠️ Mas o `invariantes-guard` mostrou o lado que faltava
(**V1.3**, dano 3): se a linha errada tiver ficado com um `sub_`, quando o webhook **legítimo**
daquela assinatura chegar, `ProcessarEventoStripeService.daAssinatura` faz `update` com
`stripeSubscriptionId` e bate no `P2002` — erro que **não é tratado ali**. Ele sobe para
`webhookRoutes.ts:118-133`, que devolve a reivindicação do ledger e **rethrow** ⇒ 500 ⇒ o Stripe
reentrega ⇒ 500 de novo, **em laço**, e a linha fica permanentemente inssincronizável.

Portanto o tratamento entra nos **dois** lados: na ressincronização como recusa, e em
`daAssinatura` como desfecho nomeado (`"sub_de_outra_linha"`) que **vai para o ledger** e
responde 200 — porque reentregar não vai resolver, e o ledger é o lugar onde isso precisa
aparecer.

### A.9 Gate: a allowlist de quem escreve em `Subscription`

Descoberta do `invariantes-guard` (**ajustes 3.A/3.B**), e o vão **já existia antes desta spec**:
a asserção *"nenhum serviço de admin escreve em `Subscription`"*
(`admin/routes.gate.spec.ts:149-160`) roda sobre `fontes(RAIZ_ADMIN)` — **só `src/core/admin/`**.
O escopo largo (`RAIZ_SRC` + `RAIZ_SCRIPTS`) é usado exclusivamente para o append-only de
`auditoriaAdmin`. Ou seja: nada no sistema trava quem mais escreve cobrança — e a 0013 acrescenta
**três escritores**, dois deles **fora do HTTP**.

⚠️ O comentário de `admin/routes.gate.spec.ts:34` é a profecia exata: *"um script de 'limpar
auditoria antiga' é uma ideia plausível de operação, e ele nasceria fora de `src/`, onde nenhuma
asserção olharia"*. Troque por "ressincronizar assinatura" e é esta spec.

`subscriptionWriters.gate.spec.ts`, na 3ª forma da casa (varredura de fonte, `semComentarios`,
sobre `RAIZ_SRC` **+ `RAIZ_SCRIPTS`**), regex
`\.subscription\.(update|create|upsert|delete|updateMany|deleteMany)` mais `$executeRaw`/
`$queryRaw` sobre `subscriptions`, com lista fechada:

```
ProcessarEventoStripeService.ts · AplicarAssinaturaStripeService.ts
CriarEstabelecimentoService.ts · seed.ts · scripts/assinatura.ts · scripts/ressincronizar.ts
```

A 0013 entra deixando o sistema com **um gate a mais** do que encontrou.

### A.10 Script de operação — SEPARADO do script de desenvolvimento

`scripts/assinatura.ts` se autodeclara *"Ferramenta de DESENVOLVIMENTO… ⚠️ Não é área
administrativa"*, tem parser **posicional (slug primeiro)** — `assinatura ressincronizar demo`
morre em "Alvo inválido" — e `exigirBancoLocal()` **bloqueia banco não-local** (achados A7/A8).
Enfiar operação de produção ali é reintroduzir o `psql` da operação que a 0008 aboliu.

Portanto: **`scripts/ressincronizar.ts` novo e separado.**

- `ressincronizar <slug>` e `ressincronizar --todos`;
- **sem** `exigirBancoLocal` — e a justificativa é forte: ele não inventa estado, só escreve o
  que o Stripe disser. É idempotente por construção e rodar contra produção é o **objetivo**;
- `diagnostico`: por tenant, `status` · `fimDoPeriodo` · `sincronizadoEm` · `reconciliadoEm`;
  e, global, `max(recebidoEm)` do ledger + `webhookEndpoints.list()`.

⚠️ O `diagnostico` **separa dois desfechos que parecem iguais** (achado A12/risco 4): chave sem
permissão de `webhook_endpoint:read` ⇒ *"não foi possível conferir"*; lista vazia ⇒ *"nenhum
endpoint cadastrado"*. "Vazio" é o sintoma da causa raiz — confundi-lo com "não olhei" tornaria
a DoD infalsificável.

`scripts/assinatura.ts` **não é tocado** nesta fatia (exceto os alvos novos da fatia C).

---

## FATIA B — a verdade sozinha

### B.1 Quando desconfiar — e por que o predicado precisava de um terceiro ramo

```
suspeita(linha, tenant, agora) =
  A) status = ativa   ∧ fimDoPeriodo ≠ null ∧ fimDoPeriodo < agora    → renovação perdida
  B) status = trial   ∧ tenant.stripeCustomerId ≠ null                → pagou e não foi liberado
  C) status = ativa   ∧ (reconciliadoEm = null ∨ reconciliadoEm < agora − DIAS_C)
                                                                       → rodízio pobre
```

⚠️ **O ramo C é a emenda mais importante da fatia B** (achado **B9**). Sem ele, a reconciliação
só enxerga eventos que **devolvem** acesso. Cancelamento no portal cujo `subscription.deleted`
se perdeu deixa o banco `ativa` com `fimDoPeriodo` **no futuro**: A é falso (não venceu), B é
falso (status é `ativa`), e o tenant usa de graça até o período passar. Idem downgrade perdido e
`cancel_at` agendado perdido.

E a assimetria era pior do que parecia: a disparada **oportunista** é a única que não depende de
Redis — então, sem C, o caminho que protege o nosso dinheiro seria justamente o que "não existe"
onde falta Redis, e o que protege o lojista seria o que sempre roda. C dá à oportunista um
rodízio próprio.

⚠️ **B foi estreitado** para `status = trial` (achado A8 do critique): `status ≠ ativa` incluía
`cancelada` (todo o churn, para sempre) e `suspensa` — que é freio de plataforma e o contrato
declara inalcançável pelo gateway. Gastar chamada ao Stripe com eles é custo sem retorno.

### B.2 Duas disparadas

**Oportunista, em `GET /assinatura`.** Só sob `suspeita`, só fora do cooldown, com teto de tempo
e **fail-open**.

⚠️ **O cooldown é carimbado ANTES da chamada** (achado **B7**), não depois do `aplicar`. Com o
carimbo no fim, um erro do Stripe (429, timeout, 503) volta sem carimbar ⇒ sem cooldown ⇒ o
próximo GET tenta de novo — um F5 em laço vira uma chamada ao Stripe por request, exatamente
quando ele já está recusando.

⚠️ **`GET /assinatura` ganha rate-limit — e a ORDEM é parte da garantia.** Hoje ele não tem
nenhum (`routes.ts:46`, contra `:65` e `:90`) e não há rate-limit global. O critério do
`rateLimitCobranca` é declaradamente **custo**, e o GET passou a ter custo.

```
ensureAuthenticated → withTenant → rateLimitAssinatura → handler
                                   keyGenerator: (req) => req.tenant!.id
```

⚠️ **Deliberadamente DIFERENTE do precedente da casa**, e o `invariantes-guard` mostrou por quê
(**V2.1**). Checkout e portal montam o limiter **antes** do `ensureAuthenticated`
(`routes.ts:65,90`); copiar isso aqui somaria três coisas num beco:

1. a conta é **por IP** — nem `rateLimitCobranca` nem `rateLimitWebhook` definem `keyGenerator`,
   então um anônimo que vai levar 401 **já debita o balde**;
2. `TRUST_PROXY` tem default `"false"` (`env.ts:27-29`) e a api roda atrás de túnel Cloudflare —
   com a env não configurada, `req.ip` é o IP do túnel para todo mundo, ou seja, **um balde
   global para todos os lojistas**;
3. `GET /assinatura` é **a única tela alcançável com acesso vencido**, e `routes.ts:18-31` explica
   que recusá-la seria *"mandar o painel para uma rota que também devolve 402"*. Um **429** faz o
   mesmo beco com outro código — e desta vez fechando a porta do pagamento.

Com a ordem acima o balde é por **tenant**, e um lojista em laço só prejudica a si mesmo.

⚠️ **Não encosta em `EntitlementsService.assertAtiva`.** Caminho quente de TODO recurso de
módulo; rede ali troca dessincronia rara por latência constante e, num timeout, por
indisponibilidade do produto.

**Varredura periódica, no worker.** Visita por **rodízio**, não por predicado:

```prisma
orderBy: { reconciliadoEm: { sort: "asc", nulls: "first" } }
take: TETO_POR_RODADA
where: { stripeSubscriptionId: { not: null } }   // ∪ as linhas sob `suspeita`
```

⚠️ Sintaxe corrigida (achado **B8**): em `@prisma/client@5.22.0` o tipo é
`SortOrderInput = { sort, nulls }` — `nulls` é chave **do campo**. Escrito como
`{ reconciliadoEm: "asc", nulls: "first" }` não compila, e sem o `nulls` o Postgres põe NULL por
**último**, invertendo a promessa de que as linhas existentes vêm primeiro.

⚠️ **Fora do HTTP não há `withTenant` — e a casa já decidiu o que fazer** (achado **V1.4**).
`TenantAtivoService.ts:11-14` registra: *"Na superfície HTTP o `withTenant` já aplica este
segundo freio, e antes do entitlement… **Fora do HTTP, porém, não há `withTenant`**: o worker de
notificação roda sobre um job, sem request. Este serviço é o mesmo freio, alcançável de lá."*
A 0013 tem **duas** disparadas fora do HTTP (worker e scripts), e as duas passam por
`TenantAtivoService`. Sem isso, tenant suspenso por fraude continua consumindo chamada ao Stripe
e tendo a `Subscription` reescrita pela plataforma, todo rodízio, para sempre.

⚠️ E a leitura da varredura é **cross-tenant declarada**: ela faz `findMany` sem `tenantId`, e
seria o **terceiro** leitor assim do sistema. Os outros dois são declarados por escrito e travados
por gate (`StripeWebhookEvent`, `schema.prisma:394-399`; a área administrativa,
`admin/routes.gate.spec.ts`). Este fica declarado aqui e travado pelo gate da A.9 — o que a
distingue de uma consulta cross-tenant descoberta depois é ser **deliberada**.

⚠️ **spec e plano estavam em desacordo** (achado A14): a varredura **não** filtra por `suspeita`
— ela visita por rodízio, e o predicado serve à disparada oportunista e ao log. O rodízio é o que
garante a visita sem depender de um predicado perfeito; o `TETO` é o que limita o custo. O número
que o critério 7 exige é derivado: `intervalo_máximo_entre_visitas = elegíveis / (TETO × rodadas
por dia)` — declarado no log de cada rodada, não deixado implícito.

### B.3 Onde a varredura roda

Job repetível do BullMQ sobre o `REDIS_URL` existente, subido no `server.ts` ao lado de
`iniciarWorkerNotificacoes`.

⚠️ **Correção de fato** (achado A4): `BullMqFilaNotificacoes.enfileirar` **propaga** o erro
(`:33-35`) — o fail-open é de cada **chamador** (`ConfirmarReservaService.ts:88-93`). Logo,
registrar o repetível no boot **sem `try/catch` derruba o arranque sem Redis**, que é o oposto
do que queremos. E falta o lado **produtor** inteiro, que a 0006 não dá de graça:

| peça | regra |
|---|---|
| `Queue` própria | nova, não a de notificações |
| nome da fila | ⚠️ **sem `:`** — o BullMQ 6 rejeita (`FilaNotificacoes.ts:3`) |
| token de DI + fake de memória | é o que faz os testes não exigirem Redis (`container.ts:45`) |
| idempotência do registro | o repetível não pode multiplicar a cada restart/réplica |
| `repeat` vs `upsertJobScheduler` | decidir por escrito na implementação (bullmq 6.1) |
| `try/catch` + log | o boot **não cai** sem Redis |

### B.4 Observabilidade — e por que o aviso de boot não bastava

⚠️ O aviso de boot proposto na 1ª redação **não teria pegado o bug que originou a spec** (achado
A6): no `demo` o `STRIPE_WEBHOOK_SECRET` **estava** configurado; faltava o endpoint. E uma
consulta de silêncio do ledger **no arranque** é avaliada uma vez num processo que fica dias no
ar.

Portanto:

- **na rodada** (roda sempre, já loga): `[reconciliacao] visitadas=N corrigidas=M suspeitas=S
  erros=E silencioDeWebhookDias=D intervaloDeVisitaDias=I`. É aqui que mora o critério 9;
- **no boot** fica só o que é barato e estático: cobrança configurada **sem**
  `STRIPE_WEBHOOK_SECRET`, **ou Redis inalcançável** — ⚠️ esta segunda condição estava no plano e
  sumiu nas tarefas da 1ª redação (achado **A5**), e ela é a mitigação nº 1 do risco nº 3;
- **nenhuma chamada ao Stripe no arranque.** `webhookEndpoints.list()` fica no `diagnostico`.

### B.5 Inadimplência não é dessincronia

⚠️ Caso que o plano precisava separar e não separava (achado A16): o Stripe devolve `past_due`,
`traduzirStatusStripe` mapeia para `ativa` (decisão A1) e o Stripe **não avança** o período
enquanto a fatura não é paga. A reconciliação roda, escreve os mesmos valores, liga
`pagamentoPendente`, e **o corte acontece no dia 7 como estava marcado** — e está **certo**: é
inadimplência real. A defesa do lojista aí é a cópia nova e o portal, não a reconciliação.

Consequência operacional: o ramo A do predicado fica verdadeiro para sempre nessa linha. O
cooldown é o que a impede de virar consumidora permanente de chamadas.

---

## FATIA C — a tela conta a história certa

### C.1 Origem do prazo — só para a CÓPIA

`graca()` já sabe a origem: ela recebe `estadoDentro: "em_teste" | "ativa"`. Basta devolvê-la.

```ts
type OrigemDoPrazo = "teste" | "periodo_pago";
interface SituacaoAssinatura {
  estado; liberado; fimDoAcesso;
  origemDoPrazo: OrigemDoPrazo | null;
}
```

| caso | origem |
|---|---|
| `em_teste`, graça de teste, `vencida` de teste | `"teste"` |
| `ativa` com teto estourado, graça/`vencida` de período pago | `"periodo_pago"` |
| `ativa` em dia, `trial` sem `trialEndsAt` | `null` |
| **`encerrada`** | ⚠️ **`null`** — ver abaixo |

⚠️ **`encerrada` devolve `null`, e isso é emenda** (achado **A2**). A 1ª redação dizia
`"periodo_pago"` quando há âncora, mas `fimDoPeriodo` é gravado **incondicionalmente** pelo
webhook, inclusive quando o status não é aplicado (`...(status ? {status} : {})` vs
`fimDoPeriodo: …`): um checkout abandonado (`incomplete`) grava a âncora e depois vira
`incomplete_expired ⇒ cancelada`. Chamar isso de "período pago" é mentir sobre quem nunca pagou.
E `suspensa` — freio de plataforma — cai no mesmo ramo. A âncora de `encerrada` é de
**carve-out**, não prazo corrente; o campo diz *qual prazo gerou o `fimDoAcesso` corrente*, e ali
não há um.

**Invariante do contrato, que vira teste:** `estado ∈ { em_graca, vencida } ⇒ origemDoPrazo ≠ null`.

⚠️ A tela **não** pode inferir de `trialEndsAt !== null` (`consultorio-dentario-2` está `ativa`
com `trialEndsAt` preenchido). Mas — e isto é a emenda da premissa P7 — ela *poderia* comparar
`fimDoAcesso` com `trialEndsAt` e `fimDoPeriodo`, que já recebe. A razão de não deixar é outra e
é melhor: isso duplicaria `graca()` no app mais distante da fonte. Mesma razão que criou
`situacaoDaLinha` na 0008.

### C.2 A vitrine — pelo discriminador certo

⚠️ **Esta é a emenda B1, a mais importante do `critique.md`.** A 1ª redação propunha
`mostrarPlanos = estado !== "ativa" && origemDoPrazo !== "periodo_pago"`, e isso **fecharia a
porta de quem o checkout aceita**:

- o 409 `JA_ASSINADO` não depende da origem do prazo; depende de existir assinatura em
  `STATUS_VIVOS` no customer (`CriarCheckoutSessionService.ts:141`);
- `encerrada` vem de `cancelada`, que vem de `canceled|unpaid|incomplete_expired|paused` —
  **nenhum** em `STATUS_VIVOS`. Há teste afirmando: *"assinatura já cancelada no Stripe não
  impede um novo checkout"* ⇒ **200** (`cobranca.http.spec.ts:450-464`);
- ou seja: o lojista que pagou, cancelou e quer voltar perderia a vitrine numa tela intitulada
  "Assine para continuar", sobrando um portal de assinatura morta — e "o portal reativa
  assinatura encerrada" é **premissa não verificada** (P9).

```ts
// `status` é o nosso espelho do gateway: `ativa` ⟺ Stripe disse active|trialing|past_due,
// que é exatamente o conjunto que faz `reusarCustomer` lançar 409. O `incomplete` de
// STATUS_VIVOS não chega aqui (traduz para `null`, não muda `status`) — e um checkout
// abandonado bloquear a vitrine seria o mesmo beco, ao contrário.
const mostrarPlanos = assinatura.status !== "ativa";
```

⚠️ **Não depende de `origemDoPrazo`.** Com isso a fatia C fica com um campo novo servindo só à
cópia — que é o que ele sabe fazer — e o comportamento passa a depender de um campo que já
existia.

### C.3 Os textos

| estado | origem | título | história |
|---|---|---|---|
| `em_graca` | `teste` | "Seu teste terminou" | (como hoje) |
| `em_graca` | `periodo_pago` | "Sua assinatura não renovou" | não conseguimos confirmar a renovação; está no ar por mais N dias; **atualizar o cartão** no portal |
| `vencida` | `teste` | "Assine para continuar" | (como hoje) |
| `vencida` | `periodo_pago` | "Sua assinatura não foi renovada" | a página saiu do ar; atualizar o cartão no portal **ou** escolher um plano; horários marcados continuam valendo |
| `encerrada` | `null` | (como hoje) | (como hoje) |

⚠️ Os textos dizem **"atualizar o cartão"**, não "reativar" — P9 não foi verificada, e o `vencida`
oferece as **duas** saídas porque a vitrine continua lá (C.2).

⚠️ **Exaustividade** (achado A13): hoje `APARENCIA` é `Record<EstadoAssinatura, Aparencia>`, então
um 6º estado **não compila** até alguém escrever o texto. Um `if`/`switch` por `(estado, origem)`
perderia isso e cairia em `undefined` ⇒ `aparencia.tom` explode — na **única tela alcançável com
acesso vencido**. A casa já pagou essa lição (`admin.ts`, `z.record → z.object` na 0010). Manter
o `Record` como raiz:

```ts
type Aparencias = Record<EstadoAssinatura, Aparencia | Record<OrigemDoPrazo, Aparencia>>;
```

### C.4 `FaixaAssinatura` — a conferência de verdade

⚠️ A 1ª redação afirmou *"conferida, não muda"* olhando **um** ramo de três (achado A12). O
componente tem três, e `cobrancaFalhou` tem **precedência sobre a contagem**
(`FaixaAssinatura.tsx:40-44`): em `em_graca` + `pagamentoPendente` — que é exatamente o cenário
do teto A1 — a faixa mostra só *"Não conseguimos fazer a cobrança no seu cartão"* e **omite que o
acesso cai em N dias**, enquanto a página nova dirá "mais N dias". Duas superfícies, duas
urgências, mesmo estado.

Conserto mínimo: quando há prazo correndo **e** cobrança falhada, a faixa diz as duas coisas.
⚪ E o ramo `dias === null` interpola `null` no texto ("termina em null dias"); hoje é
inalcançável, mas está a um refactor de distância — vira guarda explícita.

### C.5 Cenários montáveis (sem isto, nada acima é validável)

⚠️ `scripts/assinatura.ts` **não consegue** produzir graça/vencimento de período pago: os alvos
`em_graca` e `vencida` são ambos `status:"trial"` + `fimDoPeriodo: null` (`:56-71`). E o painel
não tem teste de componente (só `lib/retry.spec.ts`). Sem alvos novos, os critérios 12–13 são
inverificáveis (achado **B10**).

Alvos novos em `ALVOS`: `em_graca_pago` e `vencida_pago` (`status:"ativa"`, `trialEndsAt:null`,
`fimDoPeriodo` em `daqui(-1)` / `daqui(-(DIAS_GRACA+1))`), e o alvo `encerrada` passa a preencher
um `stripeCustomerId` fictício — hoje ele produz uma tela de paywall com `podeGerenciarCobranca:
false`, ou seja, **sem saída nenhuma** além do WhatsApp.

---

## Mudanças no contrato (@aurea/contracts)

`packages/contracts/src/core/assinatura.ts`

```ts
export const OrigemDoPrazo = z.enum(["teste", "periodo_pago"]);
export type OrigemDoPrazo = z.infer<typeof OrigemDoPrazo>;

export interface SituacaoAssinatura {
  estado: EstadoAssinatura;
  liberado: boolean;
  fimDoAcesso: Date | null;
  /** Qual prazo gerou o `fimDoAcesso` CORRENTE. `null` em `encerrada` (ali a data é âncora
   *  de carve-out) e quando não há prazo. Serve à CÓPIA; nenhum comportamento depende dele. */
  origemDoPrazo: OrigemDoPrazo | null;
}
```

`packages/contracts/src/core/index.ts` — `AssinaturaPainel.origemDoPrazo: OrigemDoPrazo.nullable()`.

⚠️ **Isso quebra dois lugares, de propósito, e as duas quebras são tarefa:**
- `contracts/src/core/assinatura.spec.ts` — **6 asserções** `toEqual({ estado, liberado,
  fimDoAcesso })` (`:20, :100, :164, :176, :222, :243`). `tsc` passa; `vitest` quebra;
- `api/.../assinatura.http.spec.ts:144-158` — a **lista fechada** de chaves da resposta, que é a
  guarda de exposição mínima. Acrescentar `origemDoPrazo` ali é decisão consciente **com
  justificativa no comentário**, como no precedente do `planoPretendido`.

⚠️ E o repasse em `ObterAssinaturaService` entra **junto** com o contrato, não seis passos
depois: o literal tipado `AssinaturaPainel` (`:47-62`) não compila sem ele, e a api ficaria
vermelha do passo 1 ao 6 (achado A3).

⚠️ Nada do Stripe atravessa a borda: nenhum `cus_…`, `sub_…` ou `price_…`.

### Migration (Prisma) — fatia B

```prisma
/// Última vez que PERGUNTAMOS ao Stripe sobre esta assinatura (0013) — mesmo que nada tenha
/// mudado, e mesmo que a pergunta tenha FALHADO (é cooldown, não registro de sucesso).
/// Distinto de `sincronizadoEm`, que é carimbo de ORDEM e só anda quando uma verdade mais
/// nova é aplicada. Serve ao cooldown da disparada oportunista e ao rodízio da varredura.
reconciliadoEm DateTime?
```

## Verificação das invariantes (evidências)

| Invariante | Como é garantida nesta feature | Evidência (arquivo:linha / decisão) |
|-----------|-------------------------------|-------------------------------------|
| **Isolamento por tenant** | Nenhuma disparada aceita identificador do Stripe de fora. **Oportunista:** `GET /assinatura` atrás de `ensureAuthenticated → withTenant`, `tenantId` da sessão (`core/subscriptions/routes.ts:46,49`). **Varredura/script:** parte da linha `Subscription`, já `(tenantId, moduleKey)` — e a leitura `findMany` sem `tenantId` é **exceção declarada** (§B.2), a terceira do sistema. **Escrita:** sempre `update({ where: { tenantId_moduleKey } })` (`ProcessarEventoStripeService.ts:147-148`). **Escopo no GATEWAY, não só no Postgres (V1.1):** `stripeCustomerId` nulo ⇒ para antes do `list`, senão a listagem volta sem filtro nenhum — molde de `CriarPortalSessionService.ts:29-33`. **Conferência de dono com não-nulidade explícita (V1.2)**, análoga a `resolverAlvo` (`:235-240`), recusando em vez de corrigir. **Desempate que não escolhe no escuro (V1.3):** sem `metadata.moduleKey`, só com candidata única. **`P2002` nos dois lados** (A.8). **Freio de plataforma fora do HTTP:** `TenantAtivoService` (`:11-14`). **Gate novo:** allowlist dos escritores de `Subscription` sobre `src/` **+ `scripts/`** (A.9) — vão que existia **antes** desta spec. |
| **Entitlement** | Escreve o entitlement, não o consome. Nenhuma exceção nova: `GET /assinatura` já é a 3ª exceção declarada e precisa responder com acesso VENCIDO (`routes.ts:15-31`, travado por `assinatura.http.spec.ts`). ⚠️ Nenhum caminho concede acesso **nem por valor nem por alvo**: `status` só vira `ativa` via `traduzirStatusStripe`, e o objeto de que ele sai é o da assinatura **deste módulo** (A.5 passo 3 — sem isso, o pagamento de um módulo liberaria outro, **V2.2**). `null` (desconhecido) não mexe no acesso; `suspensa` continua inalcançável pelo gateway. **A rota que explica o bloqueio continua alcançável:** o rate-limit novo é por **tenant** e vem **depois** do `withTenant` (§B.2, **V2.1**) — por IP e antes da sessão, um lojista fecharia a porta de pagamento de outro. **Gate novo, comportamental:** `vi.mock` de `StripeClient` e `fetch` que **lançam**, e `assertAtiva` nos 5 estados sem lançar — cobre o grafo **transitivo**, que uma regex sobre o arquivo não cobriria (**V2.4**). |
| **Superfície pública endurecida** | Zero rota anônima nova; webhook e seus dois gates intocados — `webhookRoutes.gate.spec.ts` lê o **stack do router** (`:38-52`), não arquivos, então a extração não o afeta. ⚠️ **A superfície anônima é tocada indiretamente, e isso foi fechado (V2.3):** `fimDoPeriodo` é a âncora da carve-out, então escolher uma assinatura `canceled`/`unpaid` no ramo `list` reabriria (ou fecharia) as rotas públicas de self-service a partir de um `GET` privado — daí o descarte no passo 2 de `escolherAssinatura`. O resto do endurecimento é de custo/disparada e é tratado como invariante: rate-limit no `GET`, cooldown **carimbado antes da chamada**, teto por rodada, fail-open, `try/catch` no registro do repetível, proibição de tocar `assertAtiva`. O script é CLI — e passa a ser varrido pelo gate da A.9, que hoje só alcança `auditoriaAdmin`. |

## Verificação de premissas

| # | Premissa | Verificação | Resultado |
|---|---|---|---|
| P1 | `retrieve` devolve o período atual nesta versão da API | executado contra a conta em 2026-09-24: `sub.current_period_end` = **`null`**; `items.data[0].current_period_end` = 2026-10-18 | ✅ — e obriga a **reusar `fimDoPeriodoDe`** |
| P2 | Existe `stripeCustomerId` para achar a assinatura sem o `sub_…` | gravado **antes** da sessão de checkout (`CriarCheckoutSessionService.criarCustomer`) | ✅ |
| P3 | `list({customer, status:"all"})` é caminho já usado na casa | `reusarCustomer` faz exatamente isso | ✅ — mas `STATUS_VIVOS` **não é exportado** (`:25`) ⇒ move para `StripeClient.ts` |
| P4 | BullMQ/Redis suportam um job repetível | `bullmq@^6.1.0`; `REDIS_URL` (`env.ts:42`); worker em `server.ts` | ✅ **com ressalva:** o fail-open é do **chamador**, não da fila ⇒ `try/catch` obrigatório |
| P5 | O admin poderia hospedar a ressincronização | a 0008 proíbe **escrita** em `Subscription` e o gate trava; mas o **motivo** ("segundo dono do estado") não se aplica a uma ressincronização | ⚠️ **porta sem desenho, não fechada** ⇒ fora de escopo por custo, com dívida no roadmap |
| P6 | O 409 `JA_ASSINADO` existe | `CriarCheckoutSessionService.ts:135-147` | ✅ **verdadeira** — errada era a conclusão tirada dela (ver P10) |
| P7 | A tela consegue distinguir as duas origens com o contrato atual | ela **receberia** `trialEndsAt`, `fimDoAcesso` e `fimDoPeriodo` e poderia comparar | ❌ **negada por DESENHO, não por impossibilidade**: comparar no componente duplicaria `graca()` no app mais longe da fonte |
| P8 | Existe endpoint de webhook cadastrado na conta | `webhookEndpoints.list()` em 2026-09-24: **vazio** | ❌ — é a causa raiz; conserto é **configuração** |
| P9 | O portal do Stripe **reativa** assinatura encerrada | `CriarPortalSessionService.ts:35-38` cria a sessão sem `configuration`/`flow_data`; nada no repo descreve isso. A única "reativação" afirmada é a do cancelamento **agendado** (`AssinaturaPage.tsx:112-117`), outro cenário | ❌ **não verificada** ⇒ a cópia e a vitrine foram reescritas para **não dependerem dela** (C.2/C.3) |
| P10 | `origemDoPrazo === "periodo_pago"` implica "checkout recusaria" | `encerrada` também é `periodo_pago` pela 1ª redação, e para ela o checkout **funciona** (`cobranca.http.spec.ts:450-464` ⇒ 200) | ❌ **negada** ⇒ o discriminador vira `status !== "ativa"` (C.2) |
| P11 | `orderBy: { campo: "asc", nulls: "first" }` existe no Prisma do repo | `@prisma/client@5.22.0`: `SortOrderInput = { sort, nulls }` — `nulls` é chave **do campo** | ❌ **negada** ⇒ sintaxe corrigida (B.2) |

## Arquivos por app (criar/alterar)

### contracts — fatia C
- `src/core/assinatura.ts` — `OrigemDoPrazo`; `SituacaoAssinatura.origemDoPrazo`; `graca()` e
  `derivarEstadoAssinatura` devolvendo-a; `encerrada ⇒ null`.
- `src/core/assinatura.spec.ts` — **atualizar as 6 asserções existentes** + casos novos.
- `src/core/index.ts` — `AssinaturaPainel.origemDoPrazo`.

### api — fatia C
- `src/core/subscriptions/services/EntitlementsService.ts` — `situacaoDaLinha` repassa (spread
  já faz; conferir tipo). ⚠️ `assertAtiva` **não muda**.
- `src/core/subscriptions/services/ObterAssinaturaService.ts` — repassa `origemDoPrazo`.
- `src/core/subscriptions/assinatura.http.spec.ts` — **lista fechada + justificativa**.
- `scripts/assinatura.ts` — alvos `em_graca_pago`, `vencida_pago`; `encerrada` com
  `stripeCustomerId`.

### api — fatia A
- `src/core/billing/services/AplicarAssinaturaStripeService.ts` — **novo** (+ `ResultadoAplicacao`).
- `src/core/billing/services/ProcessarEventoStripeService.ts` — delega; `resolverAlvo` e o
  caminho de fatura **ficam**; traduz `ResultadoAplicacao → DesfechoEvento`.
- `src/core/billing/services/RessincronizarAssinaturaService.ts` — **novo**.
- `src/shared/infra/stripe/StripeClient.ts` — `STATUS_VIVOS` (movida) + `escolherAssinatura` +
  helper do header `date`.
- `src/core/subscriptions/services/CriarCheckoutSessionService.ts` — importa `STATUS_VIVOS`.
- `scripts/ressincronizar.ts` — **novo** + entrada em `package.json`. ⚠️ Usa `TenantAtivoService`
  (está fora do HTTP).
- `src/core/billing/webhook.http.spec.ts` — **+3 casos, ANTES da extração**.
- `src/core/billing/subscriptionWriters.gate.spec.ts` — **novo** (A.9): allowlist dos escritores
  de `Subscription` sobre `RAIZ_SRC` + `RAIZ_SCRIPTS`.

### api — fatia B
- `prisma/schema.prisma` + migration — `reconciliadoEm`.
- `src/core/subscriptions/services/ReconciliarAssinaturasService.ts` — **novo**. ⚠️ Usa
  `TenantAtivoService` (está fora do HTTP) e a leitura cross-tenant é declarada.
- `src/core/subscriptions/services/EntitlementsService.gate.spec.ts` — **novo** (gate
  comportamental de "`assertAtiva` não vai à rede").
- `src/core/subscriptions/services/reconciliacao/{FilaReconciliacao.ts, BullMq…, Memoria…, worker.ts}` — **novos**.
- `src/core/subscriptions/services/ObterAssinaturaService.ts` — disparada oportunista.
- `src/core/subscriptions/http/rateLimitAssinatura.ts` — **novo** (o `GET` passou a ter custo).
- `src/core/subscriptions/routes.ts` — aplica o rate-limit no `GET /`.
- `src/container.ts` — token da fila de reconciliação.
- **`src/env.ts`** — ⚠️ estava faltando: `RECONCILIACAO_INTERVALO_MIN`, `RECONCILIACAO_TETO`,
  `RECONCILIACAO_COOLDOWN_MIN`, `RECONCILIACAO_DIAS_C`, `WEBHOOK_SILENCIO_DIAS`, kill-switch da
  oportunista.
- `src/server.ts` — sobe o job (em `try/catch`); aviso de boot (segredo **ou Redis**).
- `scripts/reconciliar.ts` — **novo**.
- `.env.example` / `.env.dev.example` / `.env.prod.example` — envs + runbook do endpoint.

### painel — fatia C
- `src/pages/AssinaturaPage.tsx` — `Aparencias` exaustivo; `mostrarPlanos = status !== "ativa"`.
- `src/components/FaixaAssinatura.tsx` — ⚠️ **muda**: prazo + cobrança falhada juntos; guarda do
  `dias === null`.

### agendar
- Nenhum arquivo.

### specs
- `specs/system/roadmap.md` — #31 fechado; requisito novo no #30; nota no #29; dois itens novos
  (admin agir sobre assinatura; avisar a SeabraTech).

## Ordem de execução

**Fatia C** (mergeável sozinha)
1. contracts: `origemDoPrazo` + 6 asserções + casos novos.
2. api: repasse em `ObterAssinaturaService` **no mesmo passo** + lista fechada do
   `assinatura.http.spec.ts` + alvos do script.
3. painel: cópia, vitrine, faixa.

**Fatia A** (mergeável sozinha)
4. api: **+3 casos** em `webhook.http.spec.ts`.
5. api: extração `AplicarAssinaturaStripeService` (suíte verde antes e depois, sem editar o spec
   a partir daqui).
6. api: `StripeClient` (`STATUS_VIVOS`, `escolherAssinatura`, header `date`).
7. api: `RessincronizarAssinaturaService` + `scripts/ressincronizar.ts`.
   ⚠️ **Aqui o `demo` é destravado** e a fatia se prova contra o caso real.
8. api: `subscriptionWriters.gate.spec.ts` (A.9) — fecha a fatia com o sistema tendo **um gate a
   mais** do que ela encontrou.
9. **humano:** cadastrar o endpoint permanente; `diagnostico` confirma.

**Fatia B** (depende de A)
10. migration `reconciliadoEm`; `env.ts`; rate-limit do `GET` (**na ordem do §B.2**).
11. `ReconciliarAssinaturasService` (com `TenantAtivoService`) + fila/worker/scripts + aviso de
    boot.
12. disparada oportunista + gate comportamental de `assertAtiva`.

## Riscos / rollback

| risco | mitigação | rollback |
|---|---|---|
| Latência/abuso na tela pela oportunista | predicado + cooldown **carimbado antes da chamada** + teto de tempo + fail-open + rate-limit no `GET` | env de kill-switch — ⚠️ **exige restart**: `env.ts:112` é `schema.parse` na importação e o deploy é manual (`context-map.md`). ⚠️ E a casa já **removeu** um kill-switch assim (`ASSINATURA_ENFORCEMENT` da 0004) — se a ideia incomodar, o rollback é reverter o commit da fatia B |
| Varredura martelando o Stripe | teto por rodada + rodízio + cooldown + intervalo por env | job não subir é degradação, não quebra |
| Extração mudar o webhook sem ninguém ver | **+3 casos antes** (A.2) e o spec não editado depois | reverter só o commit da extração |
| Redis ausente ⇒ reconciliação inexistente | aviso de boot **inclui Redis inalcançável** + `scripts/reconciliar.ts` + `try/catch` no registro | — (risco declarado nº 3) |
| `pagamentoPendente` apagar aviso verdadeiro | só **liga** livremente; desliga sob margem; **nunca** avança `cobrancaSincronizadaEm` (A.7) | — |
| Ramo `list` casar a assinatura errada | `escolherAssinatura` (A.5) + `P2002` como recusa logada | limpar o `stripeSubscriptionId` da linha e ressincronizar |
| Migration em produção | campo anulável, sem default, sem backfill | ⚠️ o Prisma **não tem down migration** e o repo só expõe `migrate:dev` (sem `migrate deploy`): reverter é `ALTER TABLE "subscriptions" DROP COLUMN "reconciliadoEm"` + `prisma migrate resolve --rolled-back`. **Reaplicar zera o cooldown** ⇒ toda linha vira prioridade no rodízio (limitado pelo teto) |

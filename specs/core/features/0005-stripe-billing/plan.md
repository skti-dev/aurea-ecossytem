# Plano — [0005] Stripe Billing

## Princípio que organiza o plano

A 0004 já decidiu **quem manda no acesso**: `derivarEstadoAssinatura`, função pura em
`@aurea/contracts`, consumida por api e painel. O Stripe entra como **escritor de `status`**,
não como decisor de acesso. Toda vez que este plano tiver que escolher entre "ensinar a regra
ao Stripe" e "traduzir o Stripe para a regra", escolhe traduzir.

Consequência prática: nenhuma linha deste plano lê status do Stripe em tempo de request. O
gate continua consultando a `Subscription` do nosso banco, como hoje.

---

## 1. Contrato primeiro (@aurea/contracts)

### 1.1 `derivarEstadoAssinatura` ganha âncora para `encerrada` (retrocompatível)

Único ajuste na regra pura, e ele **paga uma dívida nomeada pela 0004**
(`assinatura.ts:127-129`): hoje `cancelada` devolve `fimDoAcesso: null`, e `carveOutAtiva`
com âncora `null` devolve `false` — então quem pagou e cancelou perde os lembretes das
reservas já marcadas **na hora**, enquanto quem só usou o trial mantém 90 dias.

```ts
export interface EntradaSituacaoAssinatura {
  status: SubscriptionStatus;
  trialEndsAt: Date | null;
  /** Fim do período já pago (vem do Stripe, 0005). Opcional: chamadas da 0004 seguem válidas. */
  fimDoPeriodo?: Date | null;
  agora: Date;
}
```

Tabela final. As 6 linhas da 0004 continuam com **`liberado` idêntico**; o que muda é a âncora
de `encerrada` e o desdobramento de `ativa` em três casos (ajuste **A1** do `critique.md`):

| `status` | prazo | condição | estado | liberado | `fimDoAcesso` |
|---|---|---|---|---|---|
| `ativa` | `fimDoPeriodo` `null` ou futuro | — | `ativa` | ✅ | `null` |
| `ativa` | `fimDoPeriodo` passado | `agora ≤ fim+7d` | `em_graca` | ✅ | `fimDoPeriodo + 7d` |
| `ativa` | `fimDoPeriodo` passado | `agora > fim+7d` | `vencida` | ❌ | `fimDoPeriodo + 7d` |
| `suspensa`/`cancelada` | — | — | `encerrada` | ❌ | **`fimDoPeriodo ?? null`** |
| `trial` | `trialEndsAt` `null` | — | `em_teste` | ✅ (fail-open deliberado) | `null` |
| `trial` | data | `agora ≤ fim` | `em_teste` | ✅ | `fim + 7d` |
| `trial` | data | `fim < agora ≤ fim+7d` | `em_graca` | ✅ | `fim + 7d` |
| `trial` | data | `agora > fim+7d` | `vencida` | ❌ | `fim + 7d` |

**Por que `ativa` deixou de ser incondicional (A1).** Sem essas duas linhas, um Stripe em
`past_due` que nunca termina (é opção de configuração de dashboard, fora do repositório) manteria
`status = "ativa"` para sempre — acesso grátis por prazo indeterminado, exatamente o bug §1 da
0004 reencarnado. A correção **não inventa regra**: é a **mesma graça de `DIAS_GRACA`** da 0004
aplicada ao período pago em vez do período de teste. Nenhum estado novo, nenhum conceito novo,
nenhuma retentativa nossa. Auto-cicatrizante: toda renovação bem-sucedida empurra `fimDoPeriodo`
para frente (`customer.subscription.updated`), então o caminho saudável nunca encosta na regra —
ela só morde quando **para de chegar evento**, que é precisamente o caso a fechar.

Sem `fimDoPeriodo` (trial que nunca pagou e foi cancelado), `encerrada` continua com âncora
`null` e a carve-out continua não valendo: o comportamento de hoje, preservado.

### 1.2 `AssinaturaPainel` — 4 campos aditivos

```ts
export const AssinaturaPainel = z.object({
  moduleKey: ModuleKey,
  status: SubscriptionStatus,
  estado: EstadoAssinatura,
  trialEndsAt: z.string().datetime().nullable(),
  fimDoAcesso: z.string().datetime().nullable(),
  // --- 0005 ---
  /** Cobrança falhou e o Stripe está retentando. AVISO, não corte: não entra em `liberado`. */
  pagamentoPendente: z.boolean(),
  /** Cancelou mas o período pago ainda corre — o acesso cai no fim dele, não agora. */
  cancelaNoFimDoPeriodo: z.boolean(),
  /** ISO-8601. Fim do período pago = próxima cobrança (ou data do corte, se vai cancelar). */
  fimDoPeriodo: z.string().datetime().nullable(),
  /** Já existe customer no Stripe ⇒ dá para abrir o portal (trocar cartão / cancelar). */
  podeGerenciarCobranca: z.boolean()
});
```

Exposição mínima mantida: nenhum `cus_…`/`sub_…` atravessa a borda. O painel não precisa do
identificador do Stripe para nada — ele pede a URL à API, que a monta com o identificador que
já tem. Um id do Stripe no front seria dado interno vazando sem ganho.

### 1.3 `SessaoCobranca`

```ts
/** Resposta de checkout e portal: só a URL hospedada do Stripe para onde redirecionar. */
export const SessaoCobranca = z.object({ url: z.string().url() });
```

### 1.4 Mapa de status (constante compartilhada, testável)

Vive em `core/assinatura.ts` porque é **tradução de vocabulário**, não regra de acesso, e
porque um teste do mapa vale mais do que um `switch` escondido no serviço:

```ts
/** Status do Stripe → nosso `SubscriptionStatus`. `null` = não mexer no acesso. */
export const STATUS_STRIPE: Record<string, SubscriptionStatus | null> = {
  active: "ativa",
  trialing: "ativa",   // não usamos trial do Stripe; se aparecer, é assinatura em curso
  past_due: "ativa",   // ⚠️ dunning do Stripe: acesso MANTIDO enquanto ele retenta
  incomplete: null,    // checkout não concluído — nunca teve acesso por aqui
  incomplete_expired: "cancelada",
  unpaid: "cancelada",
  canceled: "cancelada",
  paused: "cancelada"
};
```

`past_due → ativa` é a decisão que merece defesa: quem tem calendário de retentativa é o
Stripe. Implementar o nosso seria a máquina de estados paralela que a 0004 recusou. O lojista
fica sabendo pelo `pagamentoPendente`; quando o Stripe desiste, ele mesmo manda
`unpaid`/`canceled` e o corte acontece pela regra normal.

⚠️ **Confiar no Stripe para retentar não é confiar nele para terminar** (ajuste A1). "Deixar a
assinatura como está" é uma das opções de configuração da conta para quando as tentativas
acabam — e nela **nenhum evento novo chega**. Por isso o teto do § 1.1 existe: `past_due`
mantém o acesso enquanto o `fimDoPeriodo` corre, e não um dia a mais. Config do dashboard e
teto no código são defesas independentes; só o teto não depende de alguém lembrar.

Status desconhecido (Stripe introduziu um novo) ⇒ `undefined` ⇒ tratado como `null` ⇒ **não
mexe no acesso** e registra. Fail-safe na direção do lojista, coerente com o fail-open do
`trialEndsAt` nulo.

---

## 2. Modelo de dados (api / Prisma)

```prisma
model Tenant {
  // ...
  /// Customer do Stripe (`cus_…`). Criado no PRIMEIRO checkout e reusado sempre.
  /// @unique: um customer nunca pode apontar para dois tenants (invariante 1).
  stripeCustomerId String? @unique
}

model ModuleCatalog {
  // ...
  /// Price do Stripe (`price_…`). O VALOR mora no dashboard; aqui só o ponteiro.
  stripePriceId String?
}

model Subscription {
  // ...
  stripeSubscriptionId  String?  @unique
  /// Fim do período pago. Duplo papel: "próxima cobrança" na UI e ÂNCORA da carve-out.
  fimDoPeriodo          DateTime?
  cancelaNoFimDoPeriodo Boolean  @default(false)
  /// Cobrança falhou e o Stripe retenta. Só aviso — não entra na decisão de acesso.
  pagamentoPendente     Boolean  @default(false)
  /// Carimbo (`event.created`) do último evento de ASSINATURA aplicado — guarda de ordem.
  sincronizadoEm        DateTime?
  /// Idem para o último evento de FATURA. Trilha separada: os dois fluxos são independentes
  /// e um carimbo único faria um bloquear o outro.
  cobrancaSincronizadaEm DateTime?
}

/// Ledger de idempotência dos webhooks do Stripe.
/// ⚠️ ÚNICO modelo do sistema sem `tenantId` obrigatório — é dado de PLATAFORMA, não de
/// tenant. O `tenantId` aqui é auditoria (qual tenant o evento afetou) e NUNCA escopo de
/// consulta. A exceção está registrada na spec § Invariantes 1.
model StripeWebhookEvent {
  id         String   @id          // `evt_…` do Stripe — a PK É a idempotência
  tipo       String
  tenantId   String?
  resultado  String                // aplicado | ignorado | fora_de_ordem | sem_tenant
  recebidoEm DateTime @default(now())

  @@index([tenantId])
  @@map("stripe_webhook_events")
}
```

**Migration:** puramente aditiva (colunas anuláveis + booleanos com default + tabela nova).
Zero backfill, zero risco sobre linha existente — ao contrário da 0004. Nenhum índice novo em
tabela grande.

**Retenção do ledger:** sem job de limpeza nesta spec. São ~5 linhas por assinatura por mês;
purgar isso hoje seria fundação para um problema que não existe. Registrado no roadmap.

---

## 3. Cliente Stripe: fail-closed, como o R2

`shared/infra/stripe/StripeClient.ts` — provider singleton registrado no `container.ts`,
espelhando o padrão do `R2StorageProvider` (env opcional ⇒ a API sobe; só o recurso recusa):

```ts
export function obterStripe(): Stripe {
  if (!env.STRIPE_SECRET_KEY) {
    throw new AppError("Cobrança online não está configurada.", 503, "COBRANCA_INDISPONIVEL");
  }
  return stripeSingleton ??= new Stripe(env.STRIPE_SECRET_KEY, { apiVersion: "<pinada>" });
}
```

`apiVersion` **pinada** no código: sem pino, uma mudança de versão default na conta do Stripe
alteraria o formato dos objetos sem nenhum commit nosso — deploy invisível feito por terceiro.

### Envs (`env.ts` + os três `.env.*.example`)

| Env | Obrigatória | Onde pegar |
|---|---|---|
| `STRIPE_SECRET_KEY` | não (fail-closed) | Dashboard → Developers → API keys → *Secret key* (`sk_test_…` / `sk_live_…`) |
| `STRIPE_WEBHOOK_SECRET` | não (fail-closed) | Dashboard → Developers → Webhooks → o endpoint → *Signing secret* (`whsec_…`). ⚠️ O `stripe listen` da CLI emite **outro** `whsec_` — são secrets diferentes |
| `STRIPE_PRICE_ID` | não (rede do catálogo) | Dashboard → Product catalog → o produto → o preço (`price_…`) |
| `APP_PAINEL_URL` | tem default | base do painel para `success_url`/`cancel_url`/retorno do portal |

**Nenhuma chave é criada, lida ou manipulada por nós** — o Augusto cola. O `.env.example`
documenta cada uma com o caminho exato no dashboard e o alerta do `whsec_` duplo.

**Por que `STRIPE_PRICE_ID` existe se o Price mora no catálogo:** o catálogo manda
(`ModuleCatalog.stripePriceId`), e a env é a rede para o v1 de um módulo só — sem ela, subir
o ambiente exigiria um `UPDATE` no catálogo antes do primeiro checkout. Precedência explícita
e testada: `catálogo ?? env`, nunca o contrário; quando existir o segundo módulo, a env some
sozinha por irrelevância.

---

## 4. Checkout (rota privada)

`POST /assinatura/checkout` em `core/subscriptions/routes.ts`.

**Middlewares:** `rateLimitCobranca → ensureAuthenticated → withTenant`.
**Sem `ensureEntitlement`** — 3ª exceção deliberada, justificada na spec (é a rota que
*resolve* o bloqueio; trancá-la atrás do bloqueio é o beco sem saída que a 0004 evitou).

`CriarCheckoutSessionService.execute({ tenantId, moduleKey, emailUsuario })`:

0. **`moduleKey` vem de constante do servidor**, nunca do corpo do request (ajuste **A3**). No
   v1 é `agendamento`. Validar só pelo enum não bastaria no dia em que houver o 2º módulo:
   um tenant poderia pedir checkout de um e gravar assinatura em outro.
1. Lê a situação (`EntitlementsService.situacao`). `estado === "ativa"` ⇒ 409 `JA_ASSINADO`
   (o painel já não mostra o botão; a rota não confia no front).
1b. **Se já há `stripeCustomerId`, conferir no Stripe se o customer tem assinatura viva**
   (`active`/`trialing`/`past_due`/`incomplete`) ⇒ 409 `JA_ASSINADO`, apontando para o portal
   (ajuste **A2**). Sem isso, dois cliques em duas abas antes de qualquer sessão completar
   produzem **duas assinaturas do Stripe para o mesmo customer** — o cliente é debitado duas
   vezes e nós guardamos só a última. Não é falha de invariante; é pior, é dinheiro do cliente.
2. Resolve o Price: `moduleCatalog.stripePriceId ?? env.STRIPE_PRICE_ID`. Faltando ⇒ 503
   `COBRANCA_INDISPONIVEL`.
3. Resolve o Customer: se `tenant.stripeCustomerId` existe, reusa. Senão
   `stripe.customers.create({ email, name, metadata: { tenantId, tenantSlug } })` e **grava no
   `Tenant` antes de criar a sessão**. A ordem importa: se gravássemos depois, uma falha entre
   as duas chamadas deixaria um customer órfão e o próximo checkout criaria outro — dois
   customers, um tenant, cobrança duplicada possível.
4. `stripe.checkout.sessions.create({ mode: "subscription", customer, line_items: [{ price, quantity: 1 }], client_reference_id: tenantId, subscription_data: { metadata: { tenantId, moduleKey } }, success_url: "<painel>/assinatura?checkout=sucesso", cancel_url: "<painel>/assinatura?checkout=cancelado", locale: "pt-BR" })`.
5. Devolve `{ url }`.

`metadata.tenantId` viaja para **conferência cruzada** no webhook, nunca como fonte do tenant
(§ 6.3).

**Rate-limit em rota privada** (`rateLimitCobranca`, 10/h por IP): não é a invariante 3 — é
que cada chamada cria objeto na nossa conta do Stripe. Uma sessão autenticada em laço geraria
customers e sessions à vontade; o limite existe para o custo, não para o anonimato.

---

## 5. Portal (rota privada)

`POST /assinatura/portal`, mesma cadeia e mesma exceção do checkout.

`CriarPortalSessionService`: sem `tenant.stripeCustomerId` ⇒ 409 `SEM_COBRANCA` (nunca passou
pelo checkout — não há o que gerenciar). Com ele,
`stripe.billingPortal.sessions.create({ customer, return_url: "<painel>/assinatura" })`.

Trocar cartão, ver faturas e cancelar acontecem **dentro do Stripe**. É a razão de o portal
existir: nenhum dado de cartão passa por nós, e não construímos telas de cobrança.

---

## 6. Webhook (rota pública anônima) — o ponto sensível

### 6.1 Montagem e corpo cru

A verificação de assinatura é sobre os **bytes exatos** do corpo. `app.ts` aplica
`express.json()` globalmente, o que destruiria a verificação. Então:

**Posição exata** (ajuste **A4**): **depois** de `helmet()` (`app.ts:21`) e `cors()`
(`app.ts:25`), **antes** de `express.json()` (`app.ts:26`). "Antes do json" sozinho seria
ambíguo o bastante para alguém montar antes do helmet — e a única rota pública nova nasceria
sem os cabeçalhos de segurança que o resto da API tem.

```ts
// app.ts
app.use(helmet());
app.use(cors({ ... }));
// Webhook do Stripe (0005): a verificação de assinatura é sobre os BYTES EXATOS do corpo, então
// esta rota precisa do corpo cru — por isso monta antes do express.json(). Depois de helmet/cors
// de propósito: é superfície pública e não abre mão do endurecimento do resto da API.
app.use("/webhooks/stripe", express.raw({ type: "application/json", limit: "1mb" }), stripeWebhookRoutes);
app.use(express.json());
```

Montar o `express.raw` **dentro** do router não funcionaria: o `express.json` já teria
marcado `req._body`, e o `raw` sairia sem fazer nada, entregando um objeto onde o código
espera `Buffer`. É a pegadinha clássica e vai comentada no código.

### 6.2 Endurecimento (invariante 3)

| Camada | O quê |
|---|---|
| Rate-limit | `rateLimitWebhook`: 100/min por IP — cabe a rajada legítima do Stripe, corta amplificação |
| Teto de corpo | `limit: "1mb"` no `express.raw` |
| Autenticação | `stripe.webhooks.constructEvent(raw, header, WEBHOOK_SECRET)` — HMAC + tolerância de timestamp (replay de corpo antigo recusado). Falhou ⇒ **400, sem tocar no banco** |
| Uniformidade do 400 | **A5**: header ausente, corpo não-`Buffer` (Content-Type errado ⇒ o `raw` não age) e assinatura inválida colapsam no **mesmo** `AppError(400, "ASSINATURA_INVALIDA")`. Sem isso, o não-`Buffer` estoura no ramo genérico do `errorHandler.ts:26`, vira **500 com stack no log** e passa a distinguir "malformado" de "mal-assinado" para um anônimo |
| Sem secret configurado | 503 `COBRANCA_INDISPONIVEL` — **nunca** aceitar sem verificar. Fail-closed |
| Resposta | sempre `{ recebido: true }`. Não distingue customer desconhecido de processado, não devolve estado, não confirma existência de tenant |
| Persistência | só `id`/`tipo`/`tenantId`/`resultado`. O **payload não é guardado** |

### 6.3 Resolução do tenant (invariante 1)

```
customerId (do evento, já autenticado por assinatura)
  → prisma.tenant.findUnique({ where: { stripeCustomerId } })
  → não achou ⇒ registra "sem_tenant", responde 200, FIM
  → achou ⇒ confere metadata.tenantId; divergiu ⇒ registra e RECUSA (não escreve)
```

O tenant sai **do nosso banco**, nunca do corpo do request. O `metadata.tenantId` é só
conferência cruzada. Mesmo num mundo em que a verificação de assinatura falhasse, não haveria
caminho para escrever na assinatura de um tenant arbitrário sem conhecer um `cus_…` real — e
ainda assim só se escreveria no dono daquele customer.

### 6.4 Idempotência e ordem

```ts
try {
  await prisma.stripeWebhookEvent.create({ data: { id: event.id, tipo: event.type, resultado: "recebido" } });
} catch (e) {
  if (ehViolacaoDeUnicidade(e)) return { recebido: true };  // reentrega — já processado
  throw e;
}
```

A unicidade é da **PK**, não de um "consulta e depois escreve": a reentrega do Stripe é
garantida, e duas entregas simultâneas não podem ambas achar que o registro não existe.

**Ordem** — o Stripe não garante. Guarda por carimbo: um evento com `event.created` anterior
ao `sincronizadoEm` (trilha de assinatura) ou `cobrancaSincronizadaEm` (trilha de fatura) é
registrado como `fora_de_ordem` e **ignorado**. Sem isso, um `subscription.updated` atrasado
ressuscitaria um cancelamento — bug de dinheiro, e silencioso.

### 6.5 Eventos tratados

| Evento | Efeito |
|---|---|
| `checkout.session.completed` | `mode=subscription` e paga: **retrieve** da subscription e aplica o mesmo caminho dos eventos de assinatura (um único código de aplicação) |
| `customer.subscription.created` / `.updated` | mapeia status, `fimDoPeriodo`, `cancelaNoFimDoPeriodo` |
| `customer.subscription.deleted` | `cancelada` (mantém `fimDoPeriodo` — é a âncora da carve-out) |
| `invoice.payment_failed` | `pagamentoPendente = true` |
| `invoice.paid` | `pagamentoPendente = false` |
| qualquer outro | registra `ignorado`, responde 200 (200 para o Stripe parar de reentregar algo que não vamos tratar) |

`aplicarAssinaturaStripe` é **uma** função: os quatro eventos de assinatura convergem para
ela. Quatro caminhos de escrita para o mesmo estado seria onde as divergências nascem.

Escrita sempre pela PK composta `(tenantId, moduleKey)`, com `moduleKey` vindo de
`subscription.metadata.moduleKey` validado pelo enum `ModuleKey` (default `agendamento` no
v1 de um módulo só).

---

## 7. Painel

### 7.1 `AssinaturaPage` ganha ação

- **"Assinar"** em `em_teste` | `em_graca` | `vencida` | `encerrada`. `POST /assinatura/checkout`
  → `window.location.assign(url)`. Erro ⇒ mensagem leiga + o canal de atendimento continua
  como saída (é o texto de hoje, que deixa de ser a única opção e passa a ser o plano B).
- **"Gerenciar assinatura"** quando `podeGerenciarCobranca` → `POST /assinatura/portal`.
- **Aviso de `pagamentoPendente`**: "não conseguimos cobrar seu cartão — atualize os dados",
  com o botão do portal ao lado. Linguagem leiga: nada de "dunning", "past due", "invoice".
- **`cancelaNoFimDoPeriodo`**: "sua assinatura foi cancelada e seu acesso vai até <data>".

### 7.2 Retorno do checkout

`?checkout=sucesso` ⇒ o painel **não** afirma que está tudo certo: o webhook pode chegar
segundos depois. Mostra "pagamento recebido, estamos confirmando" e reconsulta a assinatura
por alguns segundos (`refetchInterval` que se desliga sozinho ao virar `ativa` ou ao esgotar
a janela). Passou a janela sem virar: texto honesto pedindo para recarregar em instantes —
nunca um erro, porque o pagamento **foi feito**.

`?checkout=cancelado` ⇒ volta ao estado normal, sem drama e sem toast de erro (desistir do
checkout não é falha).

### 7.3 `FaixaAssinatura`

Ganha um caso: `pagamentoPendente` ⇒ faixa de aviso (tom âmbar, como a graça), levando à tela
de assinatura. É o único aviso que aparece com o acesso **funcionando** — e é exatamente
quando o lojista ainda pode resolver sem perder nada.

---

## 8. Verificação das invariantes (evidências)

| Invariante | Onde poderia quebrar | Como o plano garante | Evidência (teste) |
|---|---|---|---|
| **1 — Isolamento** | webhook anônimo escrevendo em tenant arbitrário | tenant resolvido por `findUnique({ stripeCustomerId })` **no nosso banco**; `metadata.tenantId` só confere; `stripeCustomerId` `@unique` | teste: evento com `metadata.tenantId` divergente **não escreve**; evento com customer desconhecido não cria nada |
| **1 — Isolamento** | checkout/portal alcançando outro tenant | `ensureAuthenticated → withTenant`; `tenantId` de `req.tenant`; escrita pela PK composta | teste HTTP: sem sessão ⇒ 401 |
| **1 — Isolamento** | modelo novo sem `tenantId` | `StripeWebhookEvent` é ledger de plataforma — exceção **registrada** na spec; `tenantId` presente para auditoria e nunca usado como escopo | revisão + comentário no schema |
| **2 — Entitlement** | 3ª exceção virando erosão | checkout/portal fora do gate por razão estrutural (resolvem o bloqueio), documentada no router; **nenhum recurso de módulo** servido | teste: checkout responde com assinatura **vencida** (é o ponto) e 401 sem sessão |
| **2 — Entitlement** | máquina de estados paralela | `liberado` só de `derivarEstadoAssinatura`; `pagamentoPendente` **não** entra na decisão | teste: `pagamentoPendente=true` + `status=ativa` ⇒ `liberado` |
| **2 — Entitlement** | **A1:** `past_due` eterno ⇒ acesso grátis indeterminado (config de dashboard fora do repo) | teto pela graça já existente: `ativa` com `fimDoPeriodo` vencido + 7d ⇒ `vencida`. Limitado **por construção**, não por configuração | teste: `ativa` + `fimDoPeriodo` vencido há 8d ⇒ **não** liberado; vencido há 3d ⇒ liberado (`em_graca`) |
| **1 — Isolamento** | **A3:** `moduleKey` do corpo ⇒ assinar um módulo e gravar em outro | `moduleKey` de constante do servidor no checkout | teste: `moduleKey` enviado no corpo é **ignorado** |
| **2 — Entitlement** | webhook escrevendo `suspensa` e furando o freio de abuso | webhook só escreve `ativa`/`cancelada`; `suspensa` continua sendo operação | teste do mapa `STATUS_STRIPE` (nenhum valor mapeia para `suspensa`) |
| **3 — Superfície** | webhook forjado | `constructEvent` antes de qualquer acesso ao banco; sem secret ⇒ 503 | teste HTTP: sem header ⇒ 400; assinatura inválida ⇒ 400 **e nenhuma escrita** |
| **3 — Superfície** | replay | HMAC com timestamp + idempotência por PK | teste: mesmo `event.id` duas vezes ⇒ efeito uma vez |
| **3 — Superfície** | exposição por diferença de resposta | resposta sempre `{ recebido: true }` | teste: customer desconhecido e evento aplicado devolvem **o mesmo corpo** |
| **3 — Superfície** | rota nova entrando sem endurecimento | teste que percorre o stack real do router do webhook (mesma técnica do ajuste A3 da 0004) | `stripeWebhook.gate.spec.ts` |

## 9. Premissas (e como cada uma é verificada)

| Premissa | Verificação |
|---|---|
| `express.json` global quebra a verificação de assinatura | confirmado no código: `app.ts:26`. O raw monta antes — e há teste que envia corpo cru e obtém 400 por assinatura inválida (prova que o corpo chegou como bytes, não como objeto) |
| `derivarEstadoAssinatura` é a única decisora de `liberado` | confirmado: `EntitlementsService.ts:44-49` e `ExigeAssinatura.tsx:33`. O plano não adiciona decisor |
| A carve-out de `encerrada` está morta hoje | confirmado: `assinatura.ts:104` devolve `fimDoAcesso: null`, e `carveOutAtiva:135` devolve `false` para âncora nula |
| Migration é aditiva e não toca linha existente | colunas anuláveis + defaults + tabela nova; conferido no SQL gerado antes de aplicar |
| A suíte roda com Prisma mockado | confirmado: `assinatura.http.spec.ts:16-24`. Os testes do webhook mockam Prisma e o SDK do Stripe — nenhum teste chama a rede |

## 10. Ordem de execução

1. **contracts** — `fimDoPeriodo` em `derivarEstadoAssinatura`, `STATUS_STRIPE`,
   `AssinaturaPainel` aditivo, `SessaoCobranca`, testes puros. Build.
2. **api / schema** — migration aditiva + `prisma generate` (dev server parado).
3. **api / infra** — dependência `stripe`, envs, `StripeClient` fail-closed, container.
4. **api / leitura** — `EntitlementsService` e `ObterAssinaturaService` passam a carregar os
   campos novos. *Aqui o painel já poderia exibir, mas ainda não há o que exibir.*
5. **api / checkout + portal** — serviços, rotas, rate-limit, testes.
6. **api / webhook** — raw body no `app.ts`, router, `ProcessarEventoStripeService`, ledger,
   testes (assinatura, idempotência, ordem, isolamento, exposição).
7. **painel** — botões, portal, retorno do checkout, aviso de pagamento pendente, faixa.
8. **fecho** — `.env.*.example` documentados, roadmap atualizado, typecheck/lint/build/testes.

A ordem tem uma propriedade: até o passo 6 nada muda o comportamento de quem já usa o sistema.
O único passo que altera estado existente é o webhook, e ele só age sobre tenants que
passaram pelo checkout — que, até alguém clicar, é ninguém.

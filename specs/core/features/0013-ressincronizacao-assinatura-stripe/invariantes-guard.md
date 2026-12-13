# invariantes-guard — [0013] Ressincronização da assinatura com o Stripe

- Data: 2026-09-24 · sobre a **2ª redação** (`plan.md` + `tasks.md`, pós-`critique.md`)
- Método: leitor independente com mandato de **falsificar**, construindo cenários concretos
  (entrada + estado → acesso/escrita indevidos), com `arquivo:linha`
- Resultado: **2 das 3 invariantes furadas** → corrigido → ver §Reveredito

| Invariante | 1ª passada | Após emenda |
|---|---|---|
| 1 — Isolamento por tenant | **NO-GO** | **GO** |
| 2 — Entitlement | **NO-GO** | **GO** |
| 3 — Superfície pública endurecida | GO com ajustes | **GO** |

---

## INVARIANTE 1 — isolamento por tenant · **NO-GO** (1ª passada)

### V1.1 🔴 `list({ customer })` com `customer` nulo enumera a conta INTEIRA do Stripe

**Estado (produzido pelas ferramentas da casa, não hipotético):** `Subscription.status = "ativa"`,
`stripeSubscriptionId = null`, `Tenant.stripeCustomerId = null`.
- `prisma/seed.ts:83-99` cria o `demo` assim;
- `scripts/assinatura.ts` (alvo `ativa`) grava `status:"ativa"` e **não toca** em
  `stripeCustomerId`;
- ⚠️ a tarefa **c-7** desta spec acrescenta `em_graca_pago` e `vencida_pago` — **mais duas
  fábricas do mesmo estado**.

**Caminho:** ramo **C** da `suspeita` (`ativa ∧ reconciliadoEm = null`) ⇒ verdadeiro ⇒ a varredura
visita (o `where` é `stripeSubscriptionId ≠ null` **∪ suspeitas**, e a união é o que deixa entrar
a linha sem `sub_`) ⇒ passo 2 cai no ramo `list({ customer, status:"all", limit:100 })` com
`customer = undefined`. **`subscriptions.list` sem `customer` não filtra nada**: volta até 100
assinaturas de **todos os tenants da conta**. A conferência de customer é o **passo 3** — roda
depois.

**Por que é violação:** uma listagem sem escopo é exatamente a consulta que a invariante 1 proíbe
— só que no gateway em vez de no Postgres. Objetos de cobrança de outros tenants entram no
processo, alimentam `escolherAssinatura`, o log da rodada e o `diagnostico`. Com
`ressincronizar --todos`, uma vez por tenant sem customer, **em produção**.

**A guarda já existe na casa, noutro arquivo:** `CriarPortalSessionService.ts:29-33` —
`if (!tenant?.stripeCustomerId) throw 409 SEM_COBRANCA`.

### V1.2 🟡 O passo 3 não é guarda quando os dois lados são `null`

`idDoCustomer` devolve `string | null` (`StripeClient.ts:104-111`) e `Tenant.stripeCustomerId` é
`String?` (`schema.prisma:46`). `null === null` é **`true`**, e o TypeScript não reclama. A única
guarda de isolamento do caminho novo **aprova** o par (customer desconhecido, tenant sem
customer). É o que transforma V1.1 de leitura indevida em escrita possível.

### V1.3 🔴 `metadata` ausente casa a assinatura do MÓDULO ERRADO — e trava o webhook em laço

O plano filtra por `metadata.moduleKey` *"quando o metadata existir"* — e a cláusula **anula o
propósito do filtro**, que o próprio plano declara ser o 2º módulo.

**Estado:** conta com 2 módulos; tenant `T`, `cus_T`; `sub_A` (agendamento, do nosso checkout ⇒
**tem** metadata — `CriarCheckoutSessionService.ts:104`) e `sub_F` (criada **fora** do nosso
checkout: Dashboard, migração, ou anterior à 0005 ⇒ **sem** metadata), `created` mais recente.
Linha `(T, agendamento)` sem `stripeSubscriptionId` — que é **a população-alvo desta feature**.

**Caminho:** passo 1 descarta só `incomplete*` ⇒ as duas sobrevivem. Passo 2 **não filtra
`sub_F`** (sem metadata). Passo 3: empate (`active`). Passo 4: maior `created` ⇒ **`sub_F`**.
Gravamos `stripeSubscriptionId`, `status`, `fimDoPeriodo` e `planoKey` da assinatura do **outro
módulo** na linha de `agendamento`.

**O `P2002` não salva:** ele só colide se `(T, fidelidade)` já tiver `sub_F` gravado — e a
população-alvo é justamente a que não tem.

**Três danos, o terceiro permanente:**
1. o ramo `retrieve` segue `sub_F` para sempre — o defeito que o achado B6 consertou para o
   `incomplete`, reaberto pela cláusula;
2. entitlement de `agendamento` concedido pelo pagamento de outro módulo (ver V2.2);
3. ⚠️ quando o webhook legítimo de `sub_F` chegar,
   `ProcessarEventoStripeService.ts:147-153` faz `update` com `stripeSubscriptionId: sub_F` e bate
   no `P2002`. **Esse erro não é tratado ali**: sobe para `webhookRoutes.ts:118-133`, que devolve
   a reivindicação do ledger e **rethrow** ⇒ 500 ⇒ o Stripe reentrega ⇒ 500 de novo, **em laço**.
   A linha `(T, fidelidade)` fica permanentemente inssincronizável e o ledger nunca registra.

**⚪ Não consegui furar o cross-TENANT:** `Tenant.stripeCustomerId` é `@unique`
(`schema.prisma:46`) e `list` é escopada por customer, então um `sub_` de outro **tenant** não
aparece na lista de `cus_T`. O furo é **entre módulos do mesmo tenant**.

### V1.4 🟡 Fora do HTTP: exceção não declarada, e o freio de plataforma some

(a) `ReconciliarAssinaturasService` faz `findMany` sem `tenantId` — seria o **terceiro** leitor
cross-tenant do sistema. Os outros dois são **declarados e travados por gate**
(`StripeWebhookEvent`, `schema.prisma:394-399`; admin, `routes.gate.spec.ts:114-131`). A spec
declara a **escrita** pela PK composta e não a leitura. Ajuste de redação.

(b) ⚠️ Mais sério: `TenantAtivoService.ts:11-14` registra a decisão da casa —
*"Fora do HTTP, porém, não há `withTenant`: o worker de notificação roda sobre um job, sem
request. Este serviço é o mesmo freio, alcançável de lá."* A 0013 tem **duas** disparadas fora do
HTTP (worker e scripts) e **nenhuma menção** a ele. Tenant suspenso por fraude continua
consumindo chamada ao Stripe e tendo a `Subscription` reescrita, todo rodízio, para sempre.

### V1.5 ⚪ `ressincronizar.ts` sem `exigirBancoLocal` — a justificativa se sustenta

`exigirBancoLocal` existe porque `assinatura.ts` **fabrica** estado; `ressincronizar.ts` só copia
o que o Stripe disser, e rodar contra produção é o objetivo. **Mas** é a única disparada sem
nenhum freio (sem cooldown, sem teto, sem `TenantAtivoService`) e itera todos os tenants — é o
amplificador de V1.1. Corrigida a V1.1, vira aceitável.

---

## INVARIANTE 2 — entitlement · **NO-GO** (1ª passada)

### V2.1 🔴 A ordem do rate-limit reabre o beco que a 0004 matou

A casa monta o limiter **antes** do `ensureAuthenticated` nas duas rotas que o usam
(`core/subscriptions/routes.ts:65-70` e `:90-95`), e a 0013 **não diz a ordem**. Copiar o
precedente é o caminho de menor resistência e é o errado aqui, por três motivos somados:

1. a conta é **por IP**: nem `rateLimitCobranca.ts:13-23` nem `rateLimitWebhook.ts:16-26` definem
   `keyGenerator` ⇒ default do `express-rate-limit`. Antes do `ensureAuthenticated`, **um anônimo
   que vai levar 401 já debita o balde**;
2. `TRUST_PROXY` tem default `"false"` (`env.ts:27-29`) e a api roda atrás de túnel Cloudflare
   (`package.json:11`). Com a env não configurada, `req.ip` é o IP do túnel para todo mundo ⇒
   **um balde global para todos os lojistas**;
3. `GET /assinatura` é **a única tela alcançável com acesso vencido** — `routes.ts:18-31` explica
   que o 402 manda o painel para lá, e que recusar ali seria *"mandar o painel para uma rota que
   também devolve 402"*. Um **429** produz o mesmo beco com outro código.

**Cenário:** lojista A num F5 (e a tela nova, com a disparada oportunista, convida ao F5) queima
o balde; lojista B, com acesso vencido, abre `/assinatura` e recebe 429 — não vê a vitrine, não vê
o portal, **não consegue pagar**. O rate-limit criado para proteger o custo do Stripe fechou a
porta do pagamento.

⚠️ E isto é **invariante 2, não 3**, pelo critério que a própria casa escreveu
(`rateLimitCobranca.ts:6-9`: *"NÃO é a invariante 3 — são rotas PRIVADAS… o motivo é custo"*): o
que quebra é a **exceção deliberada ao entitlement**.

### V2.2 🔴 O `GET` concede entitlement de um módulo que ninguém pagou

Continuação de V1.3, do lado do consumo. Tenant `T` assina só `fidelidade` (via `sub_F`, sem
metadata). Linha `(T, agendamento)` = `trial` vencido, `stripeCustomerId` preenchido (existe
porque `T` passou pelo checkout do outro módulo) ⇒ ramo **B** da `suspeita` verdadeiro ⇒ o lojista
abre `/assinatura` ⇒ disparada oportunista ⇒ `escolherAssinatura` não filtra `sub_F` ⇒ grava
`status:"ativa"` em **agendamento** ⇒ `assertAtiva` passa a liberar todas as rotas de
`modules/agendamento/routes.ts:83-85`.

O portão não foi furado — foi **alimentado com o dado errado por um `GET` que o próprio lojista
dispara**. A afirmação da spec (*"`status` só vira `ativa` se o Stripe disser"*) é verdadeira
sobre o **valor** e falsa sobre o **alvo**.

### V2.3 🔴 Um `GET` privado abre (ou fecha) a superfície PÚBLICA anônima da carve-out

O plano não examinou a carve-out em lugar nenhum.

`escolherAssinatura` descarta no passo 1 só `incomplete|incomplete_expired`; o passo 3 é
*"`active|trialing` > `past_due` > **resto**"* — **`canceled` e `unpaid` estão em "resto" e são
escolhíveis**.

**Estado:** tenant `T` em `trial` vencido há 100 dias ⇒ `fimDoAcesso ≈ 93 dias atrás` ⇒
`carveOutAtiva` **false** (teto de 90) ⇒ as rotas anônimas de self-service respondem **402**
(`shared/http/middlewares/ensureCarveOutOuEntitlement.ts`; allowlist em
`publicRoutes.gate.spec.ts:32-35`). `T` tem `cus_T` de um checkout que virou `canceled` há 10
dias.

**Caminho:** ramo B ⇒ suspeito ⇒ o lojista abre `/assinatura` ⇒ `list({cus_T, status:"all"})`
devolve a `canceled` ⇒ sobrevive ao passo 1, é escolhida no "resto" ⇒ grava
`status:"cancelada"` e `fimDoPeriodo ≈ 10 dias atrás` ⇒ `derivarEstadoAssinatura` devolve
`encerrada` com `fimDoAcesso = fimDoPeriodo` ⇒ **`carveOutAtiva` vira `true`** ⇒ as duas rotas
**anônimas** voltam a atender, por mais 80 dias.

**E o espelho é pior:** para um tenant com carve-out **valendo**, escrever um `fimDoPeriodo` mais
antigo **fecha** a carve-out na hora, derrubando os links de self-service que os clientes-finais
já receberam por e-mail — o compromisso que aquele middleware existe para honrar.

Em qualquer direção: **um `GET` autenticado muda o que uma superfície anônima responde.**

### V2.4 ✅ O gate *"`assertAtiva` não faz rede"* é construível — mas não na forma que a casa usa

Os três gates existentes têm duas formas: stack real do router (por identidade —
`webhookRoutes.gate.spec.ts:38-52`; ou por nome — `publicRoutes.gate.spec.ts:45-56`) e varredura
de fonte (`admin/routes.gate.spec.ts:83-95`). **Nenhuma serve direto:** não há router, e uma
regex sobre `EntitlementsService.ts` perde qualquer coisa **injetada**
(`this.reconciliador.execute(...)` passaria verde).

Forma que funciona, e é barata — **comportamental**: `vi.mock` de
`shared/infra/stripe/StripeClient` e `globalThis.fetch` que **lançam**, e então `assertAtiva` nos
5 `EstadoAssinatura` sem nenhum lançar. Cobre o grafo **transitivo**, que é o risco real de
erosão.

**⚪ Não consegui furar** *"um lojista com acesso vencido se auto-libera chamando o `GET` em
laço"*: o valor escrito vem de `traduzirStatusStripe` sobre o objeto do Stripe, e o Stripe
devolveria `canceled`/`unpaid` para quem não pagou ⇒ `cancelada`. E o cooldown carimbado **antes**
limita o laço a uma ida por janela. A auto-liberação existe pelas rotas V2.2/V2.3, não pela
repetição.

**⚪ Nenhuma rota de módulo perde `ensureEntitlement`:** `modules/agendamento/routes.ts:83-85`
aplica os três middlewares no router inteiro e `publicRoutes.gate.spec.ts:65-83` trava o lado
público; a 0013 não toca nenhum dos dois.

---

## INVARIANTE 3 — superfície pública endurecida · **GO com ajustes**

### O que se sustenta

- **O webhook não muda, e a extração não afeta o gate.** `webhookRoutes.gate.spec.ts` **não varre
  arquivos**: lê o stack de `stripeWebhookRoutes` (`:38-52`) e afirma quatro coisas — limiter por
  **identidade de referência** (`:59-65`), handler nomeado `webhookStripe` (`:72-78`), limiter
  antes do handler (`:80-86`), nenhum `GET` (`:92-94`). Extrair `AplicarAssinaturaStripeService`
  não toca o router. O dispositivo da a-2 (*"o spec não é editado"*), somado aos 3 casos da a-1,
  é honesto.
- **Nenhuma rota anônima nova**; a posição obrigatória do `express.raw` (`app.ts:45-49`) intocada.
- **O `diagnostico` não expõe nada indevido.** O contrato *"nenhum identificador do Stripe
  atravessa a borda"* é da **resposta HTTP**, travado por `assinatura.http.spec.ts:163-165`
  (`not.toContain("cus_")`/`"sub_"` sobre `res.body`). A CLI já imprime `cus_` desde sempre
  (`scripts/assinatura.ts:128,147`); o `diagnostico` proposto é **mais contido** que isso.

### Ajuste 3.A 🟡 Nenhum gate trava QUEM escreve em `Subscription` fora de `core/admin/`

A asserção *"nenhum serviço de admin escreve em `Subscription`"*
(`admin/routes.gate.spec.ts:149-160`) usa regex sobre **`fontes(RAIZ_ADMIN)`** —
`RAIZ_ADMIN = join(__dirname)` (`:24`), só `src/core/admin/`. O escopo largo
(`RAIZ_SRC` + `RAIZ_SCRIPTS`) é usado **exclusivamente** para o append-only de `auditoriaAdmin`.

Resultado: a 0013 cria **três escritores novos** de `Subscription`, dois deles **fora do HTTP**, e
nenhum nasce com guarda estrutural. A tabela do plano diz *"Gate do admin intocado"* — verdadeiro
e **irrelevante**: o gate nunca olhou para fora do admin.

### Ajuste 3.B 🟡 `scripts/` é varrido, mas só para `auditoriaAdmin`

O comentário de `admin/routes.gate.spec.ts:34` é a profecia exata do problema: *"um script de
'limpar auditoria antiga' é uma ideia plausível de operação, e ele nasceria fora de `src/`, onde
nenhuma asserção olharia"*. Troque por "ressincronizar assinatura" e é a 0013 — dois scripts
novos escrevendo cobrança **em produção**, sem `exigirBancoLocal`.

### Ajuste 3.C ⚪ Identificador de produção nos artefatos da spec

`spec.md` citava o `sub_…` real e o UUID do tenant, versionados e destinados ao PR. ✅ **Corrigido**
na implementação: a spec passou a nomear só o ambiente, e quem mostra identificador é o comando
de diagnóstico, rodado por quem já tem acesso.
Não é a borda que o contrato da 0005 protege, e o `demo` é dev — por isso ajuste, não furo. Mas a
DoD da fatia A pede a saída do `diagnostico` **colada no PR**: vale um item explícito.

---

## Correções aplicadas (2ª passada)

| # | Onde | Correção |
|---|---|---|
| 1 | a-4 / plan §A.4 | `if (!tenant.stripeCustomerId) ⇒ "não há o que ressincronizar"` **antes** do passo 2, no molde de `CriarPortalSessionService.ts:29-33`; passo 3 com **não-nulidade explícita**, nunca `===` entre dois `string \| null` |
| 2 | a-3 / plan §A.5 | metadata **ausente** ⇒ só é aceito se a lista tiver **exatamente uma** candidata; com mais de uma, **recusa** ("recusar, nunca corrigir" aplicado aqui também) |
| 3 | a-3 / plan §A.5 | ramo `list` **descarta `canceled`/`unpaid`** quando a nossa linha não tem `stripeSubscriptionId` — ressincronizar para o passado é o que produz V2.3 |
| 4 | a-2 / plan §A.1 | `P2002` tratado **também no lado do webhook**, senão o 500-em-laço de V1.3(3) fica de pé |
| 5 | b-3 / plan §B.2 | ordem `ensureAuthenticated → withTenant → rateLimitAssinatura`, `keyGenerator` por `req.tenant.id`, com **aceite sobre a ordem** |
| 6 | a-7 / b-4 / b-7 | `TenantAtivoService` nas disparadas fora do HTTP, citando `TenantAtivoService.ts:11-14` |
| 7 | fatia A, tarefa nova | **gate de allowlist dos escritores de `Subscription`** sobre `RAIZ_SRC + RAIZ_SCRIPTS` |
| 8 | b-8 | gate de `assertAtiva` na forma **comportamental** de V2.4 |
| 9 | spec / DoD | leitura cross-tenant da varredura **declarada**; nenhum `cus_`/`sub_` no corpo do PR |

## Reveredito — 2026-09-24

| Invariante | Veredito |
|---|---|
| 1 — Isolamento por tenant | **GO** — V1.1 e V1.2 fechadas pela correção 1; V1.3 pela 2 e pela 4; V1.4 pela 6 e pela 9. O furo cross-tenant nunca existiu (`Tenant.stripeCustomerId @unique`) |
| 2 — Entitlement | **GO** — V2.1 pela 5; V2.2 pela 2; V2.3 pela 3; o gate de V2.4 pela 8 |
| 3 — Superfície pública endurecida | **GO** — webhook e os três gates intactos, e a 0013 passa a **acrescentar** um quarto (correção 7), que cobre um vão que já existia antes dela |

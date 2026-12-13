# Veredito adversarial — [0005] Stripe Billing

> `/invariantes-guard` sobre spec+plan+tasks (plano **não** implementado). Mandato: falsificar.
> Data: 2026-08-18. Foco declarado: o webhook — rota pública anônima que muda estado de cobrança.

## Resumo

| Invariante | Veredito |
|---|---|
| 1 — Isolamento por tenant | **GO com ajuste** (A3, preventivo) |
| 2 — Entitlement | **NO-GO → GO com ajustes** — 1 cenário de violação **construído e confirmado** (A1), corrigido; + A2 |
| 3 — Superfície pública endurecida | **GO com ajustes** (A4, A5) |

O achado que justifica esta rodada é o **A1**: o plano, como estava escrito, reintroduzia
exatamente o bug que a 0004 existiu para matar — acesso gratuito por tempo indeterminado —
por um caminho novo, e pior: dependendo de uma configuração de dashboard que não está no
repositório e que ninguém revisa.

---

## Invariante 1 — Isolamento por tenant: **GO com ajuste**

### Ataque (a) — o webhook escreve na assinatura de um tenant arbitrário ⇒ **FALHOU**

Caminho tentado: forjar um evento com `metadata.tenantId` ou `client_reference_id` apontando
para a vítima. Fecham o caso, em cascata:

1. `constructEvent` recusa qualquer corpo sem HMAC válido — sem `STRIPE_WEBHOOK_SECRET` não
   existe corpo aceito, e a verificação roda **antes** de qualquer acesso ao banco (plan § 6.2).
2. Mesmo com um evento **genuíno**, o tenant sai de
   `tenant.findUnique({ stripeCustomerId })` no **nosso** banco (plan § 6.3). O corpo não é
   fonte de tenant em ponto nenhum.
3. `stripeCustomerId` é `@unique`: um `cus_…` não pode apontar para dois tenants.
4. `metadata.tenantId` divergente ⇒ **recusa e registra**, não "corrige".

Para escrever no tenant B seria preciso possuir um `cus_…` do tenant B **e** a chave de
assinatura. Com a chave, o atacante já teria a conta do Stripe inteira — a invariante não é a
última linha de defesa nesse cenário, nem precisa ser.

Reforço lateral: o contrato **proíbe** `cus_…`/`sub_…` de atravessarem a borda (tarefa c-5).
Isso não é asseio — é o que mantém a chave de resolução do webhook fora do alcance do front.

### Ataque (b) — `moduleKey` vindo do cliente ⇒ **não falsifiquei, mas a porta está entreaberta**

`aplicarAssinaturaStripe` lê `moduleKey` de `subscription.metadata` (plan § 6.5). Esse metadata
é gravado por nós no checkout, então hoje é confiável. Mas o plano **não diz** de onde o
checkout tira o `moduleKey`. No dia em que a rota aceitar `moduleKey` do corpo (natural quando
existir o 2º módulo), um tenant poderá pedir checkout de um módulo e — se a validação for só o
enum — assinar outro, ou gravar assinatura num módulo que não comprou.

> **Ajuste A3 (aplicado):** o `moduleKey` do checkout vem de **lista fechada no servidor**,
> nunca do corpo do request; no v1 é a constante `agendamento`. Critério explícito na tarefa
> api-11 e teste afirmando que `moduleKey` enviado no corpo é **ignorado**.

### Ataque (c) — `StripeWebhookEvent` sem `tenantId` ⇒ **sustenta como exceção declarada**

É o único modelo do sistema fora da regra "todo modelo carrega `tenantId`". Não é vetor: nenhuma
consulta de dado de tenant passa por essa tabela, o `tenantId` é auditoria e a spec § Invariantes 1
registra a exceção. O que a torna aceitável é ser **declarada**, e não descoberta depois.

### Ataque (d) — escrita por `stripeSubscriptionId` em vez da PK composta ⇒ **fechado por construção**

Seria o atalho natural (o evento carrega o `sub_…`) e violaria a letra da invariante. O plano
já exige escrita pela PK composta `(tenantId, moduleKey)` (plan § 6.5, tarefa api-21). Mantido.

---

## Invariante 2 — Entitlement: **cenário de violação CONSTRUÍDO**

### 🔴 Ataque (a) — `past_due → ativa` = acesso grátis indeterminado ⇒ **PROCEDENTE**

Cenário concreto, sem nenhum passo hipotético:

1. Tenant assina. `checkout.session.completed` ⇒ `status = "ativa"`. Paga o 1º mês. Legítimo.
2. No mês seguinte a cobrança falha (cartão cancelado, saldo, o que for).
3. Stripe move a assinatura para `past_due` e roda as retentativas dele (~3 semanas).
4. `STATUS_STRIPE.past_due = "ativa"` ⇒ o nosso `status` **não muda** ⇒
   `derivarEstadoAssinatura` devolve `liberado: true`. Correto **durante** as retentativas.
5. **As retentativas acabam.** O que acontece então é decidido por uma configuração no
   dashboard do Stripe (*Settings → Billing → Subscriptions → quando todas as tentativas
   falharem*). Uma das opções — e ela é escolhível — é **deixar a assinatura como está**.
6. Nesse caso **nenhum evento novo chega**. A assinatura fica `past_due` para sempre, o nosso
   `status` fica `ativa` para sempre, e o tenant usa o produto **de graça, indefinidamente**.

Isto é literalmente o problema §1 da 0004 ("o trial é infinito"), reencarnado: um portão que
existe, mas que uma configuração fora do código mantém aberto. E é **pior** que o original em
dois aspectos: (i) o interruptor não está no repositório, então nenhuma revisão de código o
pega; (ii) o tenant afetado é um que **já demonstrou** que a cobrança dele falha.

A defesa do plano ("quem tem calendário de retentativa é o Stripe") continua **correta e
mantida** — o erro não é confiar no Stripe para *retentar*, é confiar nele para **terminar**.
Bater de frente com isso mapeando `past_due → cancelada` seria cortar o lojista na primeira
falha de cartão e contradiz o critério B10.

> **Ajuste A1 (aplicado) — teto, não relógio.** Mesmo formato do ajuste A1 da 0004: a exceção
> mantém a justificativa e ganha **limite por construção**. `derivarEstadoAssinatura` passa a
> tratar `status = "ativa"` **com `fimDoPeriodo` já vencido** pela regra de graça que já existe:
>
> | `status` | `fimDoPeriodo` | estado | liberado |
> |---|---|---|---|
> | `ativa` | `null` ou futuro | `ativa` | ✅ |
> | `ativa` | passado, dentro de +`DIAS_GRACA` | `em_graca` | ✅ |
> | `ativa` | passado, além de +`DIAS_GRACA` | `vencida` | ❌ |
>
> Não é máquina de estados paralela nem retentativa nossa: é **a mesma regra de graça da 0004**
> aplicada ao período pago em vez do período de teste. Zero conceito novo, zero estado novo.
> É auto-cicatrizante: toda renovação bem-sucedida empurra `fimDoPeriodo` para frente via
> `customer.subscription.updated`, então o caminho saudável **nunca** encosta na regra.
> E é robusto à configuração do dashboard: pare de chegar evento por qualquer motivo, e o
> acesso termina sozinho no fim do período pago + graça.
>
> **Incerteza registrada, e por que não bloqueia:** não confirmei empiricamente se o Stripe
> avança `current_period_end` ao entrar em `past_due` ou só quando a fatura é paga. Se avançar,
> o teto cai um período depois — mais frouxo do que o desenhado, mas **ainda finito e ainda
> por construção**, que é a propriedade que importa. O Augusto confirma o comportamento no
> teste funcional com cartão de falha (`4000 0000 0000 0341`).
>
> **Defesa em profundidade (documentação, não código):** recomendar no `.env.example` que a
> conta seja configurada para **cancelar** a assinatura quando as tentativas acabarem. Config
> + teto no código; nenhum dos dois sozinho é suficiente, e o teto é o que não depende de
> ninguém lembrar.

### Ataque (b) — `pagamentoPendente` virando decisor de acesso pelas beiradas ⇒ **fechado**

Confirmei que o A1 **não** viola a própria regra que o plano estabeleceu: quem decide continua
sendo `derivarEstadoAssinatura`, a partir de `status` + datas. `pagamentoPendente` segue fora
da decisão, e o teste da tarefa api-9 (`ativa` + `pagamentoPendente` ⇒ liberado) continua
válido e vira ainda mais importante — ele trava a separação.

### Ataque (c) — a 3ª exceção (checkout/portal sem `ensureEntitlement`) ⇒ **sustenta**

Mesma estrutura das duas anteriores, e o precedente é forte: o onboarding *cria* o entitlement
(`core/onboarding/routes.ts:14`), `GET /assinatura` o *explica* (`core/subscriptions/routes.ts`),
checkout/portal o *resolvem*. Nenhuma serve recurso de módulo — devolvem uma URL do Stripe.
Trancá-las atrás do portão que só o pagamento abre é o beco sem saída que a 0004 já recusou uma
vez. Não falsifiquei.

O risco aqui é **erosão**, igual ao da 0004: alguém pendurar uma rota nova no mesmo router por
conveniência. Mitigação existente: a tarefa api-14 exige teste afirmando que o checkout responde
**com a assinatura vencida** — se alguém "corrigir a inconsistência" pendurando o gate, quebra.

### 🟡 Ataque (d) — checkout concorrente ⇒ **cobrança dupla possível** (correção, não invariante)

`estado === "ativa"` ⇒ 409 fecha o caso sequencial, mas não o concorrente: duas abas, duas
sessões criadas **antes** de qualquer uma completar, duas assinaturas do Stripe para o mesmo
customer, dois débitos. Nosso `stripeSubscriptionId` guardaria só a última — o cliente pagaria
duas vezes e nós nem saberíamos. Não fura invariante nenhuma; é pior que isso, é dinheiro do
cliente.

> **Ajuste A2 (aplicado):** antes de criar a sessão, se o tenant já tem `stripeCustomerId`,
> consultar as assinaturas do customer no Stripe (`status: "all"`, filtrando as vivas —
> `active`/`trialing`/`past_due`/`incomplete`) e recusar com 409 apontando para o portal.
> Fecha a janela quase inteira e é uma chamada de API. A janela residual (dois cliques dentro
> do mesmo segundo, antes de a 1ª sessão virar assinatura) fica **registrada** — fechá-la de
> vez exigiria trava distribuída para um evento que ainda não aconteceu nenhuma vez.

### Ataque (e) — chargeback / disputa mantém acesso ⇒ **procedente, fora de escopo**

`charge.dispute.created` não está na lista de eventos tratados: o tenant contesta a cobrança,
recebe o dinheiro de volta e continua com acesso `ativa` até a renovação seguinte falhar.
Verdadeiro. Mas (i) disputa exige resposta humana de qualquer forma, (ii) o A1 agora garante
que a cauda termina sozinha, e (iii) tratar disputa direito é fluxo próprio. **Vira item de
roadmap**, não escopo daqui — registrado no fecho (tarefa f-3).

---

## Invariante 3 — Superfície pública endurecida: **GO com ajustes**

### Ataque (a) — flood do webhook derrubando o banco ⇒ **FALHOU**

Requisição sem assinatura válida **nunca chega ao banco**: `constructEvent` roda primeiro
(plan § 6.2, tarefa api-17) e HMAC é barato. O ledger só cresce por evento verificado, ou seja,
só o Stripe consegue fazê-lo crescer. O rate-limit por IP existe para o custo de CPU, não para
proteger a integridade — a assinatura é que protege.

### Ataque (b) — replay de um evento antigo capturado ⇒ **FALHOU, em duas camadas**

`constructEvent` valida o timestamp assinado dentro de uma tolerância (replay de corpo velho
recusado), e a idempotência por PK do `event.id` neutraliza o replay dentro da janela. Duas
camadas independentes — a segunda funciona mesmo se a tolerância for frouxa.

### Ataque (c) — extrair informação pela resposta ⇒ **FALHOU**

Corpo sempre `{ recebido: true }`, sem distinguir customer desconhecido de evento aplicado
(tarefa api-24e). Diferença de **tempo** entre os caminhos existe, mas só é observável por quem
já passou pela verificação de assinatura — quem tem a chave não precisa de canal lateral.

### 🟡 Ataque (d) — a montagem do raw body derrubando helmet/CORS ⇒ **PROCEDENTE**

O plano manda montar `/webhooks/stripe` "**antes** do `express.json()`" (§ 6.1) e para aí. Só
que em `app.ts` a ordem real é `helmet():21 → cors():25 → express.json():26`. "Antes do json"
lido ao pé da letra permite montar **antes do helmet** — e aí a rota pública nasce sem os
cabeçalhos de segurança que todo o resto da API tem. Um endurecimento perdido por ambiguidade
de redação é exatamente o tipo de erosão que este guard existe para pegar.

> **Ajuste A4 (aplicado):** a posição é **entre `cors()` e `express.json()`** — depois de
> helmet e CORS, antes do parser. Critério explícito na tarefa api-15, com as linhas citadas.

### 🟡 Ataque (e) — `Content-Type` que não casa ⇒ **500 em vez de 400**

`express.raw({ type: "application/json" })` só age no tipo declarado. Com `text/plain`,
`req.body` não é `Buffer` e `constructEvent` lança — se o `throw` não for convertido, o
`errorHandler` cai no ramo genérico, responde **500** e faz `console.error(err)` do stack
(`errorHandler.ts:26`). Ou seja: uma requisição anônima e malformada vira ruído de log de
severidade errada e resposta que **distingue** malformado de mal-assinado. Vazamento pequeno,
mas gratuito.

> **Ajuste A5 (aplicado):** todo defeito de verificação — header ausente, corpo não-`Buffer`,
> assinatura inválida — colapsa no **mesmo** `AppError(400, "ASSINATURA_INVALIDA")`, sem stack
> no log. Critério na tarefa api-17 e caso de teste em api-24a.

### Ataque (f) — dado sensível caindo no nosso banco ⇒ **FALHOU**

Checkout e portal são hospedados pelo Stripe; nenhum campo de cartão passa pela nossa origem.
O ledger guarda `id`/`tipo`/`tenantId`/`resultado` e **não** o payload (plan § 6.2). Confirmado
no desenho.

### Observação (não bloqueante) — resolução de segundo no carimbo de ordem

`event.created` tem resolução de **segundos**. Dois eventos de assinatura no mesmo segundo
chegando trocados não são distinguíveis pela guarda (`anterior a` é estrito, então o empate
passa). Mitigante real: o caminho mais crítico — `checkout.session.completed` — faz `retrieve`
da assinatura e lê o estado **atual** da API, não o instantâneo do evento, o que o torna imune
a essa classe. Registrado como limite conhecido; fechá-lo exigiria um contador de versão que o
Stripe não expõe.

---

## Achado colateral (não é invariante, quebra a suíte)

`assinatura.http.spec.ts:108-121` afirma o **conjunto exato** de chaves da resposta
(`["estado","fimDoAcesso","moduleKey","status","trialEndsAt"]`). Os 4 campos novos de
`AssinaturaPainel` (tarefa c-5) **quebram esse teste** — e é o teste funcionando como projetado:
ele guarda a exposição mínima e exige que campo novo na borda seja decisão consciente.
Atualizá-lo faz parte da tarefa api-8, não é conserto de teste chato.

---

## Veredito final

**GO com ajustes** — A1, A2, A3, A4 e A5 aplicados a spec/plan/tasks **antes** da implementação.

O A1 era um NO-GO real na invariante 2: acesso gratuito por prazo indeterminado, dependente de
uma configuração de dashboard fora do repositório. Corrigido reusando a regra de graça que a
0004 já tinha, sem conceito novo — a cauda passa a ser limitada **por construção**, como no A1
da 0004. Sem cenário de violação remanescente.

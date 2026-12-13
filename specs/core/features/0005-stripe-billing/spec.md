# [0005] Stripe Billing: existe uma porta de saída do paywall

- Status: em implementação
- Tipo: feature
- Eixo: core
- Apps afetados: [x] api  [x] painel  [ ] agendar  [x] contracts  [ ] ui

> Item **#16b** do `specs/system/roadmap.md` — a metade **dependente de gateway** do #16.
> Depende da **0004 (#16a)**, já mergeada em `staging`, que construiu o ciclo de vida da
> assinatura sem gateway. Esta spec pluga o Stripe naquela costura, sem redesenhá-la.

## Problema / motivação

A 0004 fez o portão de entitlement **fechar de verdade**: o trial tem prazo, a graça acaba,
`assertAtiva` corta, o painel bloqueia as telas do módulo e leva a um paywall que explica a
situação (`apps/painel/src/pages/AssinaturaPage.tsx`), e a página pública mostra uma tela de
indisponibilidade em vez de um erro cru.

**Só que não existe porta de saída.** A tela de assinatura termina em
`"fale com a gente pelo canal de atendimento que você já usa"`
(`AssinaturaPage.tsx:124`), porque hoje o único caminho de reativação é atendimento humano
seguido de um `UPDATE` no banco. Ou seja: o produto sabe cobrar o preço do não-pagamento, mas
não sabe **receber**. Todo tenant que vencer a partir de agora vira um chamado manual.

Três consequências concretas:

1. **A conversão não tem trilho.** O lojista que quer pagar no dia 14 do teste não consegue —
   precisa achar um humano. A janela de intenção de compra (o momento em que a faixa de aviso
   aparece) é justamente onde não há botão.
2. **Reativação é operação manual em banco de produção.** `UPDATE subscriptions SET status =
   'ativa'` é rápido de escrever e fácil de errar, não deixa rastro de cobrança, e escala
   linearmente com o número de clientes.
3. **`status = "ativa"` é código morto.** `derivarEstadoAssinatura` trata o estado `ativa`
   (`packages/contracts/src/core/assinatura.ts:97-99`) e o comentário do enum registra
   textualmente: *"hoje ninguém escreve; chega com a 0005/Stripe"*. O caminho existe e nunca
   é percorrido — nem em produção, nem por acidente.

Há ainda uma **dívida nomeada pela própria 0004** que só o gateway consegue pagar. A carve-out
(lembretes e link de self-service honrados por 90 dias após o fim do acesso) se ancora em
`fimDoAcesso`, e `carveOutAtiva` devolve `false` quando a âncora é `null`
(`assinatura.ts:135-137`). Para `status = "cancelada"`, `derivarEstadoAssinatura` devolve
`fimDoAcesso: null` — porque **não havia data de fim de período** sem gateway. O comentário do
arquivo já antecipa: *"quando a 0005 trouxer as datas do Stripe, `encerrada` ganha âncora e
passa a caber aqui"* (`assinatura.ts:127-129`). Sem isso, **o cliente que pagou por meses e
cancela é tratado pior do que o que nunca pagou**: os lembretes das reservas já marcadas param
no mesmo instante, e o link que mandamos por e-mail morre.

## Resultado esperado (critérios de aceite)

**A) Dá para assinar**

1. A tela de Assinatura mostra os **três planos** (básico, standard, premium) com o preço de
   cada um, e o botão de cada plano leva ao checkout hospedado do Stripe.
2. A vitrine aparece nos estados em que faz sentido pagar (`em_teste`, `em_graca`, `vencida`,
   `encerrada`). Com assinatura paga em dia (`ativa`) ela some — trocar de plano é no portal.
3. O checkout funciona **com o acesso vencido** — é exatamente o estado em que ele importa.
   A rota de checkout, como a de leitura da assinatura, **não** passa por `ensureEntitlement`.
4. O primeiro checkout cria o **Customer** no Stripe e grava `stripeCustomerId` no `Tenant`.
   Do segundo em diante, reusa — nunca nasce um segundo customer para o mesmo tenant.
5. O preço vem do **catálogo de planos** (`PlanoCatalog.stripePriceId`), não do código: mudar
   de preço é editar o dashboard do Stripe, sem deploy. O valor **nunca** é copiado para o
   nosso banco — é lido do Stripe, para não existir um segundo lugar onde ele diverge.
5b. O plano escolhido é validado contra o **catálogo**, não só contra o enum: plano desativado
   ou sem preço configurado não é vendável, mesmo sendo uma chave conhecida.
6. Sem as credenciais do Stripe configuradas, a API **sobe normalmente** e só a cobrança
   recusa, com erro claro (mesmo padrão fail-closed do R2/upload de imagens).

**B) O pagamento entra sozinho no sistema**

7. Pagamento aprovado promove a assinatura para `ativa` **por webhook**, sem intervenção
   humana e sem depender de o navegador do lojista voltar para o painel.
8. A assinatura do painel volta a liberar as telas do módulo assim que o webhook processa —
   sem logout, sem `UPDATE` manual.
9. Cancelamento no Stripe rebaixa a assinatura, e o acesso é cortado **no fim do período já
   pago**, nunca no instante do clique.
9b. Troca de plano feita no portal do Stripe (upgrade/downgrade) é refletida no nosso
   `planoKey`, derivada do **preço** que vem no evento — nunca do metadata da compra original,
   que continuaria congelado no plano antigo.
10. Falha de cobrança **não corta acesso na hora**: durante as tentativas do Stripe o lojista
    continua trabalhando e vê um aviso claro de que o cartão falhou.
10b. **Mas a cobrança que nunca se resolve também não dá acesso eterno:** passado o período já
    pago mais os mesmos 7 dias de tolerância do teste, o acesso cai — mesmo que o Stripe pare
    de mandar eventos. Ajuste **A1** do `critique.md`: sem esse teto, uma configuração de
    dashboard fora do repositório (`past_due` mantido indefinidamente) reintroduziria o
    "acesso grátis para sempre" que a 0004 existiu para matar.
11. O webhook é **idempotente por `event.id`** — a reentrega do Stripe (que é garantida
    acontecer) não produz efeito duplicado.
12. Eventos **fora de ordem** não desfazem um estado mais recente.

**C) O lojista administra a própria cobrança**

13. Com assinatura já criada, a tela oferece **"Gerenciar assinatura"** → Customer Portal do
    Stripe (**trocar de plano**, trocar cartão, ver faturas, cancelar), com retorno ao painel.
14. Voltando do checkout, o painel reconhece o retorno e mostra o estado de confirmação em
    vez de a tela parecer que nada aconteceu (o webhook pode chegar segundos depois).

**D) O compromisso com o consumidor-final sobrevive ao cancelamento**

15. Assinatura cancelada passa a ter **âncora de carve-out** (`fimDoAcesso` = fim do período
    pago), então os 90 dias da 0004 valem também para quem pagou e saiu — hoje não valem.
16. Nada disso muda a regra de acesso: continua sendo `derivarEstadoAssinatura` quem decide
    `liberado`, e o Stripe só escreve `status`.

**E) Nada disso abre a superfície pública**

17. O webhook verifica a **assinatura criptográfica** de todo request
    (`STRIPE_WEBHOOK_SECRET`); sem assinatura válida ⇒ 400, sem tocar no banco.
18. O tenant do evento é resolvido **no nosso banco** pelo `stripeCustomerId`, nunca por um
    identificador que o corpo do request afirme ser nosso.
19. O webhook tem rate-limit, teto de tamanho de corpo e resposta mínima (não devolve estado,
    não confirma nem nega a existência de tenant/customer).

## Escopo

- **Dentro:** `stripeCustomerId` no `Tenant` · `PlanoCatalog` (básico/standard/premium por
  módulo, com `stripePriceId`) e `Subscription.planoKey` · rota privada de listagem de planos ·
  rota privada de Checkout Session · rota privada de Customer Portal · rota pública de webhook
  (assinatura, idempotência, rate-limit) · promoção `trial → ativa` · falha de pagamento ·
  cancelamento com fim de período · âncora de carve-out para `encerrada` · botões e retorno
  de checkout no painel · envs e documentação de onde obter cada credencial · testes.

- **Fora:**
  - **Definir o valor do plano** — é configuração no dashboard do Stripe, feita pelo Augusto.
    Nada nesta spec depende do número; o código lê o Price ID.
  - **Criar Product/Price na conta do Augusto** e manipular chaves de API — decisão dele,
    fora do repositório. Aqui só definimos as envs e documentamos onde pegar cada uma.
  - **Nota fiscal, impostos, Stripe Tax, cupons, cobrança anual** — três planos mensais, v1.
  - **Dunning por e-mail nosso** — o Stripe já faz o dele; e-mail transacional do *core* não
    existe (achado da 0015). O painel avisa.
  - **Stripe Connect / split de pagamento do consumidor-final** — é o **#18**, produto
    diferente, spec própria (roadmap §"#16 e #18 são produtos Stripe diferentes").
  - **Área administrativa para estender prazo / conceder cortesia pela UI** — é o **#15**.
  - **Cobrança por múltiplos módulos** — v1 tem um módulo. O modelo já é por
    `(tenantId, moduleKey)`; quando houver o segundo, os planos dele saem do próprio catálogo.
  - **Travas de recurso por plano** — a 0005 entrega os três degraus e registra qual está em
    vigor; *o que cada um libera* é spec própria. `planoAtendeMinimo` já existe em
    `@aurea/contracts` para elas nascerem com uma comparação só.

## Mudança de escopo — três planos (2026-08-18)

Depois do primeiro corte, o Augusto pediu **básico / standard / premium**, cada um com seu
valor e, mais adiante, travas por plano. Como a 0005 ainda não foi mergeada, entrou aqui em vez
de virar uma spec que substituiria a de ontem.

O que mudou no desenho:

- `ModuleCatalog.stripePriceId` **deixou de existir** — preço passou a ser por PLANO. Entrou
  `PlanoCatalog(moduleKey, key)` com `stripePriceId @unique` e `Subscription.planoKey`.
- Os planos são **do módulo**, não da plataforma (decisão do Augusto): bate com a assinatura já
  ser por `(tenantId, moduleKey)` e com o módulo 2 ter os planos dele.
- **O teste grátis roda no básico** (decisão do Augusto). A alternativa — liberar premium no
  teste — converte mais, mas tira recursos de quem escolhe o degrau de entrada depois. A escolha
  foi nunca tirar nada de ninguém.
- **Trocar de plano acontece no portal do Stripe** (decisão do Augusto), que já faz o cálculo
  proporcional dos dias. Consequência de projeto: o plano em vigor **não pode** sair do metadata
  da compra — ele é derivado do `price_…` que vem no evento, senão um upgrade feito no portal
  nunca chegaria até nós.
- O paywall passou a **mostrar preço**, o que a versão de um plano só evitava. O valor continua
  não sendo copiado para o nosso banco: é lido do Stripe sob demanda, com cache de 1 minuto, e
  a tela degrada para "valor no checkout" se o Stripe não responder.

## Invariantes (obrigatório — ver system/invariantes.md)

### 1. Isolamento por tenant

- **Rotas privadas** (checkout, portal): `ensureAuthenticated → withTenant`, então o
  `tenantId` sai do usuário autenticado. A leitura/escrita da `Subscription` continua pela PK
  composta `(tenantId, moduleKey)`.
- **Webhook** — é o ponto novo e sensível, porque a requisição é anônima e **carrega um
  identificador**. Regra: o tenant é resolvido por `tenant.findUnique({ stripeCustomerId })`
  **no nosso banco**; o `metadata.tenantId` que nós mesmos gravamos na sessão serve apenas de
  **conferência cruzada** (divergência ⇒ recusa e log), nunca de fonte. Assim, mesmo que a
  verificação de assinatura fosse burlada, não existiria caminho para escrever na assinatura
  de um tenant arbitrário sem antes conhecer um `stripeCustomerId` real — e ainda assim só se
  escreveria no tenant dono daquele customer.
- `stripeCustomerId` é **`@unique`**: um customer do Stripe não pode apontar para dois tenants.
- Modelo novo `StripeWebhookEvent` — **ledger de plataforma, não dado de tenant**. Carrega
  `tenantId` opcional (auditoria: qual tenant o evento afetou), e ele **nunca** é usado para
  escopar consulta. Registrado aqui de propósito, porque é a única exceção à regra "todo modelo
  novo carrega `tenantId`" e ela precisa ser deliberada.

### 2. Entitlement

Esta spec **não afrouxa o portão** — ela constrói o caminho para atravessá-lo pagando.

- **Terceira exceção deliberada** (as duas primeiras são o onboarding, que *cria* o
  entitlement, e `GET /assinatura`, que o *explica*): `POST /assinatura/checkout` e
  `POST /assinatura/portal` rodam **sem** `ensureEntitlement`. Justificativa estrutural e
  simétrica às anteriores: é a rota que **resolve** o bloqueio. Trancar o caixa atrás da
  catraca que só o pagamento abre seria o mesmo beco sem saída que a 0004 evitou para a tela.
  Nenhum recurso de módulo é servido por elas — devolvem uma URL do Stripe.
- **O webhook não é rota de módulo** e por isso não tem entitlement a checar: ele *escreve* o
  entitlement. Fica montado fora de `/modules/*`, ao lado de `/onboarding`.
- **`liberado` continua sendo decidido só por `derivarEstadoAssinatura`.** O Stripe escreve
  `status`; a tradução de status+data em "pode ou não pode" permanece na função pura de
  `@aurea/contracts`, consumida por api e painel. Nenhuma máquina de estados paralela — foi
  decisão explícita da 0004 e continua valendo.
- **Falha de pagamento é sinal, não estado de acesso.** `pagamentoPendente` é um booleano de
  aviso; ele **não entra** na decisão de `liberado`. Quem tem calendário de retentativa é o
  Stripe, e duplicá-lo aqui seria exatamente a máquina paralela que recusamos. Enquanto o
  Stripe tenta, a assinatura segue `ativa`; quando ele desiste, manda `canceled`/`unpaid` e aí
  sim o status muda.
- **Teto sobre o período pago (ajuste A1).** Confiar no Stripe para *retentar* não é confiar
  nele para *terminar*: "deixar a assinatura como está" é opção de configuração da conta, e
  nela **nenhum evento novo chega** — `past_due` para sempre viraria `ativa` para sempre.
  Por isso `ativa` com `fimDoPeriodo` já vencido cai na **mesma regra de graça** do teste
  (`DIAS_GRACA`) e depois corta. Não é regra nova nem retentativa nossa: é o mesmo mecanismo
  da 0004 aplicado ao período pago, e é o que torna a cauda limitada **por construção** em vez
  de por uma configuração que ninguém revisa. Mesma forma do ajuste A1 da 0004.
- **`suspensa` continua sendo nosso**, não do Stripe: é freio de plataforma (abuso), escrito
  por operação, nunca por webhook. O webhook só escreve `ativa` e `cancelada`.

### 3. Superfície pública endurecida

O webhook é **rota pública anônima que muda estado de cobrança** — o ponto mais sensível da
spec. Tratamento:

- **Autenticação criptográfica** com `stripe.webhooks.constructEvent` e
  `STRIPE_WEBHOOK_SECRET` (HMAC + tolerância de timestamp ⇒ replay de corpo antigo é recusado).
  É a única forma de confiar no corpo, e roda **antes** de qualquer acesso ao banco.
- **Corpo cru obrigatório**: a verificação é sobre os bytes exatos. O parser JSON global
  invalidaria a assinatura, então esta rota monta `express.raw` **antes** do `express.json` do
  app — decisão de bootstrap documentada em `app.ts`.
- **Teto de corpo** (`limit: "1mb"`) e **rate-limit por IP**, generoso o bastante para as
  rajadas legítimas do Stripe e apertado o bastante para não virar amplificador.
- **Idempotência por `event.id`**, com unicidade garantida pelo **banco** (PK), não por
  checagem-e-depois-escrita: a reentrega do Stripe é garantida, e duas entregas simultâneas
  não podem ambas "não encontrar" o registro.
- **Exposição mínima na resposta:** sempre `{ recebido: true }`. Não distingue "customer
  desconhecido" de "processado", não devolve estado, não vaza se um tenant existe. Um
  atacante sem a chave de assinatura não extrai informação nem por diferença de resposta.
- **Sem efeito colateral para evento não reconhecido:** tipo fora da lista ⇒ registra e
  responde 200 (200 para o Stripe parar de reentregar algo que não vamos tratar).
- **Nada de dado de cartão** entra no nosso banco em momento algum — o checkout é hospedado
  pelo Stripe e o portal também. Guardamos identificadores (`cus_…`, `sub_…`), nunca PAN,
  CVV ou titular. O payload do evento **não é persistido**.

## Impacto por app

- **api:** migrations (`Tenant.stripeCustomerId`, colunas de sincronismo e `planoKey` na
  `Subscription`, tabela `plano_catalog`, tabela `stripe_webhook_events`) · cliente Stripe
  injetável · `PlanosService` (plano↔preço nos dois sentidos) · `CriarCheckoutSessionService` ·
  `CriarPortalSessionService` · `ProcessarEventoStripeService` · rotas privadas em
  `core/subscriptions` · router público do webhook · raw body no `app.ts` · envs · seed dos
  três planos · testes.
- **painel:** `SeletorPlanos` (vitrine dos três planos com preço) e botão "Gerenciar
  assinatura" na `AssinaturaPage`, tratamento do retorno do checkout
  (`?checkout=sucesso|cancelado`) com reconsulta enquanto o webhook não chega, aviso de
  `pagamentoPendente` na tela e na `FaixaAssinatura`.
- **agendar:** **nenhuma mudança.** A tela de indisponibilidade da 0004 já cobre o
  consumidor-final, e ele não tem nada a ver com a cobrança do lojista (invariante 3:
  exposição mínima).
- **contracts:** campos novos em `AssinaturaPainel` (aviso e gerenciamento), schemas de
  resposta do checkout/portal, e `fimDoPeriodo` como âncora opcional em
  `derivarEstadoAssinatura` (mudança **retrocompatível**).

## Contratos de API envolvidos

- **Novo:** `POST /assinatura/checkout` → `SessaoCobranca` (`{ url }`) — privada, sem
  entitlement.
- **Novo:** `POST /assinatura/portal` → `SessaoCobranca` (`{ url }`) — privada, sem
  entitlement; 409 `SEM_COBRANCA` se o tenant nunca passou pelo checkout.
- **Novo:** `POST /webhooks/stripe` → `{ recebido: true }` — pública, anônima, autenticada
  por assinatura.
- **Alterado (aditivo):** `AssinaturaPainel` ganha `pagamentoPendente`,
  `cancelaNoFimDoPeriodo`, `fimDoPeriodo` e `podeGerenciarCobranca`. Consumidores existentes
  não quebram.
- **Alterado (aditivo):** `EntradaSituacaoAssinatura` ganha `fimDoPeriodo?` — opcional, então
  as chamadas atuais seguem válidas.

## Notificações (WhatsApp / e-mail)

Nenhuma notificação nova nossa. Os e-mails de cobrança (recibo, falha, aviso de fim de
tentativas) são do **Stripe**, configurados no dashboard — de propósito: e-mail transacional
de *core* não existe no código (achado da 0015, confirmado pelo spike do #17), e criar um
motor de e-mail para dunning seria fundação inteira para um caso só.

O que muda indiretamente: com a âncora de carve-out para `encerrada` (critério D15), as
notificações do agendamento de um tenant que **cancelou** passam a continuar saindo por 90
dias — hoje param no ato. É correção de um buraco reconhecido pela 0004, não notificação nova.

## Riscos / questões em aberto

1. **O webhook é a única fonte da promoção para `ativa`.** Se ele não estiver alcançável
   (túnel caído, secret errado), o lojista paga e não é liberado — o pior resultado possível.
   Mitigações: (a) o Stripe reentrega com backoff por até 3 dias, então uma indisponibilidade
   curta se resolve sozinha; (b) o retorno do checkout no painel reconsulta a assinatura por
   alguns segundos e, se não mudar, mostra texto honesto ("pagamento recebido, estamos
   confirmando") em vez de fingir erro; (c) o `stripeCustomerId` é gravado **antes** do
   checkout, então nenhum pagamento fica órfão de tenant. **Não** implementamos reconciliação
   por polling do Stripe: é fundação para uma falha que ainda não observamos.
2. **Dev sem endpoint público.** A verificação de assinatura exige que o Stripe alcance a API.
   No dev o caminho é o túnel Cloudflare que já existe (`pnpm dev:tunnel`) ou o `stripe listen`
   da CLI — que emite **outro** `whsec_`. Documentado no `.env.example`; é a pegadinha número
   um deste tipo de integração.
3. **Preço no dashboard = configuração fora do versionamento.** Ganho: mudar preço sem deploy.
   Custo: o Price ID é ambiente-dependente (test vs live) e não está no git. Mitigado por
   `.env.*.example` documentando, pelo fail-closed com erro claro quando falta, e por não
   guardarmos o **valor** em lugar nenhum — sem valor duplicado, não há valor divergente.
4. **Eventos fora de ordem e reentregas** são normais no Stripe, não excepcionais. Fechados
   por idempotência de PK (`event.id`) e por carimbo de sincronismo (evento mais velho que o
   último aplicado é ignorado). Sem isso, um `subscription.updated` atrasado poderia
   ressuscitar um cancelamento — bug de dinheiro, silencioso.
5. **`trial` continua nosso, não do Stripe.** Decisão travada. O trial já está construído,
   testado e funciona **antes** de existir customer no Stripe; o checkout entra na conversão,
   não no teste. Consequência aceita: quem assina no dia 3 do teste começa a pagar no dia 3 —
   sem `trial_period_days` no Stripe, não há proration nem crédito dos dias restantes. Para o
   v1 é o comportamento simples e previsível; revisitar só com dado de reclamação real.
6. **Sem pipeline de deploy** (context-map §7). A migration é manual e roda antes do deploy;
   as envs do Stripe são opcionais, então a API sobe sem elas e só a cobrança fica indisponível
   — a ordem errada degrada, não derruba.
7. **`SubscriptionStatus` tem quatro valores e o Stripe tem oito.** O mapeamento é uma
   tradução com perda, deliberada: preferimos um enum pequeno que o resto do sistema entende a
   espelhar o vocabulário do gateway dentro do domínio. A tabela do mapeamento fica no
   `plan.md` e é coberta por teste — se o Stripe introduzir um status novo, o default é **não
   mexer no acesso** (fail-safe para o lojista) e registrar.

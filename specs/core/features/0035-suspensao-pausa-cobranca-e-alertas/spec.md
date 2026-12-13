# [0035] Suspensão que pausa a cobrança, aviso ao lojista, contestação e alertas à SeabraTech

- Status: concluída (mergeada em `staging` em 2026-10-12; testada no browser pelo Augusto — aprovada pelo Augusto por antecipação em 2026-10-11 — "seguir se der GO"; critique GO com ajustes, guard GO com ajustes nas três — ajustes incorporados em §Ajustes)
- Tipo: melhoria (dinheiro e conta)
- Eixo: core
- Apps afetados: [x] api  [ ] painel  [ ] agendar  [x] contracts  [ ] ui  [x] admin

> Fatia **1b** da Trilha 1 do roadmap ("Próximo passo", decidido em 2026-10-10), **primeira metade**: itens **#47**,
> **#48**, **#29** e **#73**. O **#35** (plano antes do fim do teste) ficou na `core/0036`, porque mexe em painel e
> checkout e não tem nada em comum com a alavanca do admin. O corte e as três decisões de produto (D1, D2, D6) foram
> tomados pelo Augusto em 2026-10-11, antes destes artefatos.
> Número: `specs/core/features` termina na `0034`. As branches `fix/0035-…` e `fix/0036-…` que existem são do eixo
> `agendamento`, e nenhuma branch tem `specs/core/features/0035*`.
> **Regra do congelamento:** achado de validador abaixo de severidade média vai para "Riscos aceitos" abaixo e não
> vira item novo no roadmap.

## Eixo: por que core

Os quatro itens são da plataforma. A alavanca de suspensão (`core/admin`), o Billing da assinatura (`core/billing`),
a reconciliação (`core/subscriptions`) e o canal de e-mail (`shared/infra/email`) são todos do núcleo. O módulo de
agendamento não é tocado.

## Problema / motivação

### #47: suspender corta o acesso e segue cobrando

`AlterarStatusTenantService` grava `Tenant.status` e só isso. A `Subscription` é espelho do Stripe (0005): o webhook
nunca olha `Tenant.status` e o cartão continua sendo cobrado todo mês. O docstring do `TenantAtivoService` nomeia
três motivos de suspensão (abuso, fraude, **pedido do próprio lojista**). Atender "quero pausar" por essa alavanca
corta o acesso e mantém a cobrança, e o passo seguinte é um chargeback (#29). A 0008 contornou o problema com
texto: o botão diz "Suspender por abuso ou fraude", e o `--help` do CLI manda o lojista ao Customer Portal. O código
continua o mesmo. O Customer Portal **não pausa**: ele só cancela.

Escrever `Subscription` a partir do admin colide com o espelho (o próximo webhook sobrescreve). A pergunta de verdade
é **quem é o dono de cada estado**.

### #48: o lojista não é avisado

Quem tem sessão aberta vê "Estabelecimento suspenso" (0008). Quem não tem só descobre quando não consegue entrar, com
a mensagem genérica do login. O motivo gravado na trilha foi escrito para a SeabraTech ("fraude confirmada") e não
pode ir para o lojista.

### #29: chargeback no Billing não é tratado

`ProcessarEventoStripeService` ignora `charge.dispute.*` (o `default` devolve `ignorado`). O Connect trata as
contestações da reserva (agendamento/0030), mas a contestação da **assinatura** só existe no Dashboard do Stripe.
Uma contestação tem prazo para resposta com evidências (`evidence_details.due_by`). Perder o prazo é perder o
dinheiro e pagar a taxa.

### #73: ninguém avisa a SeabraTech quando um pagante está prestes a cair

A 0013 corrige a dessincronia sozinha e escreve o silêncio do webhook no log de cada rodada. Só que log precisa de
alguém olhando. Os estados que **exigem** gente não avisam ninguém: `customer_divergente`, `sub_de_outra_linha`,
`tenant_divergente`, silêncio do webhook e rodada com erros. A contestação (#29) e a pausa que falhou (#47, abaixo)
são do mesmo tipo: algo que a SeabraTech precisa resolver e que hoje fica só no log.

## Decisões

### D1 (#47): toda suspensão pausa a cobrança (decisão do Augusto, 2026-10-11)

Suspender sempre **pausa a cobrança no Stripe** (`pause_collection: { behavior: "void" }`): as faturas do período
suspenso são anuladas e nada é cobrado. Reativar **retoma** (`pause_collection` vazio). Isso vale para abuso, fraude
e "quero pausar". A alavanca do admin passa a atender o pedido do lojista. Cancelar de vez continua sendo pelo
Customer Portal.

Alternativas descartadas: (b) "o motivo decide" (pedido do lojista pausa, fraude cancela) e (c) "cancelar sempre"
(acaba o "pausar"). O cancelamento é irreversível, e um erro de suspensão (tenant errado, fraude não confirmada)
deixaria de ter volta.

### D2: quem é o dono de cada estado

- **`Tenant.status` é nosso** e tem um escritor só, a alavanca do admin (como hoje).
- **`pause_collection` no Stripe é derivado de `Tenant.status`**: suspenso ⇒ pausada, ativo ⇒ não pausada. Nenhum
  outro motivo de pausa existe no produto. Pausar à mão pelo Dashboard do Stripe passa a ser desfeito pela
  convergência (risco aceito R-3).
- **`Subscription` continua espelho do Stripe** e ganha um campo espelhado, `cobrancaPausada` (`pause_collection !==
  null`), escrito **só** pelo caminho único `AplicarAssinaturaStripeService`. O admin não escreve `Subscription`
  (o gate da 0008 continua de pé). Ele **pede ao Stripe**, e a escrita local chega pelo espelho.

Por isso não há colisão com a 0005: nada local é sobrescrito pelo webhook. O webhook só confirma a pausa.

### D3: convergência, e não "uma chamada e torcer"

Uma chamada ao Stripe fora da transação pode falhar depois do commit, e o tenant ficaria suspenso e cobrado (o bug
de hoje). Por isso existe **um** serviço, `ConvergirCobrancaDoTenantService`. Ele relê `Tenant.status` e a assinatura
**no Stripe**, decide se precisa pausar ou retomar, chama o Stripe e aplica o objeto devolvido pelo caminho único.
Ele roda em dois lugares:

1. **Na alavanca**, logo depois do commit, inclusive no `semEfeito`. Assim o tenant suspenso **antes** desta spec
   tem a cobrança pausada quando o admin repete a suspensão. A resposta diz o que aconteceu com a cobrança.
2. **Na rodada da reconciliação** (0013), num passo próprio antes do rodízio. Ele seleciona por `{ tenantId }` as
   linhas em que o espelho diverge do status (suspenso e não pausada, ou ativo e pausada) e converge cada uma. É isso
   que conserta a falha do passo 1, a corrida de suspender e reativar em seguida (R-2) e os tenants já suspensos hoje.

Se a convergência falhar no passo 2, a SeabraTech recebe um alerta (D7).

### D4: assinatura que não dá para pausar

Só converge a linha com `stripeSubscriptionId` cuja assinatura no Stripe está viva (`active`, `trialing`, `past_due`).
Em teste puro (sem Stripe), cancelada ou `incomplete` não há o que pausar. A resposta diz `sem_cobranca` e a
suspensão segue igual. O relógio do teste **continua correndo** durante a suspensão (R-4).

### D5 (#48): e-mail ao dono, na suspensão e na reativação

Ao suspender (efeito real, não `semEfeito`), cada `User` com `role = owner` do tenant recebe um e-mail. Ao reativar,
recebe outro. O envio é **destacado** (depois do commit, `void … .catch`, corpo inteiro protegido, como o
`AvisarSenhaAlteradaService` da 0021). A resposta do admin nunca vira erro por causa do e-mail. O orçamento é
próprio (`ORCAMENTO_AVISO_CONTA`), pelo mesmo motivo do `ORCAMENTO_AVISO_SENHA`. A identidade é a padrão do Aurea
(o `core` não importa a personalização do módulo).

O e-mail tem `Reply-To` para o **contato de suporte** (`SUPORTE_EMAIL`, nova env), e o endereço também vai escrito no
texto, para cliente de e-mail que ignora o `Reply-To`. O remetente é `nao-responda@…`, e sem o `Reply-To` "responda
este e-mail" seria mentira.

### D6 (#48): categoria pública escolhida pelo admin (decisão do Augusto, 2026-10-11)

Ao suspender, o admin escolhe **uma categoria escrita para o lojista**, além do motivo livre (que continua só na
trilha):

| Categoria (`CategoriaSuspensao`) | Frase no e-mail |
|---|---|
| `a_pedido` | "a seu pedido" |
| `pendencia` | "por uma pendência na conta" |
| `termos` | "por uso em desacordo com os termos de uso do Aurea" |

A categoria é gravada na linha da trilha (`AuditoriaAdmin.categoria`, coluna nova e anulável) e aparece na trilha do
admin. Reativar não pede categoria.

**Texto da suspensão** (assunto: "Seu estabelecimento no Aurea foi suspenso"):

> Olá, {nome}!
>
> O estabelecimento {estabelecimento} foi suspenso no Aurea {frase da categoria}.
>
> Enquanto a suspensão durar, a página de agendamento fica fora do ar, ninguém da equipe consegue entrar no painel e
> as cobranças da sua assinatura ficam pausadas.
>
> Para falar com a gente, responda este e-mail ou escreva para {suporte}.
>
> — Equipe Aurea

**Texto da reativação** (assunto: "Seu estabelecimento voltou ao ar no Aurea"):

> Olá, {nome}!
>
> O estabelecimento {estabelecimento} foi reativado. A página de agendamento está no ar de novo e o painel já pode ser
> acessado.
>
> Se você tem uma assinatura paga, a cobrança volta a partir de hoje. O período em que o estabelecimento ficou
> suspenso não é cobrado.
>
> Dúvidas? Responda este e-mail ou escreva para {suporte}.
>
> — Equipe Aurea

O e-mail não traz horário (lição da agendamento/0028), não traz o motivo livre e não traz link com token.

### D7 (#73): um canal de alerta à operação, com dedupe, só para o que exige gente

O item dizia para esperar volume real antes de desenhar, porque com 4 tenants um alarme seria ruído. A resposta a
isso é **o que** dispara, não esperar. Esta spec cria `AlertarOperacaoService`, que manda e-mail para
`ALERTA_OPERACAO_EMAIL` (nova env) e **só** dispara em estados que não se resolvem sozinhos:

| Gatilho | Onde | Chave do dedupe |
|---|---|---|
| Contestação aberta numa cobrança da assinatura (#29) | webhook de Billing | id da disputa |
| Webhook recusado: `tenant_divergente` ou `sub_de_outra_linha` | webhook de Billing | resultado + tenant |
| Ressincronização: `customer_divergente` ou `sub_de_outra_linha` | rodada da reconciliação | resultado + tenant |
| Silêncio do webhook ≥ `WEBHOOK_SILENCIO_DIAS` | rodada da reconciliação | `silencio` |
| Rodada com `erros ≥ 3`, ou rodada que esgotou as tentativas do BullMQ | rodada / `failed` do worker | `erros` |
| Convergência da cobrança falhou (tenant suspenso ainda cobrável, ou ativo pausado) | rodada da reconciliação | `convergencia` + tenant |

O **dedupe** é por chave, um e-mail por chave a cada 24 h. Ele usa o contador atômico do Redis
(`incrementarPorIp(chave, 24 h) === 1`), sem trava nova. Sem Redis, ou sem `ALERTA_OPERACAO_EMAIL` fora de
produção, o alerta vira `console.warn` com o prefixo `[alerta-operacao]`, sem lançar. O destinatário é **sempre** a
SeabraTech, nunca o lojista (a falha é nossa).

Os limiares (3 erros, 24 h) são constantes nomeadas, e não envs. Envs novas só se o volume real pedir.

### D8 (#29): contestação alerta e não corta acesso automaticamente

`charge.dispute.created` no webhook de Billing:

1. Relê a cobrança (`charges.retrieve(dispute.charge)`) para achar o `customer`. A disputa não traz o customer, e o
   alvo sai do **nosso** banco por `stripeCustomerId` (`resolverAlvo`, invariante 1).
2. Grava o desfecho no ledger (`resultado: "contestacao"`, `tenantId`).
3. Dispara o alerta (D7) com o tenant (nome e slug), o valor, o motivo do Stripe, o prazo de resposta e o link do
   Dashboard (`https://dashboard.stripe.com/disputes/{id}`).

**Não suspende e não pausa sozinho.** A contestação pode ser fraude do lojista, cartão roubado usado no cadastro ou
engano do banco. A resposta exige gente (enviar evidência no Stripe) de qualquer forma, e quem decide suspender é o
admin, cuja alavanca agora pausa a cobrança. A cauda ficou curta desde a 0013: se a contestação muda o status da
assinatura, a reconciliação capta. O evento precisa estar **habilitado no endpoint de Billing** do Stripe, que é
passo operacional (T-op no `tasks.md`).

`charge.dispute.closed` e os demais `charge.dispute.*` continuam `ignorado`. O desfecho é visto no Dashboard (R-6).

### D9: produção exige os dois endereços

Com `NODE_ENV=production`, a api não sobe sem `SUPORTE_EMAIL` e `ALERTA_OPERACAO_EMAIL`. É o mesmo `superRefine` da
core/0034 (#111). Um alerta que cai em silêncio por env esquecida é o defeito do #73 um nível acima. Fora de
produção os dois são opcionais. Sem `SUPORTE_EMAIL`, o e-mail ao lojista usa `suporte@aurea.app` (marcador de
desenvolvimento) e sem `ALERTA_OPERACAO_EMAIL` o alerta vai só ao log.

## Resultado esperado (critérios de aceite)

1. Suspender um tenant com assinatura viva no Stripe deixa a assinatura com `pause_collection.behavior = "void"`, e a
   resposta diz `cobranca: "pausada"`. Reativar remove a pausa e diz `cobranca: "retomada"`.
2. Suspender um tenant sem assinatura no Stripe (teste puro, cancelada) responde `cobranca: "sem_cobranca"` e não
   chama o Stripe para escrever.
3. Se o Stripe falhar na alavanca, a suspensão **continua valendo** (status gravado, trilha gravada) e a resposta diz
   `cobranca: "pendente"`. A rodada seguinte da reconciliação converge, e se a convergência falhar lá, a SeabraTech
   recebe um alerta.
4. Suspender quem já está suspenso (`semEfeito`) também converge a cobrança (repara os suspensos de antes da spec).
5. O espelho `Subscription.cobrancaPausada` é escrito só por `AplicarAssinaturaStripeService`. O gate
   `subscriptionWriters.gate.spec.ts` continua passando sem escritor novo, e o gate do admin (nada de `subscription.
   update` em `core/admin`) também.
6. Suspender com efeito real manda e-mail a cada `owner` do tenant com a frase da categoria, `Reply-To` de suporte e
   nenhum motivo livre. Reativar manda o e-mail de reativação. `semEfeito` não manda e-mail. Falha do e-mail não muda
   a resposta.
7. Suspender **exige** `categoria` (400 sem ela). Reativar não aceita categoria (esquema estrito). A categoria fica
   na trilha e aparece na trilha do admin.
8. `charge.dispute.created` no webhook de Billing grava `contestacao` no ledger com o tenant certo (resolvido pelo
   customer da **cobrança**, no nosso banco) e dispara um alerta. Disputa cuja cobrança não é de customer nosso grava
   `sem_tenant` e alerta do mesmo jeito (contestação sem dono também exige gente).
9. Os gatilhos da D7 disparam no máximo um e-mail por chave a cada 24 h. Sem Redis, ou sem destinatário fora de
   produção, viram log e não lançam.
10. Em produção, a api não sobe sem `SUPORTE_EMAIL` e `ALERTA_OPERACAO_EMAIL`.
11. Admin: o botão vira "Suspender estabelecimento". O modal de suspensão pede a categoria (três opções, obrigatória)
    e o motivo, e o aviso "a cobrança não é interrompida" é trocado pelo comportamento novo. O toast diz o que
    aconteceu com a cobrança, e o detalhe mostra "Cobrança pausada: Sim/Não".
12. O `--help` do CLI e os docstrings que dizem "não interrompe a cobrança" (`AlterarStatusTenantService`, rota,
    `TenantAtivoService`, `scripts/admin.ts`) passam a dizer a verdade nova.

## Escopo

- **Dentro:** D1–D9. Contrato (`CategoriaSuspensao`, `SuspenderTenantInput`, `ResultadoCobrancaSuspensao`, saída e
  detalhe ampliados, `categoria` na trilha). Migration (`subscriptions.cobrancaPausada`, `auditoria_admin.categoria`).
  Api: convergência, e-mails, alerta, contestação, envs. Admin: modal, toast, detalhe e trilha.
- **Fora:**
  - **#35** (plano no teste), que vai para a `core/0036`.
  - Pausa **pedida pelo próprio lojista no painel** (self-service). O pedido chega à SeabraTech e o admin suspende
    com `a_pedido`.
  - Estender o teste durante a suspensão (R-4).
  - `charge.dispute.closed`/`funds_*` (R-6), anular faturas já abertas na hora da pausa (R-5) e derrubar as sessões
    do lojista na suspensão (0009, como hoje).
  - Painel do lojista: nada muda. Quem está suspenso não entra, e a tela "Estabelecimento suspenso" (0008) continua
    como está.

## Invariantes (obrigatório — ver system/invariantes.md)

- **Isolamento por tenant:**
  - A convergência recebe `tenantId` de quem chama (a alavanca, com o id do path de uma rota do admin já listada, ou
    a varredura de sistema) e lê tudo por ele: `Tenant` por id, `Subscription` pela PK composta e a assinatura no
    Stripe pelo `stripeSubscriptionId` **da nossa linha**. O dono é conferido (`customer` do objeto =
    `Tenant.stripeCustomerId`, não-nulo) **antes** de qualquer escrita no Stripe, como faz a `Ressincronizar…`.
    Divergiu ⇒ recusa e alerta, nunca "corrige".
  - A varredura da convergência é a **mesma exceção declarada** da 0013 (varredura de sistema): seleciona só
    `{ tenantId }` e não devolve dado a ninguém.
  - A contestação resolve o tenant pelo `customer` da cobrança, no nosso banco (`resolverAlvo`). Nada do corpo do
    evento vira escopo.
  - Os e-mails do lojista vão para os `owner` lidos por `{ tenantId, role: "owner" }`.
  - A coluna `auditoria_admin.categoria` é dado da trilha (alvo, não escopo). As colunas novas não criam modelo novo.
- **Entitlement:** nada novo. A alavanca é conta e plataforma, fora do portão (como hoje). A pausa não concede acesso:
  `cobrancaPausada` **não entra** em `derivarEstadoAssinatura` (quem corta o suspenso é o `withTenant`, antes de
  tudo). Ao reativar, o acesso volta pelo estado do espelho (`fimDoPeriodo` avançado pelo Stripe durante a pausa).
- **Superfície:**
  - **Admin**: as mesmas duas rotas de escrita (`/suspender`, `/reativar`), sem rota nova. A lista fechada das cinco
    leituras não muda. As rotas continuam atrás de `ensureAdmin` + 2FA + rate-limit do admin.
  - **Webhook de Billing** (público, assinado): um tipo de evento a mais, depois da verificação da assinatura e do
    ledger de idempotência que já existem, sem limitador novo. O `charges.retrieve` só roda para um evento
    verificado (cada um é uma chamada ao Stripe, e o ledger impede o replay).
  - Os e-mails saem por `EnviarEmailService` (teto por destino). O alerta tem dedupe próprio, e nenhuma superfície
    anônima dispara alerta a não ser o webhook **assinado**.

## Impacto por app

- **contracts:** `CategoriaSuspensao`, `SuspenderTenantInput`, `ResultadoCobrancaSuspensao`, `AlterarStatusTenantSaida
  .cobranca`, `TenantAdminDetalhe.cobranca.cobrancaPausada`, `categoria` no item da trilha.
- **api:** migration; `AplicarAssinaturaStripeService` (espelha `cobrancaPausada`); `ConvergirCobrancaDoTenantService`
  (novo); `AlterarStatusTenantService` (categoria, convergência, aviso); `AvisarStatusTenantService` (novo, e-mails);
  `montarEmailSuspensao`/`montarEmailReativacao`; `AlertarOperacaoService` (novo); `ProcessarEventoStripeService`
  (contestação, alerta de recusa); `ReconciliarAssinaturasService` + worker (passo de convergência, alertas); `env.ts`
  (duas envs + produção); `ConteudoNotificacao.responderPara` + `EmailCanal`; rotas do admin; `DetalharTenantService`;
  `ListarAuditoriaService`; docstrings e `--help`.
- **admin:** `MotivoModal` (categoria), `TenantDetalhePage` (botão, aviso, toast, "Cobrança pausada"),
  `ListaAuditoria` (categoria).
- **painel / agendar:** nada.

## Contratos de API envolvidos

- `POST /admin/tenants/:tenantId/suspender`, com corpo `SuspenderTenantInput = { motivo, categoria }` (estrito).
- `POST /admin/tenants/:tenantId/reativar`, com corpo `AlterarStatusTenantInput = { motivo }` (passa a estrito).
- Saída das duas: `AlterarStatusTenantSaida = { tenantId, status, semEfeito, cobranca }`, em que `cobranca` ∈
  `pausada | retomada | inalterada | sem_cobranca | pendente`.
- `GET /admin/tenants/:tenantId`: `cobranca.cobrancaPausada: boolean`.
- `GET /admin/auditoria`: `categoria: CategoriaSuspensao | null` em cada item.
- `POST /webhooks/stripe`: aceita `charge.dispute.created`.

## Notificações (WhatsApp / e-mail)

Três e-mails novos: suspensão e reativação (ao dono, D5/D6) e o alerta à operação (à SeabraTech, D7). Nenhum
WhatsApp.

## Riscos aceitos (regra do congelamento)

- **R-1, pausa e faturas abertas (média→aceita):** `pause_collection` vale para as faturas **novas**. Uma fatura de
  `past_due` já aberta continua no calendário de retentativa do Stripe. Suspender um inadimplente pode render uma
  última cobrança. É raro, e a anulação manual pelo Dashboard resolve.
- **R-2, corrida suspender→reativar:** duas convergências simultâneas podem deixar a pausa no estado anterior. A
  rodada seguinte converge (intervalo de `RECONCILIACAO_INTERVALO_MIN`). Sem trava nova.
- **R-3, pausa manual pelo Dashboard:** é desfeita pela convergência se o tenant está ativo. Está documentado. O
  dono da pausa é o `Tenant.status`.
- **R-4, teste corre durante a suspensão:** o tenant em teste suspenso perde os dias. Estender o teste exigiria um
  escritor de `trialEndsAt` fora do onboarding.
- **R-5, fraude suspensa para sempre:** a assinatura fica pausada indefinidamente no Stripe. Cancelar de vez é pelo
  Dashboard. Não há alavanca de "encerrar" no admin.
- **R-6, desfecho da contestação:** `closed` (ganha ou perdida) não é tratado. O Stripe manda o e-mail dele à conta, e
  o Dashboard mostra.
- **R-7, e-mail destacado sem retentativa:** se o SES falhar, o aviso de suspensão se perde (log `[aviso-conta]`). A
  fila com retentativa dos e-mails do núcleo é a fatia 1c (#146 — a referência dizia #126 por engano; corrigida em
  2026-11-10 na core/0037, que entregou a fila).
- **R-8, dedupe de 24 h por processo de Redis:** sem Redis não há dedupe, e o alerta vira log. Não é perda: nesse
  caso o próprio Redis fora já aparece por outros caminhos.

## Ajustes dos validadores (incorporados)

- **E1 do guard (média) — reativar no meio do ciclo não pode dar o resto do ciclo de graça.** Com `behavior: "void"`
  o Stripe anula a fatura do ciclo que começa durante a suspensão, e o `fimDoPeriodo` avança mesmo assim. Retomar
  só a pausa deixaria o lojista reativado usar até o fim daquele ciclo sem pagar (e repetir isso a cada ciclo). **Ao
  retomar**, se a `latest_invoice` da assinatura está `void` e o status é `active`/`past_due`, a mesma chamada manda
  `billing_cycle_anchor: "now"` com `proration_behavior: "none"`: um ciclo novo começa e é cobrado na reativação. Se a
  última fatura foi paga (suspensão e reativação dentro de um ciclo já pago), só a pausa é retirada e o ciclo segue.
  Nunca em `trialing`. O texto da reativação diz "a cobrança volta a partir de hoje". Decisão técnica coerente com a
  D1 ("o período suspenso não é cobrado") e registrada aqui para o Augusto ver no fecho.
- **C1 do critique / S1 do guard (média) — o dedupe não pode calar o alerta que falhou.** Falha de envio ou
  `"throttle"` ⇒ `devolver(chave)`. Para a **contestação** (evento único, com prazo) o alerta é **aguardado** dentro do
  webhook (`executeAguardando`): falha de envio propaga, a reivindicação do ledger é devolvida e o Stripe reentrega.
  Sem Redis o dedupe é pulado e o alerta sai mesmo assim (duplicata é melhor que silêncio). O e-mail de disputa do
  próprio Stripe à conta é a rede de segurança.
- **C2** — a convergência relê `sincronizadoEm` logo antes de aplicar e loga quando o aplicador não devolve `aplicado`.
- **C3** — assinatura morta ou `incomplete` com espelho `ativa`: a convergência **aplica** o objeto lido (o espelho
  sai da seleção) e devolve `sem_cobranca`. A varredura tem `orderBy: { tenantId: "asc" }`.
- **C5** — os testes HTTP do admin içam a chave do Stripe e espiam `subscriptions.retrieve/update`, como o
  `webhook.http.spec.ts`. Não dependem do `.env` da máquina.
- **C6** — `env.email.spec.ts` atualizado. `.env.example` **e** `.env.prod.example` documentam as duas envs, e o T-op
  vem antes do deploy (sem elas a api não sobe em produção).
- **C7** — as chamadas da convergência usam `timeout: 10_000` por requisição. Estourou ⇒ `pendente`.
- **C8** — o texto da suspensão diz "as cobranças ficam pausadas" (e não "nada é cobrado"), coerente com o R-1.
- **C9 / I2** — a alavanca passa a ler `Subscription`, a assinatura no Stripe e os `owner` **do tenant-alvo**, sem
  devolver nada disso ao admin além de `cobranca`. Isso fica declarado em `invariantes.md` §1, junto da varredura nova.
- **C10** — migration gerada com `migrate dev --create-only` (14 dígitos); a prop do modal é `aoConfirmar`; o
  exemplo de `curl` do `scripts/admin.ts` mostra `categoria`.
- **I1** — gate novo no T8: `core/admin` importa de `core/billing` **só** o `ConvergirCobrancaDoTenantService`.
- **I3** — o alerta não leva o **nome** do estabelecimento (texto do lojista), só o slug e ids, e nada do lojista
  no assunto.
- **I4** — a convergência recusa também `metadata.tenantId` divergente do tenant (como o `resolverAlvo`).
- **Rollback** — antes de reverter o código, retomar a pausa dos tenants que foram reativados nesse meio-tempo (a
  convergência deles já fez isso; o que sobra são os suspensos, cuja pausa é o estado certo).

Riscos aceitos acrescentados pelos validadores:

- **R-9 (C4)** — um tenant suspenso com espelho `trial`/`cancelada` e assinatura viva no Stripe (checkout perdido) não
  é selecionado pela convergência. Exige dois defeitos juntos.
- **R-10 (E2)** — ativo com a cobrança pausada quando a convergência falha sempre: o lojista usa sem pagar até
  alguém agir. O alerta `convergencia:*` sai uma vez por dia.
- **R-11 (S2)** — o orçamento de 50 alertas por janela pode cortar parte de uma onda; o excedente vira log.
- **R-12 (S3)** — se a pausa de um suspenso for tirada à mão no Dashboard **e** o webhook se perder, o espelho não vê
  (o rodízio pula suspensos). Exige duas falhas juntas.

## Riscos / questões em aberto

- Nenhuma decisão de produto pendente: D1 e D6 foram decididas pelo Augusto. D8 (contestação não corta sozinha) é
  recomendação técnica registrada aqui, e reverter custa uma linha (chamar a alavanca).

## Fecho da implementação (2026-10-11)

Branch `feat/0035-suspensao-pausa-cobranca-e-alertas`, a partir de `staging`. T1–T13 entregues. Suíte da api verde,
typecheck e lint limpos em contracts, api e admin.

- **Diferença declarada em relação ao §Ajustes (C1):** sem Redis, o alerta **não** sai "sem dedupe". O teto por destino
  do `EnviarEmailService` também depende do Redis, então sem ele nenhum e-mail do núcleo sai, e o alerta vira log
  (`[alerta-operacao] (sem Redis…)`). Isso vale também para a contestação: o webhook responde 200 e o e-mail de
  disputa do próprio Stripe é a rede (R-8). O critério de aceite 9 já dizia isso.
- **E1 — para o Augusto conferir no teste:** ao reativar com a última fatura **anulada** pela pausa, a cobrança de
  um ciclo novo sai **na hora** (`billing_cycle_anchor: "now"`, sem proração). Com a última fatura paga, só a pausa
  sai e o ciclo segue. O texto da reativação diz "a cobrança volta a partir de hoje".
- **T-op (antes do deploy, checklist do #118):**
  1. habilitar `charge.dispute.created` no endpoint de **Billing** do Stripe;
  2. configurar `SUPORTE_EMAIL` e `ALERTA_OPERACAO_EMAIL` (sem eles, a api não sobe em produção).
  No dev, os dois são opcionais. Sem eles, o aviso usa `suporte@aurea.app` e o alerta vai só ao log.
- **Teste funcional sugerido (browser + Stripe de teste):**
  - suspender um tenant pagante e conferir a assinatura pausada no Dashboard e o e-mail de suspensão;
  - reativar e conferir que a pausa foi removida e o e-mail de reativação chegou;
  - repetir a suspensão de um já suspenso e ver o toast "Cobrança pausada no Stripe" (o reparo);
  - rodar `stripe trigger charge.dispute.created` e ver o `[alerta-operacao]` no log.

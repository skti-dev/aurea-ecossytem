# [0013] Ressincronização da assinatura com o Stripe

- Status: concluída
- Tipo: correção
- Eixo: core
- Apps afetados: [x] api  [x] painel  [ ] agendar  [x] contracts  [ ] ui

> Fecha o **#31** (seção I, "Reconciliação por polling do Stripe"), adiado na 0005 sob a
> premissa de que seria "fundação para uma falha ainda não observada". **A falha foi
> observada** — em 2026-09-24, no `demo`. Esta spec existe porque o argumento do adiamento
> caiu, não porque mudamos de gosto.
>
> ⚠️ **Emendada duas vezes em 2026-09-24.** Depois do `critique.md` (NO-GO): o conserto da tela
> deixou de depender do campo novo (B1), a spec foi **fatiada em A/B/C**, e o argumento
> *"bastava cadastrar o endpoint"* passou a ser respondido em vez de ignorado. Depois do
> `invariantes-guard.md` (NO-GO em **duas** das três): o escopo por tenant passou a valer também
> no **gateway**, o desempate deixou de escolher no escuro, a **carve-out anônima** parou de
> poder ser mexida por um `GET` privado, e o rate-limit novo mudou de ordem para não fechar a
> porta do pagamento.

## Problema / motivação

### O que aconteceu (evidência, 2026-09-24)

O `demo` renovou no Stripe em 18/09 e o painel do lojista passou a dizer que o **teste** dele
tinha acabado. Apurado em banco e na conta do Stripe:

| | nosso banco | Stripe |
|---|---|---|
| status | `ativa` | `active` |
| `trialEndsAt` | `null` (nunca teve teste) | — |
| fim do período | **2026-09-18** 15:32Z | **2026-10-18** 15:32Z |
| `cancelaNoFimDoPeriodo` | `false` | `cancel_at_period_end: false`, `cancel_at: null` |
| `sincronizadoEm` | **2026-08-18** 19:58Z | — |

- tenant `demo` (ambiente de desenvolvimento). ⚠️ O `sub_…` e o `cus_…` do caso **não**
  entram aqui: identificador de gateway não mora em spec versionada, nem em corpo de PR.
  Quem os mostra é `ressincronizar diagnostico`, rodado por quem tem acesso ao ambiente;
- o ledger `stripe_webhook_events` **não tem uma linha sequer depois de 2026-08-18**;
- os eventos da renovação **existem na conta**: `customer.subscription.updated`
  (`evt_1UH7v7LDq3lIbTp5CcOqQVCq`) e `invoice.paid`, ambos 2026-09-18. Nunca foram entregues;
- `stripe.webhookEndpoints.list()` volta **vazio**: não há endpoint cadastrado na conta.

### Por que isso vira corte de acesso, e não só uma tela velha

`fimDoPeriodo` não é enfeite: é o **teto do acesso pago** (ajuste A1 da 0005). Com ele
congelado no passado, `derivarEstadoAssinatura` faz exatamente o que foi desenhado para fazer
— `ativa` + período vencido ⇒ `graca(fimDoPeriodo, …)` ⇒ `em_graca`, e `vencida` sete dias
depois (`packages/contracts/src/core/assinatura.ts`, ramo `ativa`).

⚠️ **A defesa correta amplifica a falha de sincronia.** O teto existe para impedir acesso
grátis eterno quando o Stripe para de falar; quando quem parou de falar foi o **nosso**
recebimento de eventos, o mesmo teto corta um cliente **pagante**. Não há como remover o teto
(ele mata um problema real) — o que falta é a outra metade: um caminho de verdade que não
dependa de entrega de evento.

### Por que a premissa do #31 caiu

O adiamento dizia: *"o Stripe reentrega por até 3 dias e o painel reconsulta no retorno do
checkout, então uma indisponibilidade curta se resolve sozinha"*. Três furos, e o terceiro é
o que vimos:

1. a reentrega de 3 dias só cobre indisponibilidade **curta**; acima disso o evento morre;
2. a reconsulta do painel (`useAssinaturaAguardandoPagamento`) só relê o **nosso** banco — ela
   não pergunta nada ao Stripe, então um webhook perdido a deixa girando contra dado velho;
3. **sem endpoint cadastrado o Stripe não enfileira nada.** Não há retentativa de 3 dias
   porque não houve primeira tentativa. É o caso do `demo`, e é o pior dos três: silencioso,
   permanente e invisível no dashboard de webhooks.

### ⚠️ "Mas bastava cadastrar o endpoint" — a objeção, respondida

É a objeção mais forte contra esta spec, e ela é meio verdadeira: **cadastrar o endpoint
corrige 100% da falha observada**, e dos três furos acima só o terceiro foi visto. Ignorá-la
deixaria a 0013 indistinguível da fundação que o #31 recusou ser. A resposta tem três partes:

1. **Um endpoint cadastrado não é uma garantia permanente.** Ele pode ser apagado, ter o
   segredo rotacionado, ou — e este é um mecanismo do produto, não hipótese — ser
   **desabilitado automaticamente pelo Stripe** depois de erros persistentes. Em nenhum desses
   casos nada nosso saberia. A diferença entre "a falha não vai se repetir" e "a falha não tem
   como ser detectada" é a única que importa aqui.
2. **O Stripe não reentrega retroativamente.** Cadastrar o endpoint hoje **não** conserta o
   `demo`: os eventos de 18/09 continuam perdidos. Sem um caminho de puxar a verdade, o
   conserto de um incidente já ocorrido é `UPDATE` à mão — que é o que a 0008 aboliu da
   operação.
3. **Por isso o fatiamento** (§Fatias): a fatia **A** (puxar sob demanda) e o cadastro do
   endpoint fecham o incidente e não são fundação para nada. A fatia **B** (reconciliação
   automática) é a que precisa se defender sozinha — e ela tem os números de A para isso.

### E o sistema não sabe que está cego

`sincronizadoEm` está parado há **37 dias** e nada olha para esse campo. Não existe alarme, log
ou tela que diga "não ouvimos o Stripe sobre este tenant desde agosto". A primeira notícia da
dessincronia é o lojista reclamando — ou nem isso, se ele desistir antes.

⚠️ E a cegueira **não é simétrica**. Um webhook perdido que *devolveria* acesso (renovação) tem
sintoma: o lojista reclama. Um webhook perdido que *cortaria* acesso (cancelamento no portal,
downgrade, `cancel_at` agendado) não tem sintoma nenhum — ninguém reclama de continuar usando
de graça. Qualquer desenho que só detecte o primeiro conserta a metade barulhenta e deixa a
silenciosa exatamente onde estava.

### Terceiro problema, independente: a tela fala de "teste" para quem pagou

`apps/painel/src/pages/AssinaturaPage.tsx` rotula `em_graca` como **"Seu teste terminou"**, e
`vencida` como *"Seu período de teste terminou."* Mas graça e vencimento têm **duas origens**: o
fim do teste (`trialEndsAt`) e o fim do período pago não renovado (`fimDoPeriodo`). Quem pagou
lê que o teste dele acabou.

A regra compartilhada está **certa** — `graca()` responde a mesma pergunta nos dois casos, e
foi decisão explícita da 0005 não ter duas constantes de tolerância. O que não pode ser
compartilhado é a **linguagem**.

⚠️ E a tela **não pode** derivar a origem de `trialEndsAt !== null`: o `consultorio-dentario-2`
está `ativa` **com** `trialEndsAt` preenchido (testou e depois assinou).

**E há um segundo defeito na mesma tela, de comportamento e não de texto:**
`mostrarPlanos = estado !== "ativa"` faz a vitrine de planos aparecer em `em_graca`, com um
botão de checkout por plano. Para quem tem assinatura **viva** no Stripe esse caminho está
fechado por construção — `CriarCheckoutSessionService.reusarCustomer` responde **409
`JA_ASSINADO`** quando encontra `active`/`trialing`/`past_due`/`incomplete` no customer, e está
certo (é a guarda contra cobrança duplicada). A tela oferece a saída que ela mesma recusa.

⚠️ **Mas o conserto óbvio erra para o outro lado, e essa foi a maior emenda desta spec.** Quem
está `encerrada` (pagou, cancelou, o período acabou) **não** tem assinatura viva: `cancelada`
vem de `canceled|unpaid|incomplete_expired|paused`, nenhum deles em `STATUS_VIVOS`. Para esse
lojista o checkout **funciona** — há teste afirmando isso (*"assinatura já cancelada no Stripe
não impede um novo checkout"* ⇒ 200, `cobranca.http.spec.ts`). Esconder a vitrine dele seria
trocar um 409 por um beco sem saída, em quem já provou que paga. O discriminador certo não é a
origem do prazo: é **"existe assinatura viva no gateway"**, e o contrato já o entrega em
`status` (`ativa` ⟺ o Stripe disse `active|trialing|past_due`).

## Fatias

Três problemas, uma pasta, **três entregas independentes**. O acoplamento entre elas é zero, e
o `critique.md` mostrou que tratá-las como um bloco só atrasa a única que já está pronta para ir.

| fatia | o que entrega | depende de | por que separada |
|---|---|---|---|
| **A — a verdade sob demanda** | ressincronizar UM tenant a partir do Stripe + endpoint permanente cadastrado | nada | fecha o incidente real; não é fundação para nada |
| **B — a verdade sozinha** | reconciliação periódica + disparada oportunista + observabilidade | A | é o #31 de verdade; precisa se defender com os números que A produz |
| **C — a tela conta a história certa** | origem do prazo no contrato, cópia por origem, vitrine pelo discriminador certo | **nada** | é bug de UI puro; pode ir primeiro |

Ordem recomendada: **C** (mais barata, conserta o que o lojista vê hoje) → **A** (fecha o
incidente) → **B** (com os números na mão). Cada fatia tem a própria Definition of Done em
`tasks.md`.

## Resultado esperado (critérios de aceite)

**Fatia A**
1. **Ressincronização sob demanda.** Existe um caminho operacional que lê o estado ATUAL de
   uma assinatura no Stripe e o grava no nosso banco, e esse caminho **reusa a escrita do
   webhook** — nenhuma segunda tradução Stripe→domínio nasce.
2. **Invariante 1 preservada no caminho novo.** Nenhuma ressincronização escreve em tenant que
   não seja o dono do `cus_…`/`sub_…` lido, e o alvo continua saindo do NOSSO banco.
3. **Nenhum evento legítimo é perdido pelo carimbo.** A ressincronização não pode fazer a
   guarda de ordem descartar um webhook que nasceu depois dela, nem apagar um aviso de
   cobrança verdadeiro que ainda está a caminho.
4. **O endpoint permanente do Stripe vira configuração documentada**, e o comando de
   diagnóstico distingue "não há endpoint" de "não consegui conferir".
5. **A ferramenta é de operação, não de desenvolvimento.** O script que roda contra produção
   não é o mesmo que se autodeclara de dev e bloqueia banco não-local.

**Fatia B**
6. **Reconciliação automática nos dois sentidos.** Uma assinatura que perdeu eventos volta ao
   estado correto sem intervenção humana — **inclusive quando o evento perdido CORTARIA
   acesso** (cancelamento, downgrade, `cancel_at`), que é o caso sem sintoma.
7. **A tela para de contar a história errada rápido.** O prazo é medido sobre a **tela**, não
   sobre o corte: os 7 dias de graça dão folga enorme para o corte, mas o pagante lê "Seu teste
   terminou" desde o minuto 1. Alvo declarado em `plan.md`.
8. **O lojista que acabou de pagar não fica no paywall.** Se o `checkout.session.completed` não
   chegar, a própria tela de assinatura resolve.
9. **A dessincronia é observável, e o sinal roda periodicamente** — não uma vez no arranque de
   um processo que fica dias no ar.
10. **A reconciliação não vira amplificador.** Nem contra o Stripe (teto, cooldown carimbado
    mesmo no erro, rate-limit na rota que passou a ter custo), nem contra o produto (o caminho
    quente de entitlement não ganha chamada de rede).
11. **`pagamentoPendente` reconcilia sem apagar verdade.** A ressincronização pode **ligar** o
    aviso, nunca desligá-lo à revelia de um evento que ainda está a caminho.

**Fatia C**
12. **A tela nunca diz "teste" para quem não estava em teste.**
13. **A tela não oferece caminho que ela mesma recusa — nem esconde o caminho que funciona.**
    Vitrine visível ⟺ o checkout aceitaria.
14. **Os dois cenários novos são montáveis à mão**, senão ninguém consegue validar 12 e 13.

## Escopo

- **Dentro:** as três fatias acima, detalhadas em `plan.md`.
- **Fora:**
  - **ação pela área administrativa.** ⚠️ A 0008 diz, literalmente: *"Não existe caminho por
    onde o admin conceda entitlement: escrever em `Subscription` está **fora** desta spec
    (§Escopo)"*, e o motivo declarado é *"colide com a 0005: a assinatura é espelho do Stripe,
    e escrever nela por fora cria um **segundo dono do estado** que o próximo webhook
    sobrescreve. **Precisa de desenho próprio**"*.
    ⚠️ **Esse motivo se inverte numa ressincronização** — ela não cria segundo dono, ela
    reafirma que o dono é o Stripe. Ou seja: a porta não está fechada, está *sem desenho*. A
    0013 continua fora dela por **custo e foco**, não porque seria ilegítima — e registra a
    dívida no roadmap em vez de deixá-la implícita. Nota: a **leitura** (idade do
    `reconciliadoEm`, silêncio do ledger) nunca foi proibida pela 0008 nem pelo
    `routes.gate.spec.ts`, que só barra `update|create|upsert|delete`;
  - chargeback (**#29**), purga do ledger (**#30**) e suspensão que não interrompe a cobrança
    (**#47**) — vizinhos, não são isto (mas ver §Roadmap abaixo: dois deles saem daqui com um
    requisito novo);
  - proration (**#32**) e qualquer mudança na regra de graça/teto: a **regra** da 0004/0005 não
    muda nesta spec, só passa a receber dado verdadeiro.

## Invariantes (obrigatório — ver system/invariantes.md)

- **Isolamento por tenant.** Nenhuma disparada aceita identificador do Stripe vindo de fora.
  *Sob demanda/varredura*: parte de uma linha `Subscription` nossa, que já é
  `(tenantId, moduleKey)`. *Oportunista*: dentro de `GET /assinatura`, atrás de
  `ensureAuthenticated → withTenant`. *Escrita*: sempre pela PK composta.
  ⚠️ A conferência cruzada do webhook (`metadata.tenantId` divergente ⇒ **recusa**, nunca
  "correção") tem análogo obrigatório aqui: o objeto que volta do Stripe é externo e pode
  apontar para outro customer — e o `stripeSubscriptionId` do nosso banco, embora nosso, foi
  escrito a partir de um objeto externo.
  ⚠️ **O escopo vale no GATEWAY, não só no Postgres** (achado do `invariantes-guard`): sem
  `stripeCustomerId`, `subscriptions.list` volta **sem filtro nenhum** — uma listagem sem escopo é
  a mesma consulta que a invariante proíbe, só que do outro lado da borda. O caminho para antes
  de chamar.
  ⚠️ **Duas exceções declaradas, não descobertas:** a varredura lê `findMany` **sem `tenantId`**
  (é o terceiro leitor cross-tenant do sistema, depois de `StripeWebhookEvent` e do admin), e
  roda **fora do HTTP**, onde não existe `withTenant` — por isso passa por `TenantAtivoService`,
  que é a decisão já registrada da casa para o worker de notificação.
  ⚠️ E a 0013 **acrescenta um gate** que faltava antes dela: a allowlist de quem escreve em
  `Subscription`, cobrindo `src/` **e `scripts/`** (hoje a única varredura desse tipo olha só
  `src/core/admin/`).
- **Entitlement.** Esta feature **escreve** o entitlement, não o consome — mesma posição do
  webhook e das rotas de cobrança. Nenhuma exceção nova a `ensureEntitlement`: a única rota
  tocada (`GET /assinatura`) já é a 3ª exceção declarada, pelo mesmo motivo (precisa responder
  com acesso VENCIDO). ⚠️ Nenhum caminho daqui concede acesso por conta própria: `status` só
  vira `ativa` se o Stripe disser, e `suspensa` continua inalcançável pelo gateway.
- **Superfície.** Nenhuma rota anônima nova; o webhook público não muda.
  ⚠️ **Mas a superfície anônima é alcançada INDIRETAMENTE, e foi preciso fechar isso.**
  `fimDoPeriodo` é a **âncora da carve-out** — o que mantém no ar, por até 90 dias, o lembrete
  de reserva e o link de self-service que o consumidor-final já recebeu. Uma ressincronização
  que escolhesse uma assinatura **morta** (`canceled`/`unpaid`) gravaria uma âncora velha e, com
  isso, **reabriria ou fecharia rotas anônimas a partir de um `GET` privado do lojista**. O ramo
  de busca só aceita assinatura viva.
  O resto do endurecimento é de **custo e disparada**, e a 0013 o trata como invariante 3 de
  fato: teto por rodada, cooldown carimbado **mesmo quando a chamada falha**, rate-limit na rota
  que passou a ter custo — **por tenant e depois da sessão**, senão um lojista fecharia a porta
  de pagamento de outro —, fail-open, e proibição explícita de encostar em
  `EntitlementsService.assertAtiva`.

## Impacto por app

- **api:** extração do caminho de escrita do webhook; ressincronização; varredura e worker;
  scripts; observabilidade; testes. ⚠️ Inclui **acrescentar** cobertura a
  `webhook.http.spec.ts` *antes* da extração — três comportamentos de `daAssinatura` hoje não
  têm teste nenhum, e sem eles "a suíte continua verde" não prova coisa alguma.
- **painel:** cópia por origem do prazo; vitrine pelo discriminador certo; a faixa de aviso
  precisa de conferência real (ela tem três ramos, e o de cobrança falhada tem precedência).
- **agendar:** nenhum.
- **contracts (@aurea/contracts):** `SituacaoAssinatura`/`AssinaturaPainel` ganham a **origem do
  prazo** — só para a **cópia**. Nada de comportamento depende dela (emenda B1).

## Contratos de API envolvidos

- `GET /assinatura` → `AssinaturaPainel` **+ `origemDoPrazo`**. ⚠️ Campo novo na borda quebra
  `assinatura.http.spec.ts` **de propósito** — a lista fechada de chaves é a guarda de exposição
  mínima, e acrescentar ali é decisão consciente com justificativa no comentário, como no
  precedente do `planoPretendido`.
- Sem rota nova. Se a implementação concluir que um botão explícito de "atualizar" é necessário,
  ele nasce em `subscriptionsRoutes` com rate-limit — nunca no admin.

## Notificações (WhatsApp / e-mail)

Nenhuma nova. ⚠️ Registrado como **item de roadmap a criar** (não como nota em prosa): ninguém é
avisado quando o acesso de um pagante está prestes a cair por dessincronia.

## Roadmap — o que esta spec obriga a anotar

- **#30 (purga do ledger)** ganha requisito novo: a 0013 promove `max(recebidoEm)` de
  `stripe_webhook_events` a **sinal de saúde**, então a purga não pode esvaziar a tabela sem
  quebrar o alarme de silêncio;
- **#29 (chargeback)** encolhe de graça — o rodízio pega a mudança de status sem precisar de
  `charge.dispute.created`;
- **novo item:** ressincronizar/agir sobre assinatura pela **área administrativa** (o §Fora
  explica por que ficou fora, e é dívida — o caminho de hoje é um script);
- **novo item:** avisar a SeabraTech quando um pagante está prestes a ser cortado.

## Riscos / questões em aberto

1. **Latência e custo no caminho da tela** (fatia B). Mitigação obrigatória: predicado,
   cooldown **carimbado antes da chamada**, teto de tempo, fail-open, rate-limit no `GET`.
   ⚠️ Não pode encostar em `assertAtiva`.
2. **O carimbo de ordem não tem evento.** Ver `plan.md` §A.3 — a escolha e as três armadilhas
   (resolução de segundos, corrida durante a própria viagem do `retrieve`, relógios diferentes).
3. **Redis é opcional.** ⚠️ Correção de fato: `BullMqFilaNotificacoes.enfileirar` **propaga** o
   erro; o fail-open é de cada **chamador**. Logo, registrar um job repetível no boot sem
   `try/catch` derruba o arranque sem Redis. E sem Redis a reconciliação não existe — em
   silêncio, que é o defeito desta spec um nível acima. Defesas: aviso de boot que inclui
   **Redis inalcançável**, e script para rodar a varredura fora do processo.
4. **A causa raiz não é código.** Endpoint ausente é configuração; o código só denuncia. ⚠️ E a
   denúncia tem um modo de falha próprio: com chave restrita, `webhookEndpoints.list()` devolve
   erro ou vazio, e "vazio" é indistinguível do sintoma. O diagnóstico precisa separar os dois.
5. **P9 não verificada:** *"o portal do Stripe reativa assinatura encerrada"*. Nada no repo
   sustenta — `CriarPortalSessionService` cria a sessão sem `configuration`/`flow_data`. A
   emenda B1 fez a tela **deixar de depender disso**; fica como conferência a fazer na conta.
6. **Estado do `demo` hoje.** Em graça, com corte previsto para **2026-09-25**. A fatia A o
   destrava, e é também o melhor teste dela.

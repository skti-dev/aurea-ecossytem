# [0020] Conta de recebimento: o lojista conecta o Stripe para receber dos clientes

- Status: concluída (mergeada em staging em 2026-09-25; teste funcional do Augusto: conta de teste conectada pelo cadastro hospedado. Ajustes do teste registrados no `tasks.md`)
- Tipo: feature
- Eixo: core
- Apps afetados: [x] api  [x] painel  [ ] agendar  [x] contracts  [ ] ui
- Origem: épico **#18** do `specs/system/roadmap.md` (seção G), fatia **1 de 3** (**18a**).

## Problema / motivação

Hoje o consumidor-final reserva e paga no local, e o Aurea não participa do dinheiro. O #18 quer
que ele possa **pagar no ato da reserva**, com o dinheiro indo para o estabelecimento e **1%** para
a SeabraTech. Isso é **Stripe Connect**, um produto diferente do Billing da 0005: lá a SeabraTech
**cobra** o lojista; aqui o lojista **recebe** do cliente dele, e a SeabraTech fica com uma fração.

Antes de qualquer cobrança existir, o lojista precisa de uma **conta de recebimento**: uma conta
Stripe conectada à plataforma, com identidade verificada e conta bancária para os repasses. Esse
cadastro é do Stripe (KYC, documentos, dados bancários), leva dias em alguns casos e pode voltar a
pedir coisas depois de aprovado. Sem ele, a fatia de cobrança não tem para onde mandar o dinheiro.

Esta spec entrega **só isso**: conectar, acompanhar o estado do cadastro e manter esse estado
verdadeiro no nosso banco. Nenhum centavo se move aqui.

## O épico #18: eixo e fatiamento (decisão do kickoff de 2026-09-25)

### Não é um módulo novo

O roadmap anotou *"Eixo: module novo (pagamentos)"*. A investigação derrubou essa anotação:

1. **Módulo, no Aurea, é produto assinável**: tem `ModuleKey`, `Subscription` própria e planos
   próprios no Stripe Billing (0005, `PlanoCatalog` por `moduleKey`). Um módulo "pagamentos" exigiria
   a cobrança por múltiplos módulos, que a 0005 declarou **fora** (*"v1 tem um módulo"*), e uma
   segunda assinatura por tenant para um recurso que **já é remunerado pelo 1%** (decisão D7).
2. **Pagamento não tem uso sozinho.** Não existe o que pagar sem uma `Reserva`: o valor vem do
   serviço e das opções (0025), o prazo de reembolso vem do horário, e o cancelamento é do
   agendamento. Cobrança e reembolso são regra **do agendamento**.
3. **Mas a conta de recebimento não é do agendamento.** Ela é do **estabelecimento**, como o
   `stripeCustomerId` da 0005 é do `Tenant`. Um segundo módulo que venda algo usaria a mesma conta.

Logo, o épico atravessa dois eixos, e cada fatia fica no seu:

| Fatia | Spec | Eixo | O que entrega |
|---|---|---|---|
| **18a** | **core/0020 (esta)** | core | conectar a conta Stripe do lojista, acompanhar o cadastro, estado verdadeiro no banco (webhook Connect + releitura sob demanda). Nenhum dinheiro se move. |
| 18b | agendamento/0029 (futura) | module:agendamento | cobrar na reserva: configuração (desligado / opcional / obrigatório), taxa calculada no servidor por meio, página de pagamento hospedada, confirmação por webhook, horário seguro enquanto paga. **Reserva paga cancelada pelo lojista ⇒ reembolso integral automático**; pelo cliente, bloqueada até a 18c. |
| 18c | agendamento/0030 (futura) | module:agendamento | reembolso pelo prazo do lojista quando o cliente cancela, estado do pagamento no painel, contestação (chargeback) visível. |

⚠️ **18b não vai para produção sem a regra de cancelamento dela.** Uma reserva paga cancelada pelo
link de hoje (`CancelarReservaPorTokenService`, sem noção de dinheiro) seria dinheiro retido sem
caminho de volta. Por isso a 18b já nasce com a trava descrita na tabela, e a 18c só acrescenta o
reembolso automático do lado do cliente.

**"Opcional por estabelecimento (entitlement)"**, como o roadmap pediu, fica assim:
- o **portão de módulo** continua sendo `ensureEntitlement("agendamento")` nas rotas da 18b;
- o **opcional** é o lojista ligar a cobrança na configuração **e** ter uma conta de recebimento
  com `podeCobrar` (o predicado desta spec). Sem conta ativa, a opção nem aparece como ligável;
- **nenhuma** `ModuleKey` nova e nenhum plano novo (D7).

## Decisões de produto (do Augusto, no kickoff de 2026-09-25)

Valem para o épico inteiro; as marcadas com a fatia só se aplicam lá.

- **D1. O lojista é o vendedor oficial.** Conta Stripe **completa** do lojista (painel próprio em
  `dashboard.stripe.com`), **cobrança direta** na conta dele. Tarifa do Stripe, estorno e chargeback
  são do lojista; o risco de saldo negativo é do Stripe. A SeabraTech recebe só a tarifa de
  plataforma e não tem custo fixo por conta. É o modelo que o Stripe recomenda para SaaS.
  ➜ **Consequência nesta spec:** o tipo de painel da conta é **imutável** depois de criada (docs do
  Stripe), então a escolha precisa estar certa na 18a.
- **D2. O cliente final paga as taxas, calculadas pelo meio escolhido** (18b). Preço do serviço +
  uma linha "taxa de pagamento online" que cobre a tarifa do Stripe daquele meio e o 1%. O lojista
  recebe o preço cheio. Diferenciar preço por meio de pagamento é permitido (Lei 13.455/2017).
- **D3. Cartão e Pix** (18b). O Pix não tem pré-autorização nem captura posterior, e aceita no
  máximo R$ 3.000 por transação.
- **D4. O lojista escolhe se o pagamento é obrigatório** ou se o cliente escolhe entre pagar agora
  ou no local (18b).
- **D5. Valor integral** na v1; sinal fica para depois, se houver demanda (18b).
- **D6. Reembolso pelo prazo do lojista** (18c): dentro do prazo, o valor do serviço volta
  automaticamente; a taxa de pagamento online não volta. Cancelamento **pelo lojista** reembolsa
  sempre, integralmente (esta parte entra já na 18b).
- **D7. Disponível em todos os planos.** A SeabraTech já ganha por transação; travar por plano
  reduziria o volume.
- **D8. A conta Stripe da plataforma é brasileira** (confirmado pelo Augusto). É premissa dura: uma
  plataforma de fora do Brasil **não pode** cobrar tarifa de contas conectadas brasileiras (docs do
  Stripe).

## Resultado esperado (critérios de aceite)

**A) Conectar**

1. O **dono** (`owner`) vê, no painel, uma tela **Recebimentos** com o estado da conta de recebimento
   e um botão que o leva ao cadastro **hospedado pelo Stripe**.
2. A primeira ida ao cadastro **cria** a conta conectada no Stripe (país Brasil, painel Stripe
   completo, tarifas pagas pela conta, perdas com o Stripe, cadastro coletado pelo Stripe) e grava o
   vínculo no nosso banco. Da segunda em diante, **reusa**: nunca nascem duas contas para o mesmo
   estabelecimento, nem com dois cliques simultâneos.
3. O link de cadastro é **gerado na hora e nunca guardado** (ele expira em minutos). Voltar do Stripe
   traz o dono de volta à tela, e a **primeira leitura depois da volta relê a conta no Stripe**, sem
   depender de o webhook já ter chegado e sem cair no cooldown (o `POST` que gerou o link libera a
   próxima releitura no servidor; o cliente não tem como "forçar"). A tela nunca afirma "está
   atualizado": ela diz **"atualizado em …"**, porque a releitura é fail-open. Se a volta cair em
   "em análise" ou "cadastro pendente", a tela reconsulta o nosso banco por um minuto, no molde do
   retorno do checkout da 0005, para pegar o webhook que chega segundos depois.
4. Link vencido (o Stripe manda de volta para a `refresh_url`) ⇒ a tela mostra "o link expirou" e o
   botão "Continuar cadastro". **Não** gera um novo link sozinha: um redirecionamento automático em
   laço seria um amplificador contra o Stripe.
5. `admin` e `operador` **não** conectam nem veem o botão, nem o link para o Stripe: dinheiro é
   decisão do dono, e só ele tem login no Stripe da conta. A leitura do **estado** fica aberta a todos
   os papéis, porque o operador vai ver "pagamento online indisponível" na 18b e precisa entender por
   quê. Os **detalhes** (repasses, pendências, prazo, Pix) saem **só para o dono**: são o estado de
   verificação financeira do titular (exposição mínima).
5b. **A 18a não promete o que ainda não existe.** As entradas da tela (card em Configurações e link na
   Assinatura) dizem que a cobrança na reserva chega **em breve**. A recomendação registrada no
   roadmap é **liberar a 18a para os lojistas junto com a 18b**: sozinha, ela pede um cadastro no
   Stripe (identidade e banco, às vezes dias) que ainda não serve para nada. Como não há pipeline de
   deploy (context-map §7), "liberar" é decisão de merge em `main`, e fica com o Augusto.

**B) O estado é verdadeiro**

6. O estado exibido é um de: **não conectada**, **cadastro pendente**, **em análise**, **ativa**,
   **com pendências** (o Stripe pediu algo e a conta está limitada), **recusada** (o Stripe recusou a
   conta; não há o que preencher, só falar com o suporte do Stripe) e **desconectada**. A tradução
   dos campos do Stripe para esse estado é **uma função pura** em `@aurea/contracts`, como
   `derivarEstadoAssinatura` na 0004. A api e o painel usam a mesma.
7. Existe **um predicado só**, `podeCobrar`, que a 18b vai consumir para decidir se a cobrança pode
   ser ligada. Ele é verdadeiro só com a conta **ativa**, ou seja, com cobranças habilitadas pelo
   Stripe. ⚠️ **Não é entitlement** e não o substitui: o docstring dele diz isso, e a 18b herda como
   requisito um gate estrutural e um teste HTTP "conta ativa + assinatura vencida ⇒ 402".
8. Mudança de estado feita pelo Stripe (aprovação, pedido de documento, restrição) chega **por
   webhook Connect**, num endpoint **próprio**, com segredo próprio.
9. **O webhook nunca é a única fonte** (lição da 0013): a tela relê a conta no Stripe quando o estado
   não é "ativa" ou quando a última leitura está velha, com cooldown carimbado **antes** da chamada,
   teto de tempo e **fail-open** (se o Stripe não responder, mostra o último estado conhecido e a
   data dele).
10. O webhook e a releitura escrevem pelo **mesmo** caminho (um escritor só), e esse caminho **relê a
    conta no Stripe** em vez de confiar no corpo do evento. Duas releituras simultâneas não se
    desfazem: cada escrita leva o **carimbo de tempo da resposta do Stripe** (o mesmo mecanismo da
    0013), e uma resposta mais velha não sobrescreve uma mais nova.
11. Se o lojista **desconectar** a plataforma pelo painel do Stripe, o estado vira **desconectada**,
    `podeCobrar` fica falso e a tela oferece conectar de novo (que cria uma conta nova: a antiga não
    é mais alcançável pela plataforma). ⚠️ **Isso vale também sem o evento** (ajuste do `critique.md`,
    o único bloqueante): se o `account.application.deauthorized` se perder — o cenário exato do
    incidente da 0013 —, a releitura recebe do Stripe o erro de acesso revogado. Nesse caso a api
    **confirma que a chave consegue ler contas conectadas** (a mesma permissão que falhou) e, se
    confirmar, marca a conta como **sem acesso**, que o lojista vê como "desconectada". Essa marca é
    **reversível**: a conta continua sendo relida, e a primeira leitura que der certo a desfaz. Uma
    chave restrita mal configurada não desconecta ninguém de vez. Só o evento assinado de desconexão
    é terminal, e trocar a conta por uma nova exige a ação do dono e **mais uma** confirmação. Sem este
    ramo, o dono ficaria preso em "ativa", recebendo `409` ao tentar reconectar, sem saída que não
    fosse `UPDATE` no banco. (Revisão 3: a revisão 2 confirmava pela conta da plataforma e marcava de
    forma terminal; os dois validadores derrubaram.)
12. A tela mostra se o **Pix** está ativo na conta. Em conta com painel Stripe completo quem ativa o
    Pix é o próprio lojista, no Stripe (docs), então a tela diz onde fazer isso. A 18b usa essa
    informação para oferecer ou não o Pix.

**C) Nada disso abre a superfície pública**

13. O webhook Connect verifica a **assinatura criptográfica** de todo request com
    `STRIPE_CONNECT_WEBHOOK_SECRET`. Sem assinatura válida ⇒ `400`, sem tocar no banco. Sem o segredo
    configurado ⇒ `503`, nunca aceitar sem verificar.
14. O estabelecimento do evento é resolvido **no nosso banco** pelo `event.account` (o `acct_…`),
    nunca por metadata ou por outro campo do corpo. O objeto relido do Stripe precisa ter o **mesmo**
    `id` do `event.account`; divergência ⇒ recusa e registro, nunca "correção".
15. O webhook tem rate-limit por IP, teto de corpo, idempotência pelo `event.id` garantida pelo banco,
    resposta sempre `{ recebido: true }` e nenhum payload persistido.
16. O webhook Connect **não** grava no ledger da 0005 (`stripe_webhook_events`): a 0013 usa a última
    linha daquela tabela como **sinal de saúde do Billing**, e eventos de Connect mascarariam um
    silêncio real do Billing.
16b. **E o webhook do Billing passa a ignorar evento de conta conectada** (reforço do
    `invariantes-guard`). No dev, `stripe listen --forward-connect-to` assina os dois fluxos com o
    **mesmo** segredo, então um evento Connect pode chegar a `/webhooks/stripe` com assinatura
    válida. Hoje isso é inofensivo (o `cus_…` de uma conta conectada não é nosso e dá `sem_tenant`),
    mas na 18b vão existir `checkout.session.completed` de conta conectada. Regra: evento com
    `event.account` preenchido ⇒ `ignorado` no Billing, antes de qualquer leitura. É a regra espelhada
    do Connect, que recusa evento **sem** `account`.

**D) Operação**

17. Sem as credenciais do Stripe, a api **sobe**. A leitura do estado continua respondendo (mostra o
    último estado conhecido, ou "não conectada"), e só o botão de cadastro recusa, com erro claro
    (fail-closed da casa). Sem o segredo do webhook Connect, a api avisa no boot, e a tela continua
    funcionando pela releitura.
18. O `.env.example` documenta o que o Augusto precisa configurar no Stripe: ativar o Connect na
    conta da plataforma, o perfil da plataforma, a marca do cadastro hospedado e o endpoint de
    webhook **de contas conectadas** com os eventos listados no `plan.md`. E lembra que, atrás do
    túnel, o rate-limit por IP do webhook depende de `TRUST_PROXY=1` (memória do projeto).

## Escopo

- **Dentro:** modelo `ContaRecebimento` (1 por tenant) · ledger próprio do webhook Connect · função
  pura de estado + `podeCobrar` em `@aurea/contracts` · `GET /recebimentos` (qualquer papel) e
  `POST /recebimentos/cadastro` (só o dono) · releitura sob demanda com cooldown · webhook Connect
  (`/webhooks/stripe-connect`) com os eventos de conta · um escritor só para a conta + gate que o
  trava · tela **Recebimentos** no painel com os seis estados · envs e documentação · testes.
- **Fora:**
  - **qualquer cobrança, taxa ou reembolso** — 18b e 18c;
  - **cadastro embutido** (componentes do Connect dentro do painel): o hospedado pelo Stripe é o
    caminho rápido e sem superfície nova; revisitar se a desistência no cadastro for alta;
  - **vincular uma conta Stripe que o lojista já tem** (OAuth do Connect): a v1 cria uma conta nova.
    Registrar como item de roadmap;
  - **Accounts v2 da API do Stripe**: a v1 com propriedades de controlador está estável, é suportada
    pelo SDK fixado (`stripe@22.5`, versão `2026-07-29.dahlia`) e cobre o modelo D1 inteiro. Ver o
    risco 4;
  - **conta de recebimento na área administrativa**: a 0008 é uma lista fechada de cinco leituras, e
    acrescentar uma sexta é decisão própria. Registrar como item de roadmap;
  - **e-mail nosso** sobre o estado da conta: o Stripe já avisa o titular da conta sobre pendências.

## Invariantes (obrigatório — ver system/invariantes.md)

### 1. Isolamento por tenant

- **Rotas privadas:** `ensureAuthenticated → withTenant`, então o tenant vem do usuário autenticado.
  A `ContaRecebimento` é lida e escrita pela PK `tenantId`. Nenhuma rota aceita `acct_…` do cliente.
- **Webhook:** o tenant sai de `ContaRecebimento.findUnique({ stripeContaId: event.account })`, no
  nosso banco. Um `acct_…` desconhecido ⇒ registra `sem_conta` e responde 200, sem escrever nada.
  O objeto relido do Stripe precisa ter `id === event.account` (cláusula 14).
- **O escopo vale no gateway também** (lição da 0013): toda chamada ao Stripe desta spec leva um
  `acct_…` que saiu do **nosso** banco, e a criação da conta é a única chamada sem ele, com
  `metadata.tenantId` e chave de idempotência derivada do tenant.
- `stripeContaId` é `@unique`: uma conta Stripe não pode apontar para dois estabelecimentos.
- **Ledger do webhook Connect** (`StripeConnectEvento`): é ledger de plataforma, como o da 0005, com
  `tenantId` **opcional** só para auditoria e **nunca** usado para escopar consulta. É a mesma exceção
  deliberada da 0005, repetida, não uma nova.

### 2. Entitlement

- **Nenhuma rota desta spec é rota de módulo**, então nenhuma passa por `ensureEntitlement`, como
  `/assinatura` e `/estabelecimento`. A conta é do estabelecimento, não de um módulo, e ela sozinha
  não serve nenhum recurso: não cobra, não mostra dado de consumidor.
- Consequência aceita e declarada: um estabelecimento com a assinatura vencida **consegue** conectar
  e acompanhar a conta. Não há dano, porque cobrar (18b) continua atrás de
  `ensureEntitlement("agendamento")`. E há ganho: quem vai reativar a assinatura não perde o cadastro
  do Stripe, que pode levar dias.
- **Tenant suspenso** continua barrado pelo `withTenant` (`404`), como toda rota privada.
- `podeCobrar` **não** substitui o entitlement na 18b: são dois portões, e os dois precisam passar.

### 3. Superfície pública endurecida

A única superfície anônima nova é o **webhook Connect**. Ele recebe o tratamento do webhook da 0005,
camada por camada: rate-limit por IP antes de tudo, `express.raw` com teto de 1 MB montado antes do
`express.json`, assinatura verificada **antes** de qualquer acesso ao banco, idempotência pela PK do
ledger, resposta fixa, nenhum payload persistido e nenhuma rota de leitura. O gate estrutural da 0005
(`webhookRoutes.gate.spec.ts`) ganha um irmão para o router novo.

⚠️ **Dois cuidados que o webhook da 0005 não tinha:**
- **o caminho não pode colidir** com `/webhooks/stripe`. O `app.use` do Express casa por segmento
  (`/webhooks/stripe` **não** casa `/webhooks/stripe-connect`), e isso fica provado por teste, porque
  errar aqui mandaria eventos Connect para o verificador errado (400 em tudo) ou o contrário;
- **o `event.account` é campo do corpo.** Ele só é confiável porque a assinatura já foi verificada
  com o segredo do endpoint **de contas conectadas**. O segredo do Billing não pode validar evento
  Connect, nem o contrário: são duas envs, e o teste afirma que um evento assinado com o segredo
  errado é recusado.

Nada muda no `agendar`.

## Impacto por app

- **api:** migration (`conta_recebimento`, `stripe_connect_eventos`) · `core/recebimentos/` (rotas,
  serviços, rate-limits, e o webhook Connect em `core/recebimentos/webhookRoutes.ts` + processador) ·
  regra `event.account ⇒ ignorado` no processador do Billing (16b) · montagem no
  `app.ts` · envs · aviso no boot · gate do escritor único e gate do router do webhook · testes.
- **painel:** página **Recebimentos** (fora do paywall, como `/assinatura`). ⚠️ *Com aba própria desde o
  teste funcional (pedido do Augusto); o texto original abaixo dizia "sem aba":* **sem aba nova** no menu,
  que no celular já tem sete colunas. Entra por um card em **Configurações do agendamento** (onde a
  chave da 18b vai morar) e por um link na tela de **Assinatura**. Botão só para o dono, retorno do
  cadastro (`?cadastro=retorno|expirado`), seis estados com linguagem leiga.
- **agendar:** nenhum.
- **contracts:** `EstadoContaRecebimento`, `derivarEstadoContaRecebimento`, `podeCobrar`,
  `ContaRecebimentoPainel`, `SessaoCadastroRecebimento`.

## Contratos de API envolvidos

- **Novo:** `GET /recebimentos` → `ContaRecebimentoPainel`. Privada, qualquer papel.
- **Novo:** `POST /recebimentos/cadastro` → `SessaoCadastroRecebimento` (`{ url }`). Privada, só `owner`.
  `409 CONTA_JA_ATIVA` quando não há nada a preencher (a tela manda para o painel do Stripe).
- **Novo:** `POST /webhooks/stripe-connect` → `{ recebido: true }`. Pública, anônima, autenticada por
  assinatura.

## Notificações (WhatsApp / e-mail)

Nenhuma nossa. O Stripe avisa o titular da conta sobre pendências de cadastro, por e-mail, com a
marca da plataforma configurada no dashboard.

## Riscos / questões em aberto

1. **Cadastro abandonado.** O lojista pode sair no meio do cadastro do Stripe. A conta fica criada e
   parada. Não custa nada à SeabraTech no modelo D1 (sem tarifa por conta ativa), e a tela mostra
   "cadastro pendente" com o botão para continuar.
2. **Conta criada no Stripe, gravação no banco falha.** A conta fica órfã do nosso lado. Mitigação:
   chave de idempotência derivada do tenant (a repetição em 24 h devolve a **mesma** conta) e
   `metadata.tenantId` na conta, para achar órfãs pelo dashboard. Depois de 24 h, a nova tentativa
   cria uma segunda conta; é o custo aceito, e ela fica inerte.
3. **Pix depende de uma ação do lojista no Stripe** (conta com painel completo). A tela explica; a 18b
   oferece só cartão enquanto o Pix não estiver ativo.
4. **Accounts v1 × v2.** O Stripe recomenda v2 para plataformas novas. Ficamos na v1 porque ela está
   estável, é a que o SDK fixado suporta sem versão de prévia e cobre D1 (conta com painel completo,
   tarifas pela conta, perdas com o Stripe). O Stripe permite migrar contas v1 para v2 depois. Não é
   dívida escondida: fica registrada aqui e no roadmap.
5. **Endpoint de webhook Connect não cadastrado** repete o incidente da 0013. Mitigado por
   construção (a tela relê sob demanda, critério 9, **incluindo a desconexão**, critério 11) e pelo
   aviso no boot. Mesmo sem nenhum evento, o estado se corrige na primeira vez que o dono abre a tela.
   ⚠️ A primeira versão desta spec prometia isso e não cumpria para a desconexão; o `critique.md`
   derrubou (NO-GO) e o critério 11 foi emendado.
6. **Sem pipeline de deploy** (context-map §7). A migration é aditiva (duas tabelas novas), e a api
   sobe sem as envs novas.
7. **Premissa D8** (plataforma brasileira) foi confirmada pelo Augusto e não é verificável pelo
   repositório. O `plan.md` a registra como premissa de configuração.

## Emendas (2026-09-25, antes do gate)

A primeira versão passou por três validadores independentes. O `invariantes-guard` deu **GO com
ajustes** nas três invariantes, sem cenário de violação. A crítica do lado do painel deu **GO com
ajustes**. A crítica do lado da api deu **NO-GO** por um bloqueante. Todos os achados procedentes
entraram:

- **B1 (bloqueante): desconexão sem evento** ⇒ critério 11 e risco 5 emendados.
- releitura liberada pelo `POST` e tela sem "está atualizado" ⇒ critério 3;
- estado **recusada** ⇒ critério 6 (decisão com default: sétimo estado, sem nova pergunta de produto);
- exposição mínima por papel ⇒ critério 5;
- entradas com "em breve" e recomendação de liberar junto com a 18b ⇒ critério 5b;
- carimbo de ordem entre releituras ⇒ critério 10;
- `podeCobrar` não é entitlement ⇒ critério 7;
- Billing ignora evento de conta conectada ⇒ critério 16b;
- leitura sem credenciais continua respondendo e `TRUST_PROXY` documentado ⇒ critérios 17 e 18.

Os detalhes técnicos de cada um estão no `plan.md` (§Emendas) e o registro dos vereditos em
`critique.md` e `invariantes-guard.md`.

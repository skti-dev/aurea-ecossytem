# Tarefas — [0020] Conta de recebimento

> Branch: `feat/0020-conta-de-recebimento`, a partir de `staging` (não existe `sprint-NN`).
> Ordem: contracts → api → painel → docs. Revisão 2, alinhada ao `plan.md` pós-críticas.
> ⚠️ A suíte da api **não toca banco real**. Onde a garantia é do Postgres (concorrência, unicidade),
> o aceite afirma o **formato** da consulta e o tratamento do desfecho, e diz isso.

## contracts (@aurea/contracts)

- [x] **C0.** Criar a branch `feat/0020-conta-de-recebimento` a partir de `staging`.
- [x] **C1.** `core/recebimentos.ts` com o contrato do plano: sete estados, `derivarEstadoContaRecebimento`,
  `podeCobrar` (com o docstring "não é entitlement"), `DetalhesContaRecebimento`, `ContaRecebimentoPainel`
  (`detalhes` anulável), `IniciarCadastroRecebimentoInput`, `SessaoCadastroRecebimento`, e `export type`
  ao lado de cada schema. Exportar em `core/index.ts`. — aceite: `pnpm --filter @aurea/contracts build`.
- [x] **C2.** `recebimentos.spec.ts`: um caso por estado **e a precedência dos ramos** (desconectada vence
  tudo; cobranças habilitadas vencem recusada e pendência; recusada vence cadastro pendente; cadastro
  enviado sem pendência ⇒ `em_analise`); `podeCobrar` verdadeiro **só** em `ativa`; o input recusa
  `{ tenantId }` e `{ account }`; o painel recusa chave extra, com e sem `detalhes`. — aceite: verde.

## api

- [x] **A1.** Schema + migration aditiva `…_0020_conta_de_recebimento`:
  - `ContaRecebimento`: `tenantId @id`, `stripeContaId @unique`, `cadastroEnviado`,
    `cobrancasHabilitadas`, `repassesHabilitados`, `pixAtivo`, `recusada`, `pendenciasAbertas`,
    `prazoPendencias?`, `desconectadaEm?`, `semAcessoDesde?`, `carimboStripeEm DateTime?`,
    `sincronizadoEm?`, `verificadoEm?`,
    `criadoEm`, `atualizadoEm`, e relação 1–1 opcional no `Tenant`;
  - `StripeConnectEvento`: `id @id`, `tipo`, `stripeContaId?`, `tenantId?`, `resultado`, `recebidoEm`,
    `@@index([tenantId])`;
  - docstrings: o ledger é de plataforma (exceção da 0005 repetida) e o `tenantId` dele **nunca**
    escopa consulta.
  - Parar o api dev antes (memória de migrations no Windows).
  - aceite: `prisma migrate dev` e `generate` ok. — invariante: isolamento.
- [x] **A2.** `STRIPE_CONNECT_WEBHOOK_SECRET` opcional no `env.ts`, com comentário de onde obter:
  endpoint de **contas conectadas**, segredo diferente do Billing, e `stripe listen
  --forward-connect-to` assina os dois fluxos com o **mesmo** segredo. No `.env.example` e nos
  `.env.*.example`: a env, o **checklist do Connect** (ativar o Connect, perfil da plataforma, marca do
  cadastro, endpoint com `account.updated`, `capability.updated` e `account.application.deauthorized`)
  e a nota de `TRUST_PROXY=1` atrás do túnel. Script `recebimentos:fumaca` no `package.json`.
  — aceite: a api sobe sem a env.
- [x] **A3.** **Commit isolado, com a rede primeiro.**
  - (a) `webhook.http.spec.ts` ganha o caso "sem `STRIPE_WEBHOOK_SECRET` ⇒ 503
    `COBRANCA_INDISPONIVEL`", verde **antes** de qualquer mudança. Dá para mutar o campo dentro do
    teste, porque `verificarAssinatura` lê `env.STRIPE_WEBHOOK_SECRET` na hora da chamada
    (`webhookRoutes.ts:45`);
  - (b) extrair `verificarEventoStripe(corpo, header, segredo: string)` só com o 400, e o Billing
    passa a usá-lo mantendo o próprio 503. A spec do helper cobre header ausente, corpo
    não-`Buffer`, assinatura inválida e segredo errado, e todos dão o mesmo
    `400 ASSINATURA_INVALIDA`;
  - (c) T5b: no handler `webhookStripe`, **depois** da assinatura e **antes** de `reivindicar`,
    `evento.account` ⇒ `{ recebido: true }` e log. Caso novo em `webhook.http.spec.ts`: evento
    Connect assinado com o segredo do Billing ⇒ 200, **nenhuma** linha em `stripe_webhook_events`,
    processador não chamado;
  - aceite: `webhook.http.spec.ts` (com os casos novos) e `webhookRoutes.gate.spec.ts` verdes;
  - invariante: superfície e isolamento.
- [x] **A4.** `traduzirContaStripe` pura + `traduzirContaStripe.spec.ts`, com tabela de fixtures:
  - `requirements` ausente;
  - `currently_due`/`past_due` nulos e com itens repetidos entre as duas listas;
  - `current_deadline` nulo e preenchido;
  - `disabled_reason` nulo, `requirements.past_due` e `rejected.fraud` (só o último é `recusada`);
  - `capabilities` sem `pix_payments` e com `pix_payments: "pending"`.
  - aceite: verde.
- [x] **A5.** `EscritorContaRecebimento` (`vincular`, `reconectar`, `aplicar`, `desconectar`,
  `marcarSemAcesso`, `reivindicarVerificacao`, `liberarVerificacao`), com docstring sobre o desvio do
  `execute()`. `EscritorContaRecebimento.spec.ts` afirma o `where` exato de cada método (sempre com
  `tenantId`) e que:
  - `aplicar` com `dados.id` diferente do `acct` passado lança `ContaDivergenteError` sem escrever;
  - `aplicar` inclui `desconectadaEm: null` e a condição do `carimboStripeEm` (`null` ou `lte`), e
    **grava `semAcessoDesde = null`** (a marca inferida se desfaz);
  - `marcarSemAcesso` só mexe em `semAcessoDesde`, e `desconectar` é o único que grava `desconectadaEm`;
  - `reconectar` só casa linha com `desconectadaEm` **ou** `semAcessoDesde` e com o `stripeContaId`
    antigo;
  - `count 0` em `aplicar`/`reconectar` volta ao chamador sem lançar;
  - `reivindicarVerificacao` com `count 0` ⇒ `false`;
  - aceite: verde. A garantia de concorrência é do Postgres, e o teste prova o formato.
  - invariante: isolamento.
- [x] **A6.** `contaRecebimentoWriters.gate.spec.ts`:
  - varre `src/`, `scripts/` e `prisma/seed.ts` por
    `.contaRecebimento.(create|createMany|update|updateMany|upsert|delete|deleteMany)` e por SQL cru
    em `conta_recebimento`, e só **`EscritorContaRecebimento.ts`** pode aparecer;
  - varre `src/core/recebimentos/**` por leitura de `.metadata` e exige **nenhuma**;
  - inclui o caso de uma escrita plantada, para provar que o gate pega (não passa por vacuidade);
  - invariante: isolamento.
- [x] **A7.** `RelerContaStripeService` + `ObterContaRecebimentoService`. `RelerContaStripeService.spec.ts`
  cobre, **no modo oportunista**:
  - sem cobrança configurada ⇒ nenhuma chamada;
  - sem linha, ou linha com `desconectadaEm` ⇒ nenhuma chamada;
  - linha com `semAcessoDesde` **continua sendo relida**, e a leitura bem-sucedida limpa a marca;
  - cooldown de 60 s fora de `ativa`, e de 15 min em `ativa` ou com `semAcessoDesde`;
  - reivindicação perdida ⇒ nenhuma chamada;
  - `retrieve` recebe o `acct` **do banco**, com `{ timeout: 3000, maxNetworkRetries: 0 }`;
  - `aplicar` recebe o carimbo de `carimboDaResposta`;
  - fail-open para erro de rede, timeout, `ContaDivergenteError` e 503: responde o último estado e
    loga sem payload;
  - (ramo B1) **`account_invalid` + `accounts.list` responde ⇒ `marcarSemAcesso`** (nunca
    `desconectar`);
  - **`account_invalid` + `accounts.list` falha** (chave restrita sem Connect) ⇒ **nada marcado**,
    fail-open;
  - **`StripePermissionError` sem `account_invalid` ⇒ nada marcado** e `accounts.list` nem é chamado;
  - `accounts.list` recebe `{ limit: 1 }` e o mesmo teto de tempo.

  No **modo direto**: sem cooldown, com o timeout recebido do chamador, e o erro de rede **propaga**
  (o webhook precisa dele para devolver a reivindicação).
- [x] **A8.** Rotas privadas + `recebimentos.gate.spec.ts`:
  - a ordem exata do T6, `ensurePapel` no POST e **nenhum** `ensureEntitlement`, com comentário
    apontando a spec;
  - montar `/recebimentos` em `shared/http/routes.ts` com comentário no padrão dos vizinhos;
  - projeção por papel no GET (`detalhes` só para `owner`);
  - invariante: isolamento e entitlement (ausência declarada).
- [x] **A9.** `IniciarCadastroRecebimentoService` + `recebimentos.http.spec.ts` (supertest, com
  `obterStripe` mockado). Casos:
  - `401` sem sessão (GET e POST) e `404` com tenant suspenso;
  - GET como `owner` ⇒ `detalhes` preenchido; como `admin`/`operador` ⇒ `detalhes: null`. Em todos,
    o corpo tem **exatamente** as chaves do contrato, sem `acct_…` e sem código de pendência;
  - POST `403 PAPEL_INSUFICIENTE` para `admin` e `operador`, **sem** chamar o Stripe;
  - POST com `{ tenantId }` ou `{ account }` ⇒ `400`, sem chamar o Stripe;
  - **primeira vez**:
    - `accounts.create` com `country: "BR"`, o `controller` exato, `metadata.tenantId`, **sem**
      `email`, e `idempotencyKey` `aurea-conta-recebimento:<tenant>:0`;
    - `vincular`;
    - `accountLinks.create` com as duas URLs a partir de `APP_PAINEL_URL`;
    - `liberarVerificacao`;
    - resposta `{ url }`;
  - **segunda vez**: relê direto; não cria conta; gera o link com o `acct_…` do banco;
  - `P2002` + releitura por tenant com o **mesmo** `acct_` ⇒ 200;
  - `P2002` + `null` ou outro `acct_` ⇒ `409 CADASTRO_EM_ANDAMENTO`;
  - releitura direta dá `ativa` sem pendência ⇒ `409 CONTA_JA_ATIVA`; `ativa` **com** pendência ⇒
    gera o link;
  - releitura direta falha ⇒ **não** devolve 409 e gera o link (não decide por dado velho);
  - (B1) linha viva, a releitura confirma a perda de acesso ⇒ `marcarSemAcesso` ⇒ passo 4, que
    **confirma de novo** antes de criar a conta nova com a chave `…:<semAcessoDesde ms>`;
  - linha com `semAcessoDesde` e a releitura **lê** ⇒ a marca é limpa, **não** cria conta, segue como
    viva;
  - linha com `semAcessoDesde` e a releitura falha por outro motivo ⇒ `503`, **sem** criar conta;
  - linha com `desconectadaEm` ⇒ cria direto (chave `…:<desconectadaEm ms>`) e `reconectar`;
    `count 0` ⇒ relê e segue;
  - `StripeIdempotencyError` ⇒ `409 CADASTRO_EM_ANDAMENTO`; outro erro ⇒ `503
    RECEBIMENTOS_INDISPONIVEL`, sem detalhe na resposta;
  - isolamento: com dois tenants no mock, todo `where` leva o tenant da sessão;
  - rate-limit: o 121º GET e o 11º POST na hora ⇒ `429` para **aquele** tenant, e o tenant B segue
    passando.

  Invariante: isolamento.
- [x] **A10.** Sem entitlement por comportamento, dentro do `recebimentos.http.spec.ts`: com a
  assinatura **vencida**, GET ⇒ 200 e POST ⇒ 200. Assim, pendurar o portão quebra um teste de
  comportamento, e não só o gate. Em `recebimentos.semStripe.http.spec.ts` (arquivo próprio, porque o
  `env` é validado na importação): sem `STRIPE_SECRET_KEY`, GET ⇒ 200 com o estado do banco, POST ⇒
  `503`, e `/health` continua respondendo. — invariante: entitlement (ausência declarada).
- [x] **A11.** Aviso de boot: a função pura `avisoConfiguracaoRecebimentos` + spec, no molde de
  `avisoDeConfiguracaoCobranca`. Com cobrança configurada e sem `STRIPE_CONNECT_WEBHOOK_SECRET`, o
  texto avisa que a tela continua funcionando pela releitura. Ligar no `server.ts`.
- [x] **A12.** *(script entregue; a EXECUÇÃO contra a conta de teste é do Augusto — ver notas)* `scripts/recebimentos-fumaca.ts` (`pnpm --filter @aurea/api recebimentos:fumaca`):
  - recusa `sk_live_`;
  - cria uma conta de teste com o T1, imprime `charges_enabled`, `capabilities` e `requirements`
    resumidos, e uma URL de Account Link;
  - com `--desconectada <acct>`, tenta ler a conta e rodar `accounts.list({ limit: 1 })`, e imprime o
    **código** do erro que o Stripe devolve;
  - confere P7, P10 (com `stripe trigger`) e P15. Para a P15, roda **duas vezes**: com a chave normal
    e com uma chave **restrita sem permissão de Connect**, e confirma que só o primeiro caso seria
    marcado;
  - não entra no CI. Quem roda é o Augusto, se a chave de teste não estiver disponível para mim.
- [x] **A13.** Webhook Connect (T5): `core/recebimentos/webhookRoutes.ts` (handler nomeado
  `webhookStripeConnect`, com `rateLimitWebhookConnect` antes dele), `ProcessarEventoConnectService`,
  montagem no `app.ts`. `webhookConnect.http.spec.ts` usa eventos **assinados de verdade** (HMAC) e
  cobre:
  - sem segredo ⇒ `503 RECEBIMENTOS_INDISPONIVEL`, sem banco; assinatura inválida ⇒ `400`, sem banco;
  - evento assinado com o segredo **do Billing** ⇒ `400`;
  - `Content-Type` que não é JSON ⇒ `400`, não 500;
  - `account.updated` de conta conhecida ⇒ releitura direta com `timeout: 4000` e `aplicar`. O
    `data.object` é **ignorado**: com `charges_enabled: true` no corpo e `false` no retrieve, grava
    `false`;
  - conta relida com `id` diferente ⇒ `conta_divergente`, e nada é escrito;
  - `acct_…` desconhecido ⇒ `sem_conta`, 200; evento sem `account` ⇒ `sem_conta`;
  - `account.application.deauthorized` ⇒ `desconectado`; o evento seguinte da mesma conta ⇒
    `ignorado`, sem chamar o Stripe;
  - (B1) `account_invalid` + `accounts.list` responde ⇒ `marcarSemAcesso` (desfecho `sem_acesso`, 200,
    **sem** `desconectadaEm`); + `accounts.list` falha ⇒ `sem_acesso`, nada marcado;
  - conta com `semAcessoDesde` recebe `account.updated` e o retrieve lê ⇒ `aplicado` e a marca limpa;
  - as duas chamadas lentas (4 s cada) ⇒ o total fica abaixo de 8 s e a reivindicação é devolvida;
  - **timeout do retrieve ⇒ reivindicação devolvida e erro propagado** (a reentrega processa);
  - reentrega com o mesmo `event.id` ⇒ 200 sem reprocessar;
  - falha de banco no processamento ⇒ reivindicação devolvida;
  - tipo desconhecido ⇒ `ignorado`;
  - corpo sempre `{ recebido: true }`;
  - **nenhuma** linha em `stripe_webhook_events` por evento Connect;
  - rate-limit ⇒ `429` depois do teto.

  Invariante: superfície e isolamento.
- [x] **A14.** Teste de caminho: `POST /webhooks/stripe-connect` não chega ao processador do Billing, e
  `POST /webhooks/stripe` não chega ao do Connect (spy nos dois). — invariante: superfície.
- [x] **A15.** `webhookConnect.gate.spec.ts`, irmão do da 0005: toda rota com o rate-limit **antes** do
  handler verificado, nenhuma rota GET, e o router expõe rotas (sem vacuidade). — invariante: superfície.
- [x] **A16.** Suíte inteira da api verde, com atenção ao `subscriptionWriters.gate.spec.ts` (a T5b não
  escreve em `Subscription`) e ao `EntitlementsService.gate.spec.ts`.

## painel

- [x] **P1.** `lib/api/recebimentos.ts` (`obterRecebimentos`, `iniciarCadastroRecebimento`) e
  `hooks/useRecebimentos.ts` (chave `["recebimentos"]`, com `refetchInterval` **opcional** para o
  retorno, 5 s por no máximo 60 s). — aceite: typecheck.
- [x] **P2.** `lib/recebimentos.ts` pura + `recebimentos.spec.ts`:
  - para cada um dos sete estados: título, texto leigo e ação (`conectar | continuar | abrir_stripe |
    falar_com_stripe | nenhuma`);
  - a ação e o link do Stripe **só** para `owner`; os outros papéis recebem "peça ao responsável pela
    conta";
  - aviso de prazo quando `ativa` com pendência;
  - texto de Pix inativo apontando para o Stripe;
  - "Atualizado em …" a partir de `sincronizadoEm`;
  - sem "Salvo!" e sem jargão (`acct`, KYC, "capability").
- [x] **P3.** `RecebimentosPage`:
  - estados vindos do P2;
  - botão de cadastro no padrão da `AssinaturaPage` (sem `finally`);
  - `409 CONTA_JA_ATIVA` ⇒ `invalidateQueries({ queryKey: ["recebimentos"] })`;
  - o parâmetro `cadastro` vai para `useState` **antes** de limpar a URL;
  - `retorno` ⇒ aviso "Voltamos do Stripe" + "atualizado em …", com a reconsulta curta só em
    `em_analise`/`cadastro_pendente`;
  - `expirado` ⇒ "O link expirou. Toque em Continuar cadastro.", **sem** gerar link sozinho;
  - "Abrir meu Stripe" (`https://dashboard.stripe.com`, `rel="noopener noreferrer"`) só para `owner`;
  - mobile-first, classes `primaria-*`.
- [x] **P4.** Rota `recebimentos` em `routes.tsx`, ao lado de `assinatura`, fora do `ExigeAssinatura`,
  com o mesmo comentário. Card "Pagamento online · em breve" em `ConfigPage`, **fora** do
  formulário de alterações não salvas. Link discreto na `AssinaturaPage`. Sem aba nova.
- [x] **P5.** `sessao.gate.spec.ts` e `estabelecimento.gate.spec.ts` verdes. Conferir, e registrar no
  PR, que `limparDadosDaSessao` (`lib/sessao.ts:126-129`) remove `["recebimentos"]` na troca de
  sessão: é o que impede o operador de ver os `detalhes` do dono em cache.

## docs de sistema

- [x] **D1.** `roadmap.md` (conferir as branches abertas antes de numerar, deixar "Numeração a partir
  do NN"):
  - #18 vira ▶, com 18a/18b/18c, as decisões D1–D8 e o link para esta spec;
  - nota de arquitetura: não é módulo novo, e por quê;
  - **requisitos herdados pela 18b**: gate "rota de cobrança ⇒ `ensureEntitlement`" + teste "conta
    ativa + vencida ⇒ 402"; Pix só com `pixAtivo`; tratar erro de conta inacessível na criação da
    cobrança;
  - **recomendação de liberar a 18a junto com a 18b** (spec 5b);
  - itens novos: vincular conta Stripe existente (OAuth), conta de recebimento na área
    administrativa, Accounts v2.
- [x] **D2.** `glossario.md`: **Conta de recebimento** (e "cadastro da conta de recebimento", distinto
  do cadastro do estabelecimento da 0006 e do consumidor da 0023), **Pagamento online** e **Taxa de
  pagamento online**.
- [x] **D3.** `context-map.md`: §3 (Connect ao lado do Billing, lojista como vendedor) e §6
  (`/recebimentos` e o segundo webhook público).

## Validação final (Definition of Done)

- [x] `pnpm --filter @aurea/contracts test` e `build` verdes (rebuildar `contracts` antes dos apps)
- [x] `pnpm typecheck` e `pnpm lint` sem erros novos em api, painel e contracts
- [x] `pnpm --filter @aurea/api test` verde, incluindo a suíte da 0005 com os casos novos da A3
- [x] `pnpm --filter @aurea/painel test` e `build` verdes
- [ ] Fluxo manual (Augusto), em modo de teste:
  - conectar, voltar do cadastro e ver o estado;
  - desconectar pelo Stripe **sem** o endpoint Connect cadastrado e ver "desconectada" ao abrir a tela
    (B1);
  - reconectar.

## Notas de implementação (2026-09-25)

Desvios do plano, todos de forma e nenhum de comportamento:

- **Gate do webhook Connect** foi para dentro do `recebimentos.gate.spec.ts`, não para um
  `webhookConnect.gate.spec.ts` separado. São as mesmas cinco asserções do irmão da 0005.
- **"Sem `STRIPE_SECRET_KEY`"** é testado em `recebimentos.http.spec.ts`, mutando `env` na hora
  (o `cobrancaConfigurada()` lê na chamada). O arquivo `recebimentos.semStripe.http.spec.ts` ficou
  desnecessário.
- **Os dois limiters privados** estão num arquivo só (`http/rateLimitRecebimentos.ts`).
- **Prisma falso em memória** (`shared/testing/contaRecebimentoFalsa.ts`) para os testes HTTP: os
  fluxos de cadastro e reconexão releem a linha depois de escrever, e respostas fixas testariam o
  roteiro, não o comportamento.

Números: contracts 407 testes (novos: `recebimentos.spec.ts`); api 1079 testes em 79 arquivos
(novos: 125 em `core/recebimentos` + 3 no webhook da 0005 + helper); painel 217 testes (23 novos).
`pnpm typecheck` e `pnpm lint` verdes nos 8 pacotes; build do painel verde.

**Pendente com o Augusto:**
1. configurar o Connect no Stripe de teste (checklist no `.env.example`) e o
   `STRIPE_CONNECT_WEBHOOK_SECRET` no `.env`;
2. rodar `pnpm --filter @aurea/api recebimentos:fumaca` (P7, P9) e `--desconectada acct_…` com a
   chave normal e com uma chave restrita sem Connect (P15);
3. o fluxo manual da Definition of Done.

## Ajustes do teste funcional (2026-09-25, Augusto)

1. **Aba própria "Recebimentos"** no menu (desktop e barra móvel), pedida pelo Augusto. Ela reverte
   a decisão "sem aba nova" do plano T8. Como a da Assinatura, é aba de CONTA e sobrevive ao bloqueio.
2. **"Conectar conta" ⇒ 503.** Não era bug: o Stripe respondeu *"You can only create new accounts
   if you've signed up for Connect"*. É a premissa **P9** (Connect não ativado na conta de teste),
   passo 1 do checklist do `.env.example`. Conferido por leitura que a plataforma é **BR** (D8 ok).
   Do lado do código, o log da api passou a incluir a MENSAGEM do Stripe, que era o que faltava para
   diagnosticar sem reproduzir.
3. **Texto sobrepondo o botão** no card da Configuração. A causa era o `shrink-0` no link e não no
   wrapper: o wrapper encolhia abaixo da largura do botão e o `justify-end` o fazia transbordar para
   a esquerda, por cima do texto. Corrigido ali e prevenido na barra de ações da `RecebimentosPage`.
4. **Continuava 503 depois de ativar o Connect.** O Stripe guarda por 24 h a resposta de uma chave de
   idempotência, **inclusive erro**: o 1º clique (antes da ativação) gravou o "signed up for Connect"
   na chave `aurea-conta-recebimento:<tenant>:0`, e todo clique seguinte recebia o erro do cache
   (`idempotent-replayed: true`, conferido contra a conta de teste). Correção: erro repetido do cache
   ⇒ UMA nova tentativa com chave nova (seguro: a 1ª tentativa falhou, nenhuma conta nasceu). O
   caminho normal não muda. Uma conta de teste `acct_1TESTE0000000000` (metadata
   `diagnostico-0020`) ficou criada pelo diagnóstico — inerte, só em modo de teste.

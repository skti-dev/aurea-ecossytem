# [0006] Cadastro endurecido: senha forte e e-mail confirmado

- Status: em implementação
- Tipo: melhoria
- Eixo: core
- Apps afetados: [x] api  [x] painel  [ ] agendar  [x] contracts  [ ] ui

> Evolui a **0002 (onboarding self-serve)**, que está em produção. Depende da **0005
> (Stripe Billing)** — usa `PlanoKey`, a tabela `plano_catalog` e o checkout que ela
> construiu. A branch nasce de `feat/0005-stripe-billing`, **não** da sprint.

## Mudança de escopo — o item 4 sai (2026-08-18)

**Decisão do Augusto:** a escolha de plano no cadastro **é removida**. A spec entrega os itens
1, 2 e 3 (senha forte + confirmação · e-mail confirmado · motor de e-mail no core). A conversa
sobre plano volta a acontecer **no painel**, na tela de Assinatura que a 0005 já construiu e
testou.

Como a 0006 ainda não foi mergeada, isto é **emenda nesta spec** — mesmo procedimento da
"Mudança de escopo" que a 0005 usou — e não uma spec nova substituindo a de ontem.

**O motivo é o achado C4 do `critique.md`, cobrado até o fim.** O teste grátis roda **sempre**
em `basico` (decisão travada da 0005: nunca tirar recurso de ninguém). Logo, quem escolhia
Premium no cadastro recebia, durante os 14 dias, exatamente o que recebia quem não escolhia
nada. A escolha não era escolha: era uma anotação (`Subscription.planoPretendido`) que
pré-selecionava um checkout semanas depois.

A prova de que o desenho não fechava estava na **copy que o critério C20 obrigou a escrever** —
um parágrafo cuja única função era desdizer o que o formulário acabara de sugerir:

> "Seus 14 dias de teste são grátis e rodam no plano Básico, qualquer que seja a sua escolha
> aqui. O plano escolhido passa a valer quando você decidir assinar…"

Um texto que precisa desfazer a impressão que a tela criou é sintoma, não solução.

**As alternativas consideradas e recusadas**, registradas para não serem redescobertas como
novidade:

- **Tirar o trial** (cadastro → confirmar e-mail → checkout). Tornaria a escolha real, mas
  desmonta boa parte da 0004 — `DIAS_TRIAL`, graça, `PLANO_TRIAL`, o seed, a `FaixaAssinatura`,
  o selo de teste no cabeçalho — e troca "experimenta primeiro" por "paga primeiro": atrito
  máximo no topo do funil, logo depois de já ter somado a confirmação de e-mail.
- **Rodar o trial no plano escolhido.** É a leitura mais natural de "escolha um plano e teste
  14 dias", e seria tecnicamente barata (`planoKey` = escolha, na mesma transação). Recusada
  porque reabre frontalmente a decisão travada da 0005: quem testasse Premium e assinasse
  Básico **perderia recurso** no fim do teste. Hoje esse custo é invisível — `planoAtendeMinimo`
  (`packages/contracts/src/core/assinatura.ts:79`) não é chamado em lugar nenhum, então nenhum
  recurso difere por plano ainda —, mas ele chega inteiro no dia em que as travas por plano
  existirem, com o desenho já travado.

**O que a remoção leva junto.** É uma costura, não uma serra: o **C5** do `critique.md` já
tinha desenhado este corte exato. Saem `OnboardingInput.planoKey`,
`AssinaturaPainel.planoPretendido`, as colunas `subscriptions.planoPretendido` e
`cadastros_pendentes.planoPretendido`, a rota pública `GET /onboarding/planos`, o
`planosPublicosRateLimiter`, `PlanosService.paraCadastro`, o componente `EscolhaPlano`, o
roteamento pós-confirmação por plano e o destaque de "pretendido" no `SeletorPlanos`.

**E o que ela apaga de graça:** a premissa **P4** (a única ❌ do `plan.md`), o ajuste **A4** e o
achado **C1 inteiro** — o seletor obrigatório que nascia vazio sem Stripe configurado, único 🔴
do critique. A superfície pública da spec encolhe de quatro rotas para três, e some a única
delas que era leitura anônima.

**O custo aceito:** o cadastro volta a entrar em `basico` calado, sem mencionar que existem
planos. A 0005 já cobre isso onde faz sentido — o lojista encontra os três degraus na tela de
Assinatura, com o produto já na frente dele.

Os itens 1, 2 e 3 **não dependiam do item 4 em ponto nenhum** e seguem como estavam, incluindo
o `409 EMAIL_IN_USE` (critério E27), o teto de senha em 72, o teto anti-bombing por destino
(ajuste A1) e a promoção do `HoldStore` para `shared/infra/contadores`.

## Problema / motivação

A 0002 entregou a porta de entrada do ecossistema e ela funciona: um POST anônimo cria
`Tenant` + `User` owner + `Subscription` em trial numa transação e devolve o dono logado
(`CriarEstabelecimentoService.ts:66-99`). O que ela **não** fez — e registrou como fora de
escopo — foi verificar quem está entrando. Quatro consequências concretas, hoje:

1. **A senha do dono da conta tem regra de brinquedo.** `senha: z.string().min(8).max(72)`
   (`packages/contracts/src/core/index.ts:184`) aceita `12345678`. Essa senha protege a
   conta `owner` de um tenant inteiro: agenda, dados de consumidores-finais, personalização
   e — desde a 0005 — o acesso ao portal de cobrança do Stripe. E não há confirmação de
   digitação: um typo na senha cria uma conta que o próprio dono não consegue abrir, e
   **não existe recuperação de senha no sistema** (`core/` só tem `auth/`, `billing/`,
   `onboarding/`, `subscriptions/`, `tenants/`), então o desfecho é atendimento humano.
2. **Ninguém prova que é dono do e-mail que digitou.** O `User.email` é a identidade da
   conta no login (`@unique` global, `schema.prisma:59`), e nunca foi verificado. Quem
   digita errado perde a conta; quem digita o e-mail de outra pessoa cria uma conta em nome
   dela.
3. **O e-mail já cadastrado vaza pela resposta.** Hoje a rota anônima devolve
   `409 EMAIL_IN_USE` (`CriarEstabelecimentoService.ts:60`), o que a transforma num oráculo
   de enumeração: qualquer um descobre, um POST por vez, quais e-mails têm conta no Aurea.
   A própria 0002 escreveu na seção de invariantes que não era para revelar isso — e a
   implementação revela.
   ⚠️ **Levantado aqui, mas deliberadamente NÃO resolvido nesta spec:** o Augusto avaliou a
   troca e preferiu manter a mensagem clara, porque quem esqueceu que já tinha conta é o caso
   comum e quem pesca endereços é o raro. Fica descrito para não ser redescoberto como
   novidade depois. Ver critério **E27**.
4. **O plano não é escolhido, é sofrido.** A 0005 construiu três degraus
   (`basico`/`standard`/`premium`) e um paywall que os vende, mas o cadastro entra sempre em
   `basico` sem perguntar nada. O lojista só descobre que existem planos quando o teste
   acaba — ou seja, a conversa sobre valor acontece no pior momento possível, o do bloqueio.
   ⚠️ **Levantado aqui e RETIRADO do escopo** — ver "Mudança de escopo" acima. O problema é
   real, mas o formulário de cadastro não o resolve: o teste roda sempre em `basico`, então a
   escolha não mudaria nada durante os 14 dias. Volta a ficar aberto no roadmap (**#35**).

Os três primeiros se resolvem no mesmo formulário e no mesmo serviço. Separá-los criaria duas
specs mexendo na mesma tela e na mesma transação.

## Tensão de produto (enunciada, não escondida)

O onboarding hoje promete, com todas as letras: *"Cadastre-se e comece a usar o agendamento
na hora"* (`OnboardingPage.tsx:66`). A confirmação de e-mail **soma atrito exatamente onde a
intenção de compra é mais alta** — o minuto em que a pessoa decidiu se cadastrar.

**O que custa:**

- A confirmação de e-mail insere um salto de contexto (sair do site, abrir a caixa de
  entrada, achar a mensagem, voltar) no meio do funil. É o ponto de abandono mais bem
  documentado que existe em cadastro self-serve, e piora com e-mail na aba de promoções ou
  no spam — risco real aqui, porque o remetente é global e não há SPF/DKIM por tenant
  (item **#24** do roadmap, em aberto).
- A senha forte adiciona uma tentativa recusada para uma parte dos cadastros.
- Somados, o "na hora" da promessa deixa de ser verdade e a copy tem que mudar junto — uma
  promessa que a tela não cumpre custa mais do que o atrito.

*(Havia um terceiro custo aqui — a escolha de plano, uma decisão comercial antes de a pessoa
ter visto o produto. Ela **saiu do escopo**; ver "Mudança de escopo". O atrito que sobra é
todo atrito que protege a conta.)*

**O que ganha:**

- A conta passa a ter dono provado. Sem isso, "recuperação de senha" (que ainda não existe)
  nasceria em cima de um e-mail não verificado, e o convite de usuários (#nada ainda) também.
  Confirmar e-mail é **pré-requisito** de todo o resto da gestão de conta, não um enfeite.
- O e-mail confirmado é o canal por onde o Stripe manda recibo e aviso de falha de cobrança
  (0005 delegou o dunning a ele). Cobrar de um e-mail não verificado é o pior caso de
  suporte que existe: o cliente pagou, não recebe recibo e não consegue redefinir senha.
- (O oráculo de enumeração do problema §3 **continua aberto**: o Augusto optou por manter o
  `409` claro, e o critério E27 registra a escolha e o custo.)

**A ordem menos dolorosa — e ela é uma decisão, não um detalhe:**

`cadastro → confirmar e-mail → painel`, com o **checkout dentro do painel**, nunca no fim do
cadastro (decisão do Augusto). O atrito fica todo **antes** do produto e o pagamento fica
**depois** de a pessoa ver o painel funcionando. As alternativas eram piores:

- *cadastro → checkout → confirmar depois* colocaria cobrança em cima de e-mail não
  verificado — o caso de suporte descrito acima;
- *cadastro → confirmar → checkout automático* faria do link do e-mail um gatilho de
  cobrança, que é o link mais sensível que poderíamos criar, e daria dois destinos ao mesmo
  token.

Além disso, tecnicamente o checkout **não pode** fechar o cadastro: o `stripeCustomerId`
mora no `Tenant` (`schema.prisma:42`), logo o tenant precisa existir antes. O cadastro passa
pelo nosso lado primeiro por construção, não por preferência.

**O que fica em aberto e precisa de medição:** o abandono do formulário. Mesmo follow-up que
o **#25** registrou ao tornar o e-mail obrigatório na reserva pública. ⚠️ A alternativa de
menor custo que estava registrada aqui era afrouxar a escolha de plano — e ela **deixou de
existir** com a "Mudança de escopo". Se doer, a discussão passa a ser sobre a confirmação de
e-mail em si, que é o item caro **e** o que mais protege; não há mais nada barato para cortar
antes dela.

## Resultado esperado (critérios de aceite)

### A) Senha (itens 1 e 2)

1. O formulário tem **confirmação de senha**; os dois campos divergentes impedem o envio,
   com mensagem em PT-BR.
2. A confirmação é **parte do contrato**, não só da tela: a API recusa um par divergente. O
   navegador não é fonte de verdade de nada, nem disso.
3. Há **regra mínima** de senha, validada pela mesma função nos dois lados: comprimento
   mínimo de **10** caracteres, teto de **72** (limite do bcrypt — inalterado), recusa de
   senhas de lista de bloqueio (as mais usadas) e recusa de senha derivada dos dados do
   próprio cadastro (e-mail, nome, nome do estabelecimento, "aurea", "seabra").
4. **Não há regra de composição obrigatória** (maiúscula + número + símbolo). Decisão com
   motivo: composição empurra para `Senha@123`, que é mais fraca e mais esquecível que uma
   frase longa; comprimento + lista de bloqueio é o que a NIST SP 800-63B recomenda desde
   2017. O **indicador** premia composição; a **regra** não a exige.
5. Há **indicador de força** ao vivo (4 níveis, rótulo + barra), derivado de função **pura**
   em `@aurea/contracts` — a mesma que a API usa para o piso. Uma implementação só.
6. A regra nova vale **só para senhas novas**. Contas existentes (que podem ter 8
   caracteres) continuam entrando: `LoginInput.senha` permanece `min(1)`. Ninguém é
   trancado para fora por um deploy.

### B) Confirmação de e-mail (item 3)

7. `POST /onboarding` **não cria mais nada** no domínio: grava um **cadastro pendente** e
   dispara um e-mail com link de confirmação. Nenhum `Tenant`, `User` ou `Subscription`
   nasce antes da confirmação.
8. `POST /onboarding/confirmar` com token válido executa a **transação atômica da 0002**
   (tenant + owner + trial), apaga o pendente e devolve o dono **logado** (mesmo cookie
   httpOnly). O fim do fluxo é idêntico ao de hoje.
9. O token é de **uso único**, tem **validade** (24h) e é guardado **hasheado** — o valor em
   claro existe só no e-mail. Um dump do banco não permite confirmar cadastro de ninguém.
10. Token inválido, expirado ou já usado produzem a **mesma** resposta, com a mesma
    mensagem: não se distingue "nunca existiu" de "acabou de ser usado".
11. `POST /onboarding/reenviar` reenvia o link. Responde **sempre igual** (202), exista ou
    não cadastro pendente para aquele e-mail — não é oráculo.
12. **Nenhum endereço pode ser bombardeado.** O teto é por **endereço de destino**, em
    contador que quem dispara a requisição não consegue recriar, e vale para **todo** e-mail
    que o core manda. O teto por cadastro e o rate-limit por IP continuam existindo, mas
    nenhum dos dois é o que fecha este caso: o contador por cadastro morava numa linha que o
    atacante recriava a cada `POST /onboarding`, zerando a contagem.
    *(Ajuste **A1** do `invariantes-guard.md`.)*
12b. Reenviar o cadastro de um e-mail que já tem pendente vivo **não zera** o contador e
    respeita o intervalo mínimo entre envios — pelas duas rotas, não só pelo reenviar.
13. A senha do cadastro pendente é guardada como **hash bcrypt**, nunca em claro — o
    pendente é dado sensível em repouso como qualquer credencial.
14. Cadastros pendentes expirados são removidos; a tabela não cresce para sempre.
14b. **A confirmação nunca autentica conta que já existia.** Se o e-mail foi registrado entre
    o pendente e o clique, a rota devolve erro com orientação de login — nunca um cookie de
    sessão. *(Ajuste **A2**: o atalho "já tem conta, então loga" criaria um login sem senha
    por rota anônima, fora do `AutenticarAssinanteService` e do rate-limit de login, que
    ninguém especificou.)*
14c. **O token não fica na URL depois de usado.** A tela de confirmação o remove do endereço
    assim que o lê, não carrega recurso de terceiro e declara `Referrer-Policy: no-referrer`.
    *(Ajuste **A3**: query string vaza por histórico, `Referer` e log de acesso do painel — e
    este token cria conta e emite sessão.)*
15. **A tela diz a verdade sobre onde a pessoa está:** depois de enviar, uma tela dedicada
    explica que o e-mail foi enviado, para qual endereço, que pode estar no spam, e oferece
    o reenvio. A copy do cabeçalho deixa de prometer "na hora".

### C) Plano no cadastro — REMOVIDA (2026-08-18)

Os critérios **16 a 22** existiam para a escolha de plano no formulário e **foram retirados
com o item 4** (ver "Mudança de escopo"). A numeração dos demais fica como está, de propósito:
o `plan.md`, o `tasks.md`, o `critique.md` e o `invariantes-guard.md` referenciam critérios por
número, e renumerar quebraria todas as referências cruzadas para economizar sete inteiros.

Vale registrar o que cada um cobria, porque três deles descreviam salvaguardas cuja **razão de
existir some junto** — e é bom que fique escrito que sumiram por isso, e não por descuido:

- **16, 17** (escolha obrigatória, validada contra o catálogo) e **22** (o cadastro não depende
  do Stripe configurado) — deixam de ter objeto: não há mais escolha no formulário.
- **18, 19** (o teste roda sempre em `basico`; a intenção nunca vira plano em vigor) — o
  primeiro **continua verdadeiro e continua testado**, agora sem concorrente: `planoKey` nasce
  `PLANO_TRIAL` e não há mais nenhum campo vizinho de onde ele pudesse ser confundido. O
  segundo perde objeto com a coluna `planoPretendido`.
- **20** (a tela não mente sobre o que a escolha faz) — era a copy que provou que o desenho não
  fechava. Sai com a tela.
- **21** (quem escolheu plano pago cai na tela de Assinatura ao confirmar) — o destino
  pós-confirmação volta a ser **sempre** o painel (`/`), como na 0002.

### D) Motor de e-mail em core (habilitador do item 3)

23. Existe transporte de e-mail utilizável por `core` **sem** que `core` importe de
    `modules/*`. A direção de dependência proibida não é contornada em lugar nenhum.
24. O módulo de agendamento continua enviando exatamente como antes — a promoção é **movida
    sem mudança de comportamento**, verificável pela suíte existente permanecer verde e pelo
    commit da mudança ser só de caminho de import.
25. Sem provedor configurado (`EMAIL_TRANSPORTE=log`, o padrão), a API **sobe normalmente** e
    o link de confirmação aparece no log — o dev continua funcionando offline. Mas como isso
    agora **gatilha criação de conta**, a API registra um aviso alto no boot se estiver em
    produção com `log`.

### E) A superfície pública não afrouxa

26. As três rotas (`/onboarding`, `/onboarding/confirmar`, `/onboarding/reenviar`) são
    anônimas e têm **rate-limit por IP**, validação zod forte e resposta de exposição mínima.
27. **`POST /onboarding` continua respondendo `409 EMAIL_IN_USE` quando o e-mail já tem
    conta** — decisão do Augusto, 2026-08-18, mantendo o comportamento da 0002
    (`CriarEstabelecimentoService.ts:60`).

    Eu havia proposto trocar por um 202 idêntico ao do caminho feliz, com a diferença indo
    no conteúdo do e-mail, para fechar a enumeração descrita no problema §3. O Augusto
    recusou, e o motivo é bom: quem simplesmente esqueceu que já tinha conta ficaria olhando
    para uma tela que não explica nada, e isso é o caso comum — a pesca de e-mails é o caso
    raro. **O que sobra registrado:** a rota segue sendo um oráculo de "este endereço tem
    conta no Aurea", limitado a 5 tentativas por hora por IP
    (`onboardingRateLimiter.ts:14-16`). Se um dia isso incomodar, a saída está escrita aqui.

    Consequências de projeto, todas simplificadoras: **não existe** e-mail de "você já tem
    conta"; **não existe** necessidade de igualar tempo de resposta entre os caminhos (não há
    o que esconder); e a porta de envio sem contador que o ajuste **A1** teve de fechar
    **deixa de existir** — o e-mail só é enviado no caminho que grava cadastro pendente.
28. *(vago — era a igualação de tempo, sem propósito depois do critério 27.)*
29. O token nunca aparece em log, em métrica, em mensagem de erro ou no corpo de resposta
    alguma.

## Escopo

- **Dentro:** regra + indicador de força de senha e confirmação (contracts, painel, api) ·
  modelo `CadastroPendente` + migration · reescrita de `POST /onboarding` para gravar
  pendente e enviar e-mail · rotas `POST /onboarding/confirmar` e `POST /onboarding/reenviar`
  com endurecimento · promoção do transporte/canal de e-mail **e do teto anti-bombing por
  destino** para `shared/infra/email` ·
  render próprio do core para o e-mail de confirmação ·
  tela "verifique seu e-mail" · tela de confirmação · aviso de boot quando
  `EMAIL_TRANSPORTE=log` em produção · testes.

- **Fora:**
  - **Escolha de plano no cadastro** — chegou a ser implementada e **saiu antes do merge**
    (ver "Mudança de escopo"). O problema que ela tentava resolver continua aberto no **#35**.
  - **Recuperação de senha e convite de usuários** — os dois passam a ser possíveis depois
    desta spec (é ela que traz e-mail transacional ao core), mas cada um é fluxo próprio.
    Vira item de roadmap.
  - **Trocar o e-mail da conta / reconfirmar e-mail alterado** — não existe tela de editar
    e-mail hoje; quando existir, herda este mecanismo.
  - **Remetente por tenant / SPF-DKIM por domínio** — é o **#24**, infra de
    entregabilidade, e o cadastro não tem tenant no momento do envio.
  - **Captcha / desafio** — o honeypot + rate-limit da 0002 seguem sendo o anti-abuso. A
    confirmação de e-mail, aliás, **enfraquece** o incentivo de criação em massa por conta
    própria: agora o bot precisa de caixas de entrada reais.
  - **Travas de recurso por plano** — continua sendo spec própria (0005 já registrou).
  - **`trial_period_days` no Stripe / proration** — é o **#32**, decisão registrada.
  - **Job periódico de limpeza do pendente** — a limpeza é oportunista aqui; job dedicado
    segue o mesmo raciocínio do **#30** (fundação para um problema que ainda não existe).
  - **Medição de abandono do funil** — não há instrumentação de analytics no projeto; criar
    uma para esta spec seria fundação inteira. Fica como follow-up nomeado.

## Invariantes (obrigatório — ver system/invariantes.md)

### 1. Isolamento por tenant

O onboarding continua sendo o **ponto de origem** do tenant, e a mudança desloca esse ponto
de `POST /onboarding` para `POST /onboarding/confirmar` — sem afrouxar nada:

- A **transação atômica da 0002 é preservada inteira**, só muda de lugar: `Tenant` + `User` +
  `Subscription` continuam nascendo juntos, com `tenantId` amarrado ao id recém-gerado, e um
  erro no meio ainda faz rollback dos três. Não existe estado intermediário no domínio.
- Depois de criado, tudo volta a ser resolvido pela sessão (invariante 1 padrão). Nenhuma das
  três rotas lê ou escreve dado de tenant existente.

**Exceção declarada — `CadastroPendente` é o 2º modelo do sistema sem `tenantId`.** O 1º é o
`StripeWebhookEvent` (0005), e a regra que a 0005 estabeleceu é que a exceção vale quando é
**declarada**, não quando é descoberta depois. Registro aqui, e o argumento é mais forte que
o de lá:

- o `StripeWebhookEvent` é um ledger de plataforma que *poderia* carregar `tenantId` e
  carrega, opcionalmente, para auditoria;
- o `CadastroPendente` **não pode** carregar `tenantId`: ele existe precisamente porque o
  tenant ainda não existe. Um `tenantId` nele seria mentira, não omissão;
- ele nunca escopa consulta nenhuma. É lido por `tokenHash` (confirmar) e por `email`
  (reenviar), e o resultado é destruído no ato da confirmação;
- ele não contém dado de nenhum tenant — só o que o próprio candidato digitou sobre si.

**A rota de confirmação é anônima e carrega um identificador** — mesma forma do webhook da
0005, e por isso o mesmo cuidado. A diferença é que aqui o identificador **não aponta para
tenant nenhum**: o token resolve um cadastro pendente e nada mais. Não existe caminho, nem
teórico, para escrever em tenant existente por essa rota — ela só sabe criar. E o token é
alto em entropia, hasheado em repouso, de uso único e com validade.

### 2. Entitlement

- **A exceção da 0002 continua sendo a mesma, e apenas muda de rota.** Quem *cria* o
  entitlement (`trial`) é agora `POST /onboarding/confirmar`, e é ela que não passa por
  `ensureEntitlement`. `POST /onboarding` fica **mais** longe do portão do que estava: ela
  não cria entitlement nenhum, nem toca em `Subscription`.
- **Não existe mais nenhum campo de plano vindo da superfície pública.** Este era o ponto
  sensível do desenho anterior: `planoPretendido` era preenchido pelo **próprio candidato num
  POST anônimo** e ficava vizinho de `planoKey`, do mesmo tipo e com nome parecido. Bastava um
  dia alguém ligar o campo errado a `planoAtendeMinimo` para o paywall passar a ser concedido
  por formulário. Com a "Mudança de escopo" o campo **deixa de existir**, e com ele a classe
  inteira de erro — que é uma garantia mais forte do que o comentário e o teste que a
  guardavam. O `planoKey` da assinatura nasce `PLANO_TRIAL` e só muda pelo `price_…` que vem
  no evento do Stripe (0005, critério 9b), sem nenhuma outra origem possível.
- A regra de acesso segue intocada: `derivarEstadoAssinatura` continua sendo a única fonte
  de `liberado`, e o trial continua nascendo com prazo (`DIAS_TRIAL`).

### 3. Superfície pública endurecida

Três rotas anônimas, uma delas criando dados e duas mandando e-mail. Tratamento:

- **Rate-limit por IP nas três**, modelado no `onboardingRateLimiter` (5/h) já existente. O
  reenviar ganha limite próprio, mais apertado em janela curta.
- **Teto por endereço de destino, em contador não-recriável** — o rate-limit por IP não
  protege a *vítima* (rotacionar IP é barato), e um contador guardado na própria linha do
  cadastro pendente também não: bastaria repetir `POST /onboarding` para recriar a linha e
  zerar a conta. O teto é, portanto, **por destino** e vive fora
  do alcance de quem dispara a requisição (Redis, INCR+TTL) — o mesmo mecanismo que o módulo
  de agendamento já usa para "fechar e-mail-bombing da mesma vítima across tenants"
  (`ProcessarNotificacaoService.ts:75-90`), promovido junto com o transporte. O teto por
  cadastro e o limite por IP continuam, como camadas, mas não são o que fecha este caso.
  *(Ajuste **A1** do `invariantes-guard.md` — cenário construído e confirmado.)*
- **Negação de registro residual, declarada:** sobrescrever um cadastro pendente invalida o
  token em voo. Um atacante pode, dentro do teto por destino e por 24h, manter quebrado o
  cadastro de um endereço que ele conhece. É temporário e limitado — diferente da negação
  **permanente** que o desenho "criar e barrar" teria produzido (§(b) acima) — mas é da mesma
  família, e por isso fica escrito em vez de descoberto depois.
- **Validação forte com zod** em toda entrada, incluindo o honeypot `website` já existente.
- **Resposta de exposição mínima:** `POST /onboarding/reenviar` responde 202 com o mesmo
  corpo em todos os desfechos (não tem nada de útil a dizer, então não diz); o confirmar
  responde a mesma coisa para token inválido, expirado e já usado. `POST /onboarding` é a
  exceção **deliberada** — devolve `409 EMAIL_IN_USE`, por decisão do Augusto registrada no
  critério E27, trocando sigilo por clareza num caso comum.
- **Segredos:** senha só como hash bcrypt (nem no pendente); token só como hash SHA-256 no
  banco; token fora de log/erro/resposta.
- **Nada de dado de outro tenant** atravessa essas rotas — elas não têm sequer como
  consultar um.
- **Nova dependência de rede numa rota anônima** (o envio do e-mail): é o custo do desenho, e
  fica atrás do rate-limit. O envio nunca é feito antes da validação nem antes do
  rate-limit.

## Impacto por app

- **api:** migration (`cadastros_pendentes`) · promoção de
  `CanalNotificacao.ts`/`LogCanal.ts`/`EmailCanal.ts`/`transporteEmail.ts` para
  `shared/infra/email/` (movimentação pura, sem mudança de comportamento) · render dos
  e-mails do core · `IniciarCadastroService` (grava pendente + envia) ·
  `ConfirmarCadastroService` (transação da 0002 + destrói pendente) ·
  `ReenviarConfirmacaoService` · rotas + rate-limiters · aviso de boot · testes (unitários +
  HTTP das três rotas + invariantes + anti-abuso).
- **painel:** `OnboardingPage` ganha confirmação de senha e indicador de força, e deixa de
  estabelecer sessão · nova tela "verifique seu e-mail" com reenvio · nova tela/rota de
  confirmação (`/confirmar-cadastro`) que estabelece a sessão e leva ao painel · copy do
  cabeçalho corrigida. `AssinaturaPage` e `SeletorPlanos` **ficam como a 0005 os deixou**.
- **agendar:** **nenhuma mudança.** O consumidor-final não participa do cadastro do lojista.
- **contracts (@aurea/contracts):** regra + avaliação de força de senha (função pura) ·
  `OnboardingInput` ganha `confirmacaoSenha` e passa a usar a senha forte ·
  resposta do onboarding deixa de ser sessão e passa a ser aceite (`CadastroPendenteResponse`)
  · `ConfirmarCadastroInput` / `ReenviarConfirmacaoInput`. `AssinaturaPainel` **não muda**.

## Contratos de API envolvidos

- **Alterado (quebra, consumidor único):** `POST /onboarding` — entrada ganha
  `confirmacaoSenha`; a resposta de sucesso deixa de ser `OnboardingResponse`
  (user+tenant + cookie) e passa a ser `202 CadastroPendenteResponse` (só o e-mail de
  destino). O `409 EMAIL_IN_USE` da 0002 **permanece** (critério E27). O único
  consumidor é `apps/painel/src/lib/api/onboarding.ts`, alterado na mesma spec.
- **Novo:** `POST /onboarding/confirmar` → `OnboardingResponse` (user + tenant, cookie
  httpOnly) — pública, anônima. É a rota que herda a exceção de entitlement da 0002.
- **Novo:** `POST /onboarding/reenviar` → `202 { }` — pública, anônima, não-enumerante.
- **Nenhuma mudança em `AssinaturaPainel`.** Ela chegou a ganhar `planoPretendido` e o campo
  saiu com a "Mudança de escopo"; o contrato volta a ser exatamente o da 0005.

## Notificações (WhatsApp / e-mail)

Esta é a **primeira notificação de `core`** do sistema, e é ela que justifica a promoção do
transporte (decisão registrada no `plan.md` e correção do gatilho registrado no **#14** do
roadmap). Dois e-mails, ambos transacionais e disparados por ação explícita do destinatário:

**Um** e-mail: **confirmação de cadastro** — link único, 24h, uso único.

Houve um segundo no desenho anterior ("você já tem conta"), que existia só para sustentar uma
resposta HTTP idêntica nos dois caminhos. Com o `409` mantido (critério E27), ele perde a
razão de existir e sai.

**O render fica no core, e não sobe junto com o transporte** — é domínio, e este caso prova
o argumento: o e-mail de confirmação **não tem tenant**, então não pode usar a
personalização por tenant que o render do agendamento usa (`RenderizarNotificacaoService`
injeta `ObterPersonalizacaoService`). Ele usa a identidade padrão do Aurea. São dois
renders porque são dois domínios, não por duplicação.

Nenhuma mudança nas notificações do agendamento — a promoção é uma mudança de caminho de
import.

## Riscos / questões em aberto

1. **Abandono do funil.** O risco número um, e o único que não se resolve com código. Sem
   analytics no projeto, a medição inicial é grosseira (contar `cadastros_pendentes`
   confirmados vs. expirados já dá a taxa de conclusão do passo do e-mail — e sai de graça
   da tabela). Follow-up nomeado. ⚠️ A válvula de escape barata que estava escrita aqui —
   afrouxar a escolha de plano antes de tocar na confirmação — **não existe mais** desde a
   "Mudança de escopo": o formulário voltou a ter só os campos da conta. O atrito que sobra é
   todo atrito que protege, então mexer nele é mexer na confirmação de e-mail.
2. **Entregabilidade vira caminho crítico de aquisição.** Hoje um e-mail que cai no spam
   custa um lembrete de reserva; a partir daqui custa um cliente que nunca entra. O
   remetente é global e o **#24** (domínio verificado por tenant) segue aberto — mas note
   que para *este* e-mail o #24 não ajudaria: no momento do envio não existe tenant. O que
   ajuda é a tela dizer "verifique o spam" e oferecer reenvio, e é o que ela faz.
3. **`EMAIL_TRANSPORTE=log` em produção quebra o cadastro em silêncio.** Antes, o padrão
   fail-open só custava notificação; agora ele impede qualquer conta nova de nascer, sem
   erro nenhum aparecer. Mitigado com aviso alto no boot e documentação no `.env.example` —
   mas o fail-open continua sendo a escolha certa para o dev, então o risco é aceito e
   sinalizado, não eliminado.
4. **Falha de envio no meio do cadastro.** O pendente é gravado antes do envio; se o
   transporte falhar, a pessoa vê erro claro e o reenviar resolve sem duplicar (o pendente é
   único por e-mail). O caso ruim residual é o transporte aceitar e o e-mail não chegar —
   coberto pelo reenvio, não por retentativa automática (a fila do agendamento é
   domain-shaped e não serve aqui; criar fila para o core seria fundação para um caso só).
5. **Corrida entre o pendente e o mundo.** Entre gravar o pendente e confirmar, o e-mail
   pode ser registrado por outro cadastro e o slug pode ser tomado. O slug já tem
   `resolverSlugUnico` + retry; o e-mail resolve pelo `@unique` do `User` e vira erro claro
   na confirmação — e aqui **pode** ser claro, porque quem chegou com token válido já provou
   controlar a caixa. Duas confirmações simultâneas do mesmo token são fechadas por deleção
   condicional dentro da transação (quem apagar a linha vence; o outro recebe token
   inválido).
6. **Quebra de contrato do `POST /onboarding`.** Assumida: consumidor único, alterado junto.
   Se houvesse um segundo cliente da API, isto exigiria versionamento.
7. ~~**A escolha de plano é honesta, mas fraca.**~~ **RESOLVIDO POR REMOÇÃO (2026-08-18).**
   Este risco descrevia exatamente o defeito que o `critique.md` marcou como **C4**: com o
   teste rodando sempre em `basico`, quem escolhia Premium não recebia nada de diferente por
   14 dias, e o item entregava uma *intenção registrada*, não um privilégio. A spec optou, na
   primeira volta, por **mitigar com copy** (critério C20) — e a copy necessária acabou sendo
   a prova de que o desenho não fechava. O desfecho foi tirar o item, não melhorar o texto;
   ver "Mudança de escopo". **A lição, que vale além desta spec:** quando a tela precisa de um
   parágrafo para desdizer o que o formulário sugere, o defeito é do formulário.
8. **Promoção do e-mail para `shared`.** É movimentação de arquivo em código vivo de
   notificação, que é fluxo assíncrono e de difícil verificação por teste unitário. Mitigado
   por ser commit isolado, sem edição de corpo de função, com a suíte de 303 testes verde
   antes e depois.
